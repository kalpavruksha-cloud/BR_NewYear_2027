alter table public.bookings add column request_id uuid;
create unique index bookings_desk_retry on public.bookings (event_id, created_by, request_id) where request_id is not null;

create function app_private.inventory(event_key uuid, exclude_booking uuid default null, as_of timestamptz default now())
returns table (confirmed bigint, reserved bigint, available bigint, category_counts jsonb)
language sql stable set search_path = ''
as $$
  with allocations as (
    select b.id, b.guests, b.confirmed_at is not null as confirmed
    from public.bookings b left join public.inventory_reservations r on r.booking_id = b.id
    where b.event_id = event_key and b.id is distinct from exclude_booking and not b.inventory_released
      and (b.confirmed_at is not null or
        (b.status in ('payment_pending','under_verification','payment_rejected') and r.released_at is null and r.expires_at > as_of))
  ), headcount as (
    select coalesce(sum(guests) filter (where confirmed),0) as confirmed,
      coalesce(sum(guests) filter (where not confirmed),0) as reserved from allocations
  ), quantities as (
    select i.category_id, sum(i.quantity) as units from public.booking_items i
    join allocations a on a.id = i.booking_id group by i.category_id
  )
  select h.confirmed, h.reserved, greatest(0, coalesce(e.capacity,0) - h.confirmed - h.reserved),
    coalesce((select jsonb_object_agg(category_id,units) from quantities),'{}'::jsonb)
  from public.events e cross join headcount h where e.id = event_key
$$;

create function app_private.unit_price(c public.ticket_categories, as_of timestamptz)
returns integer language sql immutable set search_path = ''
as $$
  select case when c.offer_paise is not null and (c.offer_starts_at is null or c.offer_starts_at <= as_of)
    and (c.offer_ends_at is null or c.offer_ends_at > as_of) then c.offer_paise else c.price_paise end
$$;

create function app_private.public_org() returns jsonb language sql stable set search_path = ''
as $$ select to_jsonb(s) - 'id' from public.organisation_settings s where id $$;

create function public.catalog() returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('organisation', app_private.public_org(), 'events', coalesce((
    select jsonb_agg(to_jsonb(e) order by e.starts_at,e.id) from (
      select id,slug,name,description,banner_path,starts_at,ends_at,venue,status from public.events
      where status <> 'draft'
    ) e
  ), '[]'::jsonb))
$$;

create function app_private.event_payload(event_key uuid) returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'event', to_jsonb(e),
    'read_at', now(),
    'terms_version', app_private.token_hash(e.terms),
    'sections', coalesce((select jsonb_agg(to_jsonb(s) order by s.display_order,s.id) from public.event_sections s where s.event_id = e.id),'[]'::jsonb),
    'menu', coalesce((select jsonb_agg(to_jsonb(m) || jsonb_build_object('items',
      coalesce((select jsonb_agg(to_jsonb(d) order by d.display_order,d.id) from public.food_menu_items d where d.category_id = m.id),'[]'::jsonb))
      order by m.display_order,m.id) from public.food_menu_categories m where m.event_id = e.id),'[]'::jsonb),
    'categories', coalesce((select jsonb_agg(to_jsonb(c) || jsonb_build_object(
      'current_paise', app_private.unit_price(c,now()), 'available', greatest(0,least(
        coalesce(c.inventory_limit - coalesce((i.category_counts ->> c.id::text)::bigint,0),i.available),
        i.available / c.guests_per_ticket))) order by c.display_order,c.id)
      from public.ticket_categories c where c.event_id = e.id and c.active),'[]'::jsonb),
    'available_guests', i.available,
    'online_enabled', p.online_enabled,
    'accepting', coalesce(e.status = 'booking_open' and now() >= e.booking_opens_at and now() < e.booking_closes_at
      and p.online_enabled and exists (select 1 from public.ticket_categories c where
        c.event_id = e.id and c.active and i.available >= c.guests_per_ticket and
        (c.inventory_limit is null or c.inventory_limit > coalesce((i.category_counts ->> c.id::text)::bigint,0))),false)
  )
  from public.events e cross join public.payment_settings p
  cross join lateral app_private.inventory(e.id) i where e.id = event_key
$$;

