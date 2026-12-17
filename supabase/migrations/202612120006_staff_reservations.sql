alter table app_private.booking_access add column staff_share_token text unique
  check (staff_share_token is null or (staff_share_token ~ '^[0-9a-f]{64}$'
    and token_hash = app_private.token_hash(staff_share_token)));

alter policy bookings_staff on public.bookings
using ((select public.has_permission('bookings_read')) or
  ((select public.has_permission('payments_review')) and exists (
    select 1 from public.payment_submissions s where s.booking_id=bookings.id
  )));

create function app_private.record_counter_collection(booking_key uuid, method public.payment_mode,
  sent_utr text, amount_paise bigint, actor uuid)
returns uuid language plpgsql set search_path = ''
as $$
declare transaction_ref text;
begin
  if method = 'upi' then
    transaction_ref := upper(trim(sent_utr));
    if transaction_ref is null or transaction_ref !~ '^[A-Z0-9]{6,35}$' then raise exception 'INVALID_UTR'; end if;
    perform pg_advisory_xact_lock(hashtextextended(transaction_ref,0));
    if exists (select 1 from public.payments p where p.utr=transaction_ref) then raise exception 'DUPLICATE_UTR'; end if;
  end if;
  insert into public.payments(booking_id,mode,utr,amount_paise,verified_by)
    values (booking_key,method,transaction_ref,amount_paise,actor);
  if transaction_ref is not null then
    update public.payment_submissions set duplicate_reference=true where utr=transaction_ref;
  end if;
  return app_private.issue_ticket(booking_key);
end
$$;

