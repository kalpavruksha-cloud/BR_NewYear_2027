update public.roles set name = 'Booking agent' where role = 'booking_staff';
delete from public.role_permissions where role = 'booking_staff' and permission in ('bookings_read', 'tickets_read');
insert into public.role_permissions(role, permission) values ('super_admin', 'bookings_manage');

alter policy event_staff on public.events
using ((select public.has_permission('event_write')) or (select public.has_permission('bookings_read'))
  or (select public.has_permission('payments_review')) or (status <> 'draft' and (select public.has_permission('desk_book'))));

alter policy category_staff on public.ticket_categories
using ((select public.has_permission('event_write')) or (select public.has_permission('reports_ops')) or
  ((select public.has_permission('desk_book')) and exists (
    select 1 from public.events e where e.id = ticket_categories.event_id
      and e.status in ('published', 'booking_open', 'booking_closed') and e.ends_at > now()
  )));

alter policy bookings_staff on public.bookings
using ((select public.has_permission('bookings_read')) or
  ((select public.has_permission('payments_review')) and exists (
    select 1 from public.payment_submissions s where s.booking_id = bookings.id
  )) or (source = 'counter' and created_by = (select auth.uid()) and (select public.has_permission('desk_book'))));

alter policy tickets_staff on public.tickets
using ((select public.has_permission('tickets_read')) or
  ((select public.has_permission('desk_book')) and exists (
    select 1 from public.bookings b where b.id = tickets.booking_id and b.source = 'counter'
      and b.created_by = (select auth.uid())
  )));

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
        'ready', qr_path is not null and upi_id is not null and nullif(trim(display_name), '') is not null,
        'hold_minutes', reservation_minutes)) from public.payment_settings where id
    );
  end if;
  return result;
end
$$;

create or replace function public.staff_reservation_link(booking_key uuid) returns text
language plpgsql stable security definer set search_path = ''
as $$
declare actor uuid := app_private.require_permission('desk_book');
begin
  return (
    select a.staff_share_token from app_private.booking_access a join public.bookings b on b.id = a.booking_id
    where b.id = booking_key and (public.has_permission('bookings_manage') or (b.source = 'counter' and b.created_by = actor))
  );
end
$$;

create or replace function public.staff_ticket_link(booking_key uuid) returns text
language plpgsql stable security definer set search_path = ''
as $$
declare can_read_all boolean := public.has_permission('tickets_read');
begin
  if not can_read_all then perform app_private.require_permission('desk_book'); end if;
  return (
    select a.share_token from app_private.ticket_access a join public.tickets t on t.id = a.ticket_id
    join public.bookings b on b.id = t.booking_id
    where b.id = booking_key and (can_read_all or (b.source = 'counter' and b.created_by = auth.uid()))
  );
end
$$;

-- Keep the existing collection transaction behind the administrator permission.
alter function public.confirm_staff_reservation(uuid, public.payment_mode, bigint, text, boolean, boolean) set schema app_private;
revoke all on function app_private.confirm_staff_reservation(uuid, public.payment_mode, bigint, text, boolean, boolean)
  from public, anon, authenticated;

create function public.confirm_staff_reservation(booking_key uuid, method public.payment_mode,
  received_paise bigint, sent_utr text, independently_verified boolean, accept_exception boolean)
returns uuid language plpgsql security definer set search_path = ''
as $$
begin
  perform app_private.require_permission('bookings_manage');
  return app_private.confirm_staff_reservation(booking_key, method, received_paise, sent_utr, independently_verified, accept_exception);
end
$$;

create function public.update_booking_contact(booking_key uuid, contact jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := app_private.require_permission('bookings_manage');
  guest_name text := nullif(trim(contact->>'name'), '');
  guest_mobile text := nullif(trim(contact->>'mobile'), '');
  guest_whatsapp text := nullif(trim(contact->>'whatsapp'), '');
  guest_email text := nullif(trim(contact->>'email'), '');
  guest_requirements text := nullif(trim(contact->>'requirements'), '');
  previous public.bookings;
  customer_key uuid;
begin
  if guest_name is null or length(guest_name) not between 2 and 120 or guest_mobile is null
    or guest_mobile !~ '^[6-9][0-9]{9}$' or guest_whatsapp !~ '^[6-9][0-9]{9}$'
    or length(guest_email) > 254 or guest_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or length(guest_requirements) > 2000 then
    raise exception 'INVALID_CONTACT';
  end if;

  select * into previous from public.bookings where id = booking_key for update;
  if not found then raise exception 'BOOKING_MISSING'; end if;
  if (previous.name, previous.mobile, previous.whatsapp, previous.email, previous.requirements)
    is not distinct from (guest_name, guest_mobile, guest_whatsapp, guest_email, guest_requirements) then
    return;
  end if;

  insert into public.customers(name, mobile, whatsapp, email)
    values (guest_name, guest_mobile, guest_whatsapp, guest_email)
    on conflict (mobile) do nothing returning id into customer_key;
  if customer_key is null then select id into strict customer_key from public.customers where mobile = guest_mobile; end if;

  update public.bookings set customer_id = customer_key, name = guest_name, mobile = guest_mobile,
    whatsapp = guest_whatsapp, email = guest_email, requirements = guest_requirements where id = booking_key;
  perform app_private.audit(actor, previous.event_id, 'booking.contact_updated', booking_key);
end
$$;

revoke all on function public.confirm_staff_reservation(uuid, public.payment_mode, bigint, text, boolean, boolean),
  public.update_booking_contact(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.confirm_staff_reservation(uuid, public.payment_mode, bigint, text, boolean, boolean),
  public.update_booking_contact(uuid, jsonb) to authenticated;
