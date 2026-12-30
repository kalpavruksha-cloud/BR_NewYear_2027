insert into public.roles (role,name) values ('admin','Admin')
on conflict (role) do update set name=excluded.name;

insert into public.role_permissions (role,permission)
  select 'admin',permission from public.role_permissions where role='super_admin'
on conflict do nothing;

delete from public.role_permissions
  where role in ('event_manager','booking_staff') and permission not in ('bookings_read','desk_book','payments_review');
insert into public.role_permissions (role,permission)
  select role,permission from (values ('event_manager'::public.staff_role),('booking_staff')) r(role)
  cross join (values ('bookings_read'),('desk_book'),('payments_review')) p(permission)
on conflict do nothing;

create or replace function public.save_staff(staff_key uuid, staff_name text, staff_role public.staff_role, enabled boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare actor uuid;
begin
  perform pg_advisory_xact_lock(53971,129);
  actor := app_private.require_permission('staff_manage');
  if staff_key=actor and (not enabled or staff_role not in ('super_admin','admin')) then raise exception 'CANNOT_REMOVE_SELF'; end if;
  insert into public.staff_profiles(user_id,role,display_name,active) values(staff_key,staff_role,staff_name,enabled)
    on conflict(user_id) do update set role=excluded.role,display_name=excluded.display_name,active=excluded.active;
  perform app_private.audit(actor,null,'staff.saved',staff_key,jsonb_build_object('role',staff_role,'active',enabled));
end
$$;

alter policy event_staff on public.events
using ((select public.has_permission('event_write')) or (status <> 'draft' and (
  (select public.has_permission('bookings_read')) or (select public.has_permission('payments_review'))
  or (select public.has_permission('desk_book'))
)));

alter policy category_staff on public.ticket_categories
using ((select public.has_permission('event_write')) or (select public.has_permission('reports_ops')) or exists (
  select 1 from public.events e where e.id=ticket_categories.event_id and (
    (e.status <> 'draft' and (select public.has_permission('bookings_read')))
    or (e.status in ('published','booking_open','booking_closed') and e.ends_at>now()
      and (select public.has_permission('desk_book')))
  )
));

alter policy tickets_staff on public.tickets
using ((select public.has_permission('tickets_read')) or (select public.has_permission('bookings_read'))
  or ((select public.has_permission('desk_book')) and exists (
    select 1 from public.bookings b where b.id=tickets.booking_id and b.source='counter' and b.created_by=(select auth.uid())
  )));

create or replace function public.staff_reservation_link(booking_key uuid) returns text
language plpgsql stable security definer set search_path = ''
as $$
declare actor uuid := app_private.require_permission('desk_book');
begin
  return (
    select a.staff_share_token from app_private.booking_access a join public.bookings b on b.id=a.booking_id
    where b.id=booking_key and b.source='counter' and (public.has_permission('bookings_read') or b.created_by=actor)
  );
end
$$;

create or replace function public.staff_ticket_link(booking_key uuid) returns text
language plpgsql stable security definer set search_path = ''
as $$
declare can_read_all boolean := public.has_permission('tickets_read') or public.has_permission('bookings_read');
begin
  if not can_read_all then perform app_private.require_permission('desk_book'); end if;
  return (
    select a.share_token from app_private.ticket_access a join public.tickets t on t.id=a.ticket_id
    join public.bookings b on b.id=t.booking_id
    where b.id=booking_key and (can_read_all or (b.source='counter' and b.created_by=auth.uid()))
  );
end
$$;

create or replace function public.confirm_staff_reservation(booking_key uuid, method public.payment_mode,
  received_paise bigint, sent_utr text, independently_verified boolean, accept_exception boolean)
returns uuid language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(accept_exception,false) then
    perform app_private.require_permission('finance_manage');
  else
    perform app_private.require_permission('payments_review');
  end if;
  return app_private.confirm_staff_reservation(booking_key, method, received_paise, sent_utr, independently_verified, accept_exception);
end
$$;
