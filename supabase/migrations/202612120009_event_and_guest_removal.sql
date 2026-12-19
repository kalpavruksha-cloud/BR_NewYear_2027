alter table public.bookings add column guest_list_removed_at timestamptz;
alter table public.events add column archived_at timestamptz;

-- A deleted event can leave operational audit records behind.
alter table public.activity_logs
  drop constraint activity_logs_event_id_fkey,
  add constraint activity_logs_event_id_fkey foreign key (event_id) references public.events on delete set null;

insert into public.role_permissions(role,permission) values ('super_admin','event_remove');

create function public.set_guest_list_visibility(booking_key uuid, remove_from_list boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := app_private.require_permission('bookings_manage');
  event_key uuid;
begin
  if remove_from_list is null then raise exception 'INVALID_REQUEST'; end if;
  update public.bookings
    set guest_list_removed_at = case when remove_from_list then now() end
    where id=booking_key and (guest_list_removed_at is not null) is distinct from remove_from_list
    returning event_id into event_key;
  if found then
    perform app_private.audit(actor,event_key,
      case when remove_from_list then 'booking.removed_from_guest_list' else 'booking.restored_to_guest_list' end,booking_key);
  elsif not exists (select 1 from public.bookings where id=booking_key) then
    raise exception 'BOOKING_MISSING';
  end if;
end
$$;

create or replace function public.booking_register(filters jsonb, page_offset integer) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare removed_view boolean := coalesce(filters->>'removed','false')='true';
begin
  perform app_private.require_permission('bookings_read');
  if removed_view then perform app_private.require_permission('bookings_manage'); end if;
  return (
    with matched as materialized (
      select * from app_private.filtered_bookings(filters)
      where (guest_list_removed_at is not null)=removed_view
    ), paged as (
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

create function public.set_event_archived(event_key uuid, archive boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare actor uuid := app_private.require_permission('event_remove');
begin
  if archive is null then raise exception 'INVALID_REQUEST'; end if;
  update public.events
    set archived_at = case when archive then now() end, updated_at=now()
    where id=event_key and (archived_at is not null) is distinct from archive;
  if found then
    perform app_private.audit(actor,event_key,case when archive then 'event.archived' else 'event.restored' end,event_key);
  elsif not exists (select 1 from public.events where id=event_key) then
    raise exception 'EVENT_MISSING';
  end if;
end
$$;

create function public.delete_event(event_key uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := app_private.require_permission('event_remove');
  event_row public.events;
begin
  -- Checkout and category changes lock this same row before writing.
  select * into event_row from public.events where id=event_key for update;
  if not found then return; end if;
  if exists (select 1 from public.bookings where event_id=event_key) then
    raise exception 'EVENT_HAS_BOOKINGS';
  end if;
  delete from public.ticket_categories where event_id=event_key;
  delete from public.events where id=event_key;
  perform app_private.audit(actor,null,'event.deleted',event_key,
    jsonb_build_object('event_name',event_row.name,'slug',event_row.slug));
end
$$;

create function app_private.prevent_archived_event_bookings() returns trigger
language plpgsql set search_path = ''
as $$
declare archived timestamptz;
begin
  select archived_at into archived from public.events where id=new.event_id for share;
  if archived is not null then raise exception 'EVENT_ARCHIVED'; end if;
  return new;
end
$$;
create trigger prevent_archived_event_bookings before insert on public.bookings
for each row execute function app_private.prevent_archived_event_bookings();

create or replace function public.catalog() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('organisation', app_private.public_org(), 'events', coalesce((
    select jsonb_agg(to_jsonb(e) order by e.starts_at,e.id) from (
      select id,slug,name,description,banner_path,starts_at,ends_at,venue,status from public.events
      where status <> 'draft' and archived_at is null
    ) e
  ), '[]'::jsonb))
$$;

create or replace function public.published_event(event_slug text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select app_private.event_payload(id) from public.events where slug=event_slug and status<>'draft' and archived_at is null
$$;

revoke all on function public.set_guest_list_visibility(uuid,boolean), public.set_event_archived(uuid,boolean),
  public.delete_event(uuid), app_private.prevent_archived_event_bookings() from public, anon, authenticated;
grant execute on function public.set_guest_list_visibility(uuid,boolean), public.set_event_archived(uuid,boolean),
  public.delete_event(uuid) to authenticated;