create function public.published_event(event_slug text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select app_private.event_payload(id) from public.events where slug = event_slug and status <> 'draft'
$$;

create function public.staff_event(event_key uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not (public.has_permission('event_write') or public.has_permission('desk_book')) then
    raise exception using message = 'FORBIDDEN', errcode = '42501';
  end if;
  return app_private.event_payload(event_key);
end
$$;

create function app_private.issue_ticket(booking_key uuid) returns uuid
language plpgsql set search_path = ''
as $$
declare ticket_key uuid;
begin
  insert into public.tickets(booking_id,serial,permitted_guests)
  select b.id, 'T-' || b.reference, b.guests from public.bookings b
    where b.id = booking_key and b.status = 'confirmed' and b.payment_status = 'verified'
  returning id into strict ticket_key;
  insert into app_private.ticket_access values (ticket_key,app_private.secret(),app_private.secret());
  return ticket_key;
end
$$;

create function app_private.checkout(event_key uuid, payload jsonb, kind public.booking_source, actor uuid,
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
  method public.payment_mode; transaction_ref text; confirmed_manually boolean;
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
  if kind <> 'online' then
    confirmed_manually := coalesce((payload->>'independently_verified')::boolean,false);
    if not confirmed_manually then raise exception 'VERIFY_FIRST'; end if;
    method := case when kind = 'complimentary' then 'complimentary'::public.payment_mode else (payload->>'mode')::public.payment_mode end;
    if method is null or (kind = 'counter' and method = 'complimentary') then raise exception 'INVALID_MODE'; end if;
    if kind = 'counter' and ((payload->>'received_paise')::bigint is distinct from total) then raise exception 'AMOUNT_MISMATCH'; end if;
    if method = 'upi' then
      transaction_ref := upper(trim(payload->>'utr'));
      if transaction_ref is null or transaction_ref !~ '^[A-Z0-9]{6,35}$' then raise exception 'INVALID_UTR'; end if;
      perform pg_advisory_xact_lock(hashtextextended(transaction_ref,0));
      if exists (select 1 from public.payments where utr = transaction_ref) then raise exception 'DUPLICATE_UTR'; end if;
    end if;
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
    case when kind = 'online' then 'payment_pending'::public.booking_status else 'confirmed' end,
    case when kind = 'online' then 'payment_pending'::public.payment_status else 'verified' end,
    client_name,mobile_number,nullif(payload->>'whatsapp',''),nullif(payload->>'email',''),nullif(payload->>'requirements',''),
    guests,adult_count,child_count,regular,total,case when kind = 'online' then stamp end,e.terms,actor,
    case when kind <> 'online' then stamp end,request_key)
  returning id into booking_key;
  insert into public.booking_items(booking_id,event_id,category_id,quantity,name,description,inclusions,guests_per_ticket,
    adults_per_ticket,children_per_ticket,regular_paise,unit_paise)
  select booking_key,e.id,x.id,x.quantity,x.name,x.description,x.inclusions,x.guests_per_ticket,
    x.adults_per_ticket,x.children_per_ticket,x.price_paise,x.unit_paise
  from jsonb_to_recordset(prepared) as x(id uuid,quantity integer,name text,description text,inclusions text[],
    guests_per_ticket integer,adults_per_ticket integer,children_per_ticket integer,price_paise integer,unit_paise integer);
  if kind = 'online' then
    expires := stamp + make_interval(mins => settings.reservation_minutes);
    insert into public.inventory_reservations(booking_id,expires_at) values (booking_key,expires);
    insert into app_private.booking_access values (booking_key,app_private.token_hash(access_token),settings.qr_path,
      settings.upi_id,settings.display_name,settings.instructions,settings.deep_link_enabled);
    perform app_private.audit(null,e.id,'booking.reserved',booking_key,jsonb_build_object('expires_at',expires,'guests',guests));
    return jsonb_build_object('reference',serial,'token',access_token);
  end if;
  insert into public.payments(booking_id,mode,utr,amount_paise,verified_by) values (booking_key,method,transaction_ref,total,actor);
  if transaction_ref is not null then
    update public.payment_submissions set duplicate_reference=true where utr=transaction_ref;
  end if;
  ticket_key := app_private.issue_ticket(booking_key);
  perform app_private.audit(actor,e.id,'booking.confirmed',booking_key,jsonb_build_object(
    'source',kind,'amount_paise',total,'mode',method,'ticket',ticket_key,'guests',guests));
  return jsonb_build_object('reference',serial,'id',booking_key);
end
$$;

create function public.reserve_booking(event_slug text, payload jsonb, access_token text) returns jsonb
language sql volatile security definer set search_path = ''
as $$
  select app_private.checkout((select id from public.events where slug = event_slug), payload, 'online', null, access_token,null)
$$;

create function public.counter_booking(event_key uuid, payload jsonb, complimentary boolean, request_key uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare actor uuid;
begin
  actor := app_private.require_permission(case when complimentary then 'finance_manage' else 'desk_book' end);
  return app_private.checkout(event_key,payload,
    case when complimentary then 'complimentary'::public.booking_source else 'counter' end,
    actor,null,request_key);
end
$$;

create function public.booking_lookup(booking_ref text, access_token text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id',b.id,'reference',b.reference,'name',b.name,'guests',b.guests,'subtotal_paise',b.subtotal_paise,'total_paise',b.total_paise,
    'status',case when b.status = 'payment_pending' and r.expires_at <= now() then 'expired' else b.status::text end,
    'payment_status',b.payment_status,'expires_at',r.expires_at,'message',b.public_message,
    'needs_exception',b.needs_exception or (r.expires_at <= now() and b.status in ('payment_pending','under_verification','payment_rejected')),
    'items',(select jsonb_agg(to_jsonb(i) order by i.name) from public.booking_items i where i.booking_id=b.id),
    'event',jsonb_build_object('name',e.name,'slug',e.slug,'starts_at',e.starts_at,'venue',e.venue,'contact_phone',e.contact_phone),
    'can_submit',(b.status in ('payment_pending','expired') or (b.status = 'payment_rejected' and b.allow_correction and e.allow_corrections))
      and e.status not in ('cancelled','completed'),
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

create function public.submit_payment(booking_ref text, access_token text, sent_utr text, object_path text)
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
  if e.status in ('cancelled','completed') or
    not (b.status in ('payment_pending','expired') or (b.status='payment_rejected' and b.allow_correction and e.allow_corrections)) then
    raise exception 'SUBMISSION_CLOSED';
  end if;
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

create function public.review_payment(submission_key uuid, decision text, amount_paise bigint,
  independently_verified boolean, accept_exception boolean, note text, received_time timestamptz default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := app_private.require_permission('payments_review');
  b public.bookings; e public.events; s public.payment_submissions; r public.inventory_reservations;
  capacity_state record; ticket_key uuid; expired_hold boolean; stamp timestamptz;
begin
  select b1.* into b from public.bookings b1 join public.payment_submissions s1 on s1.booking_id=b1.id
    where s1.id=submission_key;
  if not found then raise exception 'BOOKING_MISSING'; end if;
  select * into e from public.events where id=b.event_id for update;
  select * into b from public.bookings where id=b.id for update;
  select * into s from public.payment_submissions where id=submission_key;
  if s.decision <> 'pending' or b.status <> 'under_verification' then raise exception 'ALREADY_REVIEWED'; end if;
  if decision is null or decision not in ('verified','rejected','correction') then raise exception 'INVALID_DECISION'; end if;
  stamp := clock_timestamp();
  if decision = 'verified' then
    if not coalesce(independently_verified,false) then raise exception 'VERIFY_FIRST'; end if;
    if amount_paise is distinct from b.total_paise then raise exception 'AMOUNT_MISMATCH'; end if;
    if received_time > stamp then raise exception 'INVALID_DATE'; end if;
    if e.status in ('draft','cancelled','completed') or stamp >= e.ends_at then raise exception 'BOOKINGS_CLOSED'; end if;
    select * into r from public.inventory_reservations where booking_id=b.id for update;
    expired_hold := r.expires_at <= stamp or r.released_at is not null or b.needs_exception;
    if expired_hold and not coalesce(accept_exception,false) then raise exception 'EXCEPTION_REVIEW'; end if;
    perform pg_advisory_xact_lock(hashtextextended(s.utr,0));
    if exists (select 1 from public.payments where utr=s.utr) then raise exception 'DUPLICATE_UTR'; end if;
    select * into capacity_state from app_private.inventory(e.id,b.id,stamp);
    if b.guests > capacity_state.available or exists (
      select 1 from public.booking_items i join public.ticket_categories c on c.id=i.category_id
      where i.booking_id=b.id and c.inventory_limit is not null
        and i.quantity + coalesce((capacity_state.category_counts->>c.id::text)::bigint,0) > c.inventory_limit
    ) then raise exception 'CAPACITY_UNAVAILABLE'; end if;
    insert into public.payments(booking_id,submission_id,mode,utr,amount_paise,verified_by,verified_at,received_at)
      values (b.id,s.id,'upi',s.utr,amount_paise,actor,stamp,coalesce(received_time,stamp));
    update public.payment_submissions set duplicate_reference=true where utr=s.utr and id<>s.id;
    update public.bookings set status='confirmed',payment_status='verified',confirmed_at=stamp,
      allow_correction=false,public_message=null,needs_exception=expired_hold where id=b.id;
    update public.inventory_reservations set released_at=coalesce(released_at,stamp) where booking_id=b.id;
    ticket_key := app_private.issue_ticket(b.id);
  else
    if length(trim(coalesce(note,''))) not between 3 and 2000 then raise exception 'REASON_REQUIRED'; end if;
    if decision='correction' and not e.allow_corrections then raise exception 'CORRECTION_DISABLED'; end if;
    update public.bookings set status='payment_rejected',payment_status='rejected',
      allow_correction=(decision='correction'),public_message=trim(note) where id=b.id;
    if decision='rejected' then
      update public.inventory_reservations set released_at=coalesce(released_at,stamp) where booking_id=b.id;
    end if;
  end if;
  update public.payment_submissions set decision=review_payment.decision,decided_by=actor,decided_at=stamp where id=s.id;
  if decision='verified' and nullif(trim(note),'') is not null then
    insert into public.booking_notes(booking_id,staff_id,note) values (b.id,actor,trim(note));
  end if;
  perform app_private.audit(actor,e.id,'payment.'||decision,b.id,
    jsonb_build_object('submission',s.id,'received_paise',case when decision='verified' then amount_paise end,
      'ticket',ticket_key,'exception',coalesce(expired_hold,false)));
  return jsonb_build_object('booking_id',b.id,'ticket_id',ticket_key);
end
$$;

create function public.payment_note(booking_key uuid, note_text text) returns void
language plpgsql security definer set search_path = ''
as $$
declare actor uuid := app_private.require_permission('payments_review'); event_key uuid;
begin
  select event_id into event_key from public.bookings where id=booking_key and source='online'
    and exists(select 1 from public.payment_submissions where booking_id=booking_key);
  if not found then raise exception 'BOOKING_MISSING'; end if;
  insert into public.booking_notes(booking_id,staff_id,note) values (booking_key,actor,trim(note_text));
  perform app_private.audit(actor,event_key,'payment.note_added',booking_key);
end
$$;

create function public.consume_rate(bucket_name text, hashed_key text, window_seconds integer, max_hits integer)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare period bigint; current_hits integer;
begin
  if window_seconds not between 15 and 86400 or max_hits not between 1 and 200 or
    hashed_key !~ '^[0-9a-f]{64}$' or bucket_name !~ '^[a-z0-9_-]{1,40}$'
  then raise exception 'INVALID_RATE'; end if;
  period := floor(extract(epoch from clock_timestamp())/window_seconds)::bigint * window_seconds;
  insert into app_private.rate_limits (bucket,key_hash,slot) values (bucket_name,hashed_key,period)
  on conflict (bucket,key_hash,slot) do update set hits=least(app_private.rate_limits.hits+1,max_hits+1)
  returning hits into current_hits;
  if random() < 0.01 then
    delete from app_private.rate_limits where slot < extract(epoch from clock_timestamp())::bigint - 172800;
  end if;
  return current_hits <= max_hits;
end
$$;
create index rate_limits_cleanup on app_private.rate_limits (slot);

revoke all on all functions in schema app_private from public, anon, authenticated;
revoke all on function public.catalog(), public.published_event(text), public.staff_event(uuid),
  public.reserve_booking(text,jsonb,text), public.counter_booking(uuid,jsonb,boolean,uuid), public.booking_lookup(text,text),
  public.submit_payment(text,text,text,text), public.review_payment(uuid,text,bigint,boolean,boolean,text,timestamptz),
  public.payment_note(uuid,text), public.consume_rate(text,text,integer,integer) from public, anon, authenticated;
grant execute on function public.catalog(), public.published_event(text), public.reserve_booking(text,jsonb,text),
  public.booking_lookup(text,text), public.submit_payment(text,text,text,text),
  public.consume_rate(text,text,integer,integer) to service_role;
grant execute on function public.staff_event(uuid), public.counter_booking(uuid,jsonb,boolean,uuid),
  public.review_payment(uuid,text,bigint,boolean,boolean,text,timestamptz), public.payment_note(uuid,text) to authenticated;