create or replace function public.staff_event(event_key uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare result jsonb;
begin
  if not (public.has_permission('event_write') or public.has_permission('desk_book')) then
    raise exception using message = 'FORBIDDEN', errcode = '42501';
  end if;
  result := app_private.event_payload(event_key);
  if result is not null and public.has_permission('desk_book') then
    result := result || (
      select jsonb_build_object('staff_reservations',jsonb_build_object(
        'ready',qr_path is not null and upi_id is not null and nullif(trim(display_name),'') is not null,
        'hold_minutes',reservation_minutes)) from public.payment_settings where id
    );
  end if;
  return result;
end
$$;

create function public.staff_reserve_booking(event_key uuid, payload jsonb, request_key uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare actor uuid := app_private.require_permission('desk_book');
begin
  return app_private.checkout(event_key,payload,'counter',actor,app_private.secret(),request_key);
end
$$;

create function public.staff_reservation_link(booking_key uuid) returns text
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app_private.require_permission('desk_book');
  return (select a.staff_share_token from app_private.booking_access a where a.booking_id=booking_key);
end
$$;

create function public.accept_staff_reservation_terms(booking_ref text, access_token text, terms_version text)
returns void language plpgsql security definer set search_path = ''
as $$
declare b public.bookings; e public.events;
begin
  select b1.* into b from public.bookings b1 join app_private.booking_access a on a.booking_id=b1.id
    where b1.reference=booking_ref and a.token_hash=app_private.token_hash(access_token) and a.staff_share_token is not null;
  if not found then raise exception 'INVALID_LINK'; end if;
  select * into e from public.events where id=b.event_id for share;
  select * into b from public.bookings where id=b.id for update;
  if e.status in ('draft','cancelled','completed') or
    not (b.status in ('payment_pending','expired') or (b.status='payment_rejected' and b.allow_correction and e.allow_corrections)) then
    raise exception 'SUBMISSION_CLOSED';
  end if;
  if terms_version is null or terms_version is distinct from app_private.token_hash(b.terms_snapshot) then
    raise exception 'TERMS_CHANGED';
  end if;
  if b.terms_accepted_at is null then
    update public.bookings set terms_accepted_at=now() where id=b.id;
    perform app_private.audit(null,b.event_id,'booking.terms_accepted',b.id);
  end if;
end
$$;

create function public.confirm_staff_reservation(booking_key uuid, method public.payment_mode,
  received_paise bigint, sent_utr text, independently_verified boolean, accept_exception boolean)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := app_private.require_permission('desk_book');
  b public.bookings; e public.events; r public.inventory_reservations; capacity_state record; stamp timestamptz;
  ticket_key uuid; expired_hold boolean;
begin
  select b1.* into b from public.bookings b1 join app_private.booking_access a on a.booking_id=b1.id
    where b1.id=booking_key and b1.source='counter' and a.staff_share_token is not null;
  if not found then raise exception 'BOOKING_MISSING'; end if;
  select * into e from public.events where id=b.event_id for update;
  select * into b from public.bookings where id=booking_key for update;
  if b.status='confirmed' then return b.id; end if;
  if b.status='under_verification' then raise exception 'PAYMENT_IN_REVIEW'; end if;
  if b.status not in ('payment_pending','expired') then raise exception 'SUBMISSION_CLOSED'; end if;
  if not coalesce(independently_verified,false) then raise exception 'VERIFY_FIRST'; end if;
  if method is null or method not in ('cash','upi','other') then raise exception 'INVALID_MODE'; end if;
  if received_paise is distinct from b.total_paise then raise exception 'AMOUNT_MISMATCH'; end if;
  stamp := clock_timestamp();
  if e.status in ('draft','cancelled','completed') or stamp >= e.ends_at then raise exception 'BOOKINGS_CLOSED'; end if;
  select * into r from public.inventory_reservations where booking_id=b.id for update;
  expired_hold := b.status='expired' or r.expires_at <= stamp or r.released_at is not null or b.needs_exception;
  if expired_hold and not coalesce(accept_exception,false) then raise exception 'EXCEPTION_REVIEW'; end if;
  select * into capacity_state from app_private.inventory(e.id,b.id,stamp);
  if b.guests > capacity_state.available or exists (
    select 1 from public.booking_items i join public.ticket_categories c on c.id=i.category_id
    where i.booking_id=b.id and c.inventory_limit is not null
      and i.quantity + coalesce((capacity_state.category_counts->>c.id::text)::bigint,0) > c.inventory_limit
  ) then raise exception 'CAPACITY_UNAVAILABLE'; end if;
  update public.bookings set status='confirmed',payment_status='verified',confirmed_at=stamp,
    allow_correction=false,public_message=null,needs_exception=expired_hold where id=b.id;
  update public.inventory_reservations set released_at=coalesce(released_at,stamp) where booking_id=b.id;
  ticket_key := app_private.record_counter_collection(b.id,method,sent_utr,received_paise,actor);
  perform app_private.audit(actor,e.id,'booking.confirmed',b.id,jsonb_build_object(
    'source',b.source,'amount_paise',received_paise,'mode',method,'ticket',ticket_key,'guests',b.guests,
    'staff_reservation',true,'exception',expired_hold));
  return b.id;
end
$$;

revoke all on function app_private.record_counter_collection(uuid,public.payment_mode,text,bigint,uuid)
  from public, anon, authenticated;
revoke all on function public.staff_reserve_booking(uuid,jsonb,uuid),public.staff_reservation_link(uuid),
  public.confirm_staff_reservation(uuid,public.payment_mode,bigint,text,boolean,boolean),
  public.accept_staff_reservation_terms(text,text,text)
  from public, anon, authenticated;
grant execute on function public.staff_reserve_booking(uuid,jsonb,uuid),public.staff_reservation_link(uuid),
  public.confirm_staff_reservation(uuid,public.payment_mode,bigint,text,boolean,boolean) to authenticated;
grant execute on function public.accept_staff_reservation_terms(text,text,text) to service_role;


-- Preserve the existing entry points and extend their shared checkout transaction.
create or replace function app_private.checkout(event_key uuid, payload jsonb, kind public.booking_source, actor uuid,
  access_token text, request_key uuid)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  e public.events; c public.ticket_categories; settings public.payment_settings;
  selected jsonb := payload->'items';
  item jsonb; prepared jsonb := '[]'; item_count integer; qty integer; unit integer;
  guests integer := 0; adult_min integer := 0; child_min integer := 0; adult_count integer; child_count integer;
  regular bigint := 0; total bigint := 0; serial text; capacity_state record;
  customer_key uuid; booking_key uuid; ticket_key uuid; prior public.bookings; expires timestamptz;
  stamp timestamptz; mobile_number text := payload->>'mobile'; client_name text := trim(payload->>'name');
  method public.payment_mode;
  staff_hold boolean := kind='counter' and access_token is not null;
  reserving boolean := kind='online' or staff_hold;
begin
  select * into e from public.events where id = event_key for update;
  if not found then raise exception 'EVENT_MISSING'; end if;
  stamp := clock_timestamp();
  if kind = 'online' then
    if access_token is null or access_token !~ '^[0-9a-f]{64}$' then raise exception 'INVALID_LINK'; end if;
    select b.* into prior from public.bookings b join app_private.booking_access a on a.booking_id = b.id
      where a.token_hash = app_private.token_hash(access_token);
    if found then
      if prior.event_id <> e.id then raise exception 'INVALID_LINK'; end if;
      return jsonb_build_object('reference',prior.reference,'token',access_token);
    end if;
    select * into settings from public.payment_settings where id for share;
    if not settings.online_enabled or e.status <> 'booking_open' or stamp < e.booking_opens_at or stamp >= e.booking_closes_at then
      raise exception 'BOOKINGS_CLOSED';
    end if;
    if (payload->>'terms_accepted') is distinct from 'true' or
      (payload->>'terms_version') is distinct from app_private.token_hash(e.terms) then
      raise exception 'TERMS_CHANGED';
    end if;
  else
    if request_key is null then raise exception 'INVALID_REQUEST'; end if;
    select * into prior from public.bookings where event_id = e.id and created_by = actor and request_id = request_key;
    if found then return jsonb_build_object('reference',prior.reference,'id',prior.id); end if;
    if e.status not in ('published','booking_open','booking_closed') or stamp >= e.ends_at then raise exception 'BOOKINGS_CLOSED'; end if;
    if staff_hold then
      select * into settings from public.payment_settings where id for share;
      if settings.qr_path is null or settings.upi_id is null or nullif(trim(settings.display_name),'') is null then
        raise exception 'ASSISTED_PAYMENTS_NOT_READY';
      end if;
      expires := (payload->>'hold_until')::timestamptz;
      if expires is null or not isfinite(expires) or expires <= stamp or expires > e.ends_at then
        raise exception 'INVALID_HOLD_DEADLINE';
      end if;
    end if;
  end if;
  if client_name is null or length(client_name) not between 2 and 120 or mobile_number is null or mobile_number !~ '^[6-9][0-9]{9}$'
    or (nullif(payload->>'whatsapp','') is not null and (payload->>'whatsapp') !~ '^[6-9][0-9]{9}$')
    or (nullif(payload->>'email','') is not null and ((payload->>'email') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(payload->>'email') > 254))
    or length(payload->>'requirements') > 2000 then raise exception 'INVALID_CUSTOMER'; end if;
  if selected is null or jsonb_typeof(selected) <> 'array' then raise exception 'INVALID_SELECTION'; end if;
  item_count := jsonb_array_length(selected);
  if item_count not between 1 and 30 or
    (select count(distinct x->>'category_id') from jsonb_array_elements(selected) x) <> item_count then
    raise exception 'INVALID_SELECTION';
  end if;
  select * into capacity_state from app_private.inventory(e.id,null,stamp);
  for item in select * from jsonb_array_elements(selected) loop
    qty := (item->>'quantity')::integer;
    select * into c from public.ticket_categories where id = (item->>'category_id')::uuid and event_id = e.id and active;
    if not found or qty is null or qty not between 1 and c.max_per_booking then raise exception 'INVALID_SELECTION'; end if;
    if c.inventory_limit is not null and qty + coalesce((capacity_state.category_counts->>c.id::text)::bigint,0) > c.inventory_limit then
      raise exception 'CAPACITY_UNAVAILABLE';
    end if;
    unit := case when kind = 'complimentary' then 0 else app_private.unit_price(c,stamp) end;
    regular := regular + c.price_paise::bigint * qty;
    total := total + unit::bigint * qty;
    guests := guests + c.guests_per_ticket * qty;
    adult_min := adult_min + c.adults_per_ticket * qty;
    child_min := child_min + c.children_per_ticket * qty;
    prepared := prepared || jsonb_build_array(to_jsonb(c) || jsonb_build_object('quantity',qty,'unit_paise',unit));
  end loop;
  if guests > capacity_state.available then raise exception 'CAPACITY_UNAVAILABLE'; end if;
  if (payload->>'expected_paise')::bigint is distinct from total then raise exception 'PRICE_CHANGED'; end if;
  if adult_min + child_min = guests then
    adult_count := adult_min; child_count := child_min;
  elsif e.require_guest_breakdown or payload->>'adults' is not null or payload->>'children' is not null then
    adult_count := (payload->>'adults')::integer; child_count := (payload->>'children')::integer;
    if adult_count is null or child_count is null or adult_count < adult_min or child_count < child_min
      or adult_count + child_count <> guests then raise exception 'GUEST_COUNTS'; end if;
  end if;
  if not reserving then
    if not coalesce((payload->>'independently_verified')::boolean,false) then raise exception 'VERIFY_FIRST'; end if;
    method := case when kind = 'complimentary' then 'complimentary'::public.payment_mode else (payload->>'mode')::public.payment_mode end;
    if method is null or (kind = 'counter' and method = 'complimentary') then raise exception 'INVALID_MODE'; end if;
    if kind = 'counter' and ((payload->>'received_paise')::bigint is distinct from total) then raise exception 'AMOUNT_MISMATCH'; end if;
  end if;
  insert into public.customers(name,mobile,whatsapp,email)
    values (client_name,mobile_number,nullif(payload->>'whatsapp',''),nullif(payload->>'email',''))
    on conflict (mobile) do nothing returning id into customer_key;
  if customer_key is null then select id into strict customer_key from public.customers where mobile = mobile_number; end if;
  serial := nextval('public.booking_reference_seq')::text;
  serial := e.reference_prefix || '-' || lpad(serial,greatest(length(serial),6),'0');
  insert into public.bookings(event_id,customer_id,reference,source,status,payment_status,name,mobile,whatsapp,email,requirements,
    guests,adults,children,subtotal_paise,total_paise,terms_accepted_at,terms_snapshot,created_by,confirmed_at,request_id)
  values (e.id,customer_key,serial,kind,
    case when reserving then 'payment_pending'::public.booking_status else 'confirmed' end,
    case when reserving then 'payment_pending'::public.payment_status else 'verified' end,
    client_name,mobile_number,nullif(payload->>'whatsapp',''),nullif(payload->>'email',''),nullif(payload->>'requirements',''),
    guests,adult_count,child_count,regular,total,case when kind = 'online' then stamp end,e.terms,actor,
    case when not reserving then stamp end,request_key)
  returning id into booking_key;
  insert into public.booking_items(booking_id,event_id,category_id,quantity,name,description,inclusions,guests_per_ticket,
    adults_per_ticket,children_per_ticket,regular_paise,unit_paise)
  select booking_key,e.id,x.id,x.quantity,x.name,x.description,x.inclusions,x.guests_per_ticket,
    x.adults_per_ticket,x.children_per_ticket,x.price_paise,x.unit_paise
  from jsonb_to_recordset(prepared) as x(id uuid,quantity integer,name text,description text,inclusions text[],
    guests_per_ticket integer,adults_per_ticket integer,children_per_ticket integer,price_paise integer,unit_paise integer);
  if reserving then
    expires := coalesce(expires,stamp + make_interval(mins => settings.reservation_minutes));
    insert into public.inventory_reservations(booking_id,expires_at) values (booking_key,expires);
    insert into app_private.booking_access(booking_id,token_hash,qr_path,upi_id,display_name,instructions,deep_link_enabled,staff_share_token)
    values (booking_key,app_private.token_hash(access_token),settings.qr_path,settings.upi_id,settings.display_name,
      settings.instructions,settings.deep_link_enabled,case when staff_hold then access_token end);
    perform app_private.audit(actor,e.id,'booking.reserved',booking_key,
      jsonb_build_object('expires_at',expires,'guests',guests,'source',kind,'staff_reservation',staff_hold));
    if staff_hold then return jsonb_build_object('reference',serial,'id',booking_key); end if;
    return jsonb_build_object('reference',serial,'token',access_token);
  end if;
  ticket_key := app_private.record_counter_collection(booking_key,method,payload->>'utr',total,actor);
  perform app_private.audit(actor,e.id,'booking.confirmed',booking_key,jsonb_build_object(
    'source',kind,'amount_paise',total,'mode',method,'ticket',ticket_key,'guests',guests));
  return jsonb_build_object('reference',serial,'id',booking_key);
end
$$;

create or replace function public.booking_lookup(booking_ref text, access_token text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id',b.id,'reference',b.reference,'name',b.name,'guests',b.guests,'subtotal_paise',b.subtotal_paise,'total_paise',b.total_paise,
    'status',case when b.status = 'payment_pending' and r.expires_at <= now() then 'expired' else b.status::text end,
    'payment_status',b.payment_status,'expires_at',r.expires_at,'message',b.public_message,
    'needs_exception',b.needs_exception or (r.expires_at <= now() and b.status in ('payment_pending','under_verification','payment_rejected')),
    'items',(select jsonb_agg(to_jsonb(i) order by i.name) from public.booking_items i where i.booking_id=b.id),
    'event',jsonb_build_object('name',e.name,'slug',e.slug,'starts_at',e.starts_at,'ends_at',e.ends_at,'venue',e.venue,
      'contact_phone',e.contact_phone,'banner_path',e.banner_path,'logo_path',e.logo_path),
    'staff_reservation',a.staff_share_token is not null,
    'terms_accepted',b.terms_accepted_at is not null,
    'terms',case when a.staff_share_token is not null and b.terms_accepted_at is null then b.terms_snapshot end,
    'terms_version',case when a.staff_share_token is not null and b.terms_accepted_at is null then app_private.token_hash(b.terms_snapshot) end,
    'can_submit',(b.status in ('payment_pending','expired') or (b.status = 'payment_rejected' and b.allow_correction and e.allow_corrections))
      and e.status not in ('draft','cancelled','completed'),
    'payment',jsonb_build_object('upi_id',a.upi_id,'display_name',a.display_name,'instructions',a.instructions,
      'qr_path',a.qr_path,'deep_link_enabled',a.deep_link_enabled,'screenshot_limit_bytes',p.screenshot_limit_bytes),
    'ticket_token',case when b.status = 'confirmed' and t.voided_at is null then secret.share_token end
  )
  from public.bookings b join app_private.booking_access a on a.booking_id = b.id
  join public.events e on e.id = b.event_id join public.payment_settings p on p.id
  join public.inventory_reservations r on r.booking_id = b.id
  left join public.tickets t on t.booking_id = b.id left join app_private.ticket_access secret on secret.ticket_id = t.id
  where b.reference = booking_ref and a.token_hash = app_private.token_hash(access_token)
$$;

create or replace function public.submit_payment(booking_ref text, access_token text, sent_utr text, object_path text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  b public.bookings; e public.events; s public.payment_settings; r public.inventory_reservations;
  transaction_ref text := upper(trim(sent_utr)); is_late boolean; is_duplicate boolean; key uuid; stamp timestamptz;
begin
  select b1.* into b from public.bookings b1 join app_private.booking_access a on a.booking_id=b1.id
    where b1.reference=booking_ref and a.token_hash=app_private.token_hash(access_token);
  if not found then raise exception 'INVALID_LINK'; end if;
  select * into e from public.events where id=b.event_id for update;
  select * into b from public.bookings where id=b.id for update;
  if e.status in ('draft','cancelled','completed') or
    not (b.status in ('payment_pending','expired') or (b.status='payment_rejected' and b.allow_correction and e.allow_corrections)) then
    raise exception 'SUBMISSION_CLOSED';
  end if;
  if b.source='counter' and b.terms_accepted_at is null then raise exception 'TERMS_REQUIRED'; end if;
  if transaction_ref is null or transaction_ref !~ '^[A-Z0-9]{6,35}$' then raise exception 'INVALID_UTR'; end if;
  if object_path is null or object_path !~ ('^' || b.id::text || '/[0-9a-f-]+\.(png|jpg|webp)$') then
    raise exception 'INVALID_IMAGE';
  end if;
  if not exists (select 1 from storage.objects where bucket_id='payment-screenshots' and name=object_path) then
    raise exception 'INVALID_IMAGE';
  end if;
  select * into r from public.inventory_reservations where booking_id=b.id for update;
  select * into s from public.payment_settings where id;
  stamp := clock_timestamp();
  is_late := r.expires_at <= stamp or r.released_at is not null or b.needs_exception;
  perform pg_advisory_xact_lock(hashtextextended(transaction_ref,0));
  is_duplicate := exists(select 1 from public.payments where utr=transaction_ref) or
    exists(select 1 from public.payment_submissions where utr=transaction_ref and booking_id<>b.id);
  insert into public.payment_submissions(booking_id,utr,screenshot_path,duplicate_reference,late)
    values(b.id,transaction_ref,object_path,is_duplicate,is_late) returning id into key;
  if is_duplicate then
    update public.payment_submissions set duplicate_reference=true where utr=transaction_ref;
  end if;
  if not is_late then
    update public.inventory_reservations set expires_at=greatest(expires_at,stamp+make_interval(mins=>s.review_hold_minutes))
      where booking_id=b.id;
  end if;
  update public.bookings set status='under_verification',payment_status='under_verification',
    needs_exception=is_late,allow_correction=false,public_message=null where id=b.id;
  perform app_private.audit(null,e.id,'payment.submitted',b.id,jsonb_build_object('submission',key,'late',is_late,'duplicate',is_duplicate));
  return jsonb_build_object('submission_id',key,'late',is_late);
end
$$;

create or replace function public.payment_note(booking_key uuid, note_text text) returns void
language plpgsql security definer set search_path = ''
as $$
declare actor uuid := app_private.require_permission('payments_review'); event_key uuid;
begin
  select event_id into event_key from public.bookings where id=booking_key
    and exists(select 1 from public.payment_submissions where booking_id=booking_key);
  if not found then raise exception 'BOOKING_MISSING'; end if;
  insert into public.booking_notes(booking_id,staff_id,note) values (booking_key,actor,trim(note_text));
  perform app_private.audit(actor,event_key,'payment.note_added',booking_key);
end
$$;

create or replace function public.booking_register(filters jsonb, page_offset integer) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app_private.require_permission('bookings_read');
  return (
    with matched as materialized (select * from app_private.filtered_bookings(filters)), paged as (
      select b.id,b.reference,b.name,b.mobile,b.source,b.payment_status,b.guests,b.created_at,b.total_paise,e.name as event_name,
        case when b.status='payment_pending' and r.expires_at<=now() then 'expired' else b.status::text end status,
        t.serial,t.admitted_guests,r.expires_at,
        (select string_agg(i.quantity::text||' × '||i.name,', ' order by i.name) from public.booking_items i where i.booking_id=b.id) categories
      from matched b join public.events e on e.id=b.event_id left join public.inventory_reservations r on r.booking_id=b.id
      left join public.tickets t on t.booking_id=b.id order by b.created_at desc,b.id desc limit 25 offset greatest(page_offset,0)
    )
    select jsonb_build_object('total',(select count(*) from matched),'rows',coalesce(
      (select jsonb_agg(to_jsonb(p) order by p.created_at desc,p.id desc) from paged p),'[]'::jsonb))
  );
end
$$;
