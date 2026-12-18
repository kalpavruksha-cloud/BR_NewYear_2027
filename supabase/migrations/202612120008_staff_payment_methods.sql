-- Staff payment links can use the saved restaurant UPI ID, its official scanner, or both.
-- Each link carries the destination that was active when the booking was reserved.
alter table app_private.booking_access
  alter column qr_path drop not null,
  alter column upi_id drop not null,
  add constraint booking_access_payment_method check (qr_path is not null or upi_id is not null);

create or replace function public.staff_event(event_key uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare result jsonb;
begin
  if not public.has_permission('event_write') then
    perform app_private.require_permission('desk_book');
    if not exists (select 1 from public.events e where e.id = event_key
      and e.status in ('published', 'booking_open', 'booking_closed') and e.ends_at > now()) then
      return null;
    end if;
  end if;
  result := app_private.event_payload(event_key);
  if result is not null and public.has_permission('desk_book') then
    result := result || (
      select jsonb_build_object('staff_reservations', jsonb_build_object(
        'ready', (qr_path is not null or upi_id is not null),
        'hold_minutes', reservation_minutes)) from public.payment_settings where id
    );
  end if;
  return result;
end
$$;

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
      if settings.qr_path is null and settings.upi_id is null then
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
    values (booking_key,app_private.token_hash(access_token),settings.qr_path,settings.upi_id,
      coalesce(nullif(trim(settings.display_name),''), (select name from public.organisation_settings where id)),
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

create or replace function public.save_settings(area text, patch jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare actor uuid := app_private.require_permission('settings_write'); org public.organisation_settings; pay public.payment_settings; previous_upi_id text;
begin
  if area='organisation' then
    select * into org from public.organisation_settings where id for update;
    org := jsonb_populate_record(org,patch);
    update public.organisation_settings set name=org.name,group_name=org.group_name,logo_path=org.logo_path,
      primary_color=org.primary_color,accent_color=org.accent_color,contact_phone=org.contact_phone,alternate_phone=org.alternate_phone,
      address=org.address,maps_url=org.maps_url,social_links=org.social_links,footer_text=org.footer_text where id;
  elsif area='payment' then
    select * into pay from public.payment_settings where id for update;
    previous_upi_id := pay.upi_id;
    pay := jsonb_populate_record(pay,patch);
    -- An older scanner may point at a different account. Keep it only if the ID
    -- stays the same, is cleared for QR-only payments, or a scanner is explicitly supplied.
    if not (patch ? 'qr_path') and pay.upi_id is not null and pay.upi_id is distinct from previous_upi_id then
      pay.qr_path := null;
    end if;
    if pay.online_enabled and (pay.qr_path is null or pay.upi_id is null or nullif(trim(pay.display_name),'') is null) then
      raise exception 'PUBLIC_PAYMENTS_NOT_READY';
    end if;
    if pay.qr_path is not null and not exists(select 1 from storage.objects
      where bucket_id='payment-qr' and name=pay.qr_path) then raise exception 'INVALID_IMAGE'; end if;
    update public.payment_settings set qr_path=pay.qr_path,upi_id=pay.upi_id,display_name=pay.display_name,
      instructions=pay.instructions,online_enabled=pay.online_enabled,reservation_minutes=pay.reservation_minutes,
      review_hold_minutes=pay.review_hold_minutes,screenshot_limit_bytes=pay.screenshot_limit_bytes,
      deep_link_enabled=pay.deep_link_enabled where id;
  else raise exception 'INVALID_SETTINGS';
  end if;
  perform app_private.audit(actor,null,'settings.'||area,null);
end
$$;
