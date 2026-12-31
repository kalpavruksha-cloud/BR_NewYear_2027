alter table public.tickets add column departed_guests integer not null default 0,
  add constraint tickets_departed_within_admitted check (departed_guests between 0 and admitted_guests);

create table app_private.guest_departures (
  request_id uuid primary key,
  ticket_id uuid not null references public.tickets on delete restrict,
  staff_id uuid not null references public.staff_profiles,
  guests integer not null check (guests > 0),
  created_at timestamptz not null default now()
);
create index guest_departures_ticket_idx on app_private.guest_departures(ticket_id, created_at desc);
revoke all on table app_private.guest_departures from public,anon,authenticated;

create function public.entry_guest_list(event_key uuid, search_text text, page_offset integer) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare needle text := lower(left(trim(coalesce(search_text,'')),100));
begin
  perform app_private.require_permission('entry_scan');
  return (
    with issued as materialized (
      select e.id as event_id, e.name as event_name, e.starts_at, b.name, b.mobile, t.serial,
        t.permitted_guests, t.admitted_guests, t.departed_guests
      from public.tickets t join public.bookings b on b.id=t.booking_id join public.events e on e.id=b.event_id
      where b.guest_list_removed_at is null and e.status<>'draft' and (
        (b.status='confirmed' and b.payment_status='verified' and t.voided_at is null)
        or t.admitted_guests>t.departed_guests
      )
    ), matched as materialized (
      select name, serial, event_name, starts_at, permitted_guests, admitted_guests, departed_guests from issued
      where (event_key is null or event_id=event_key)
        and (needle='' or strpos(lower(name),needle)>0 or strpos(lower(serial),needle)>0 or strpos(mobile,needle)>0)
    ), paged as (
      select * from matched order by starts_at desc nulls last, lower(name), serial
        limit 25 offset least(250000,greatest(0,coalesce(page_offset,0)))
    ), event_options as (
      select distinct event_id, event_name, starts_at from issued
    )
    select jsonb_build_object(
      'events',coalesce((select jsonb_agg(jsonb_build_object('id',event_id,'name',event_name)
        order by starts_at desc nulls last,event_name) from event_options),'[]'::jsonb),
      'total',(select count(*) from matched),
      'rows',coalesce((select jsonb_agg(jsonb_build_object('name',name,'serial',serial,'event',event_name,
        'permitted',permitted_guests,'admitted',admitted_guests,'departed',departed_guests)
        order by starts_at desc nulls last,lower(name),serial) from paged),'[]'::jsonb)
    )
  );
end
$$;

create or replace function app_private.entry_result(ticket_key uuid) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('id',t.id,'serial',t.serial,'customer',b.name,'event',e.name,'permitted',t.permitted_guests,
    'admitted',t.admitted_guests,'remaining',t.permitted_guests-t.admitted_guests,
    'departed',t.departed_guests,'inside',t.admitted_guests-t.departed_guests,'source',b.source,'payment',b.payment_status,
    'result',case when t.voided_at is not null or b.status<>'confirmed' or b.payment_status<>'verified'
        or e.status in ('draft','cancelled','completed') or t.admitted_guests=t.permitted_guests
        or now()<e.entry_opens_at or now()>=e.ends_at then 'invalid'
      when t.admitted_guests>0 then 'partial' else 'valid' end,
    'reason',case when t.voided_at is not null or b.status='cancelled' or e.status='cancelled' then 'Cancelled ticket or event'
      when b.status<>'confirmed' or b.payment_status<>'verified' then 'Payment is unconfirmed'
      when t.admitted_guests=t.permitted_guests then 'All guests have been admitted'
      when e.status='draft' then 'Event is unpublished'
      when now()<e.entry_opens_at then 'Entry has not opened'
      when now()>=e.ends_at or e.status='completed' then 'Entry is closed' end,
    'categories',(select string_agg(i.quantity::text || ' × ' || i.name,', ' order by i.name) from public.booking_items i where i.booking_id=b.id),
    'history',coalesce((select jsonb_agg(jsonb_build_object('time',movement.created_at,'guests',movement.guests,
      'direction',movement.direction,'reason',movement.reason,'staff',sp.display_name) order by movement.created_at desc, movement.sort_key desc)
      from (
        select c.created_at,c.guest_delta as guests,c.reason,c.staff_id,'entry' as direction,c.id::text as sort_key
        from public.check_ins c where c.ticket_id=t.id
        union all
        select d.created_at,d.guests,null,d.staff_id,'exit',d.request_id::text
        from app_private.guest_departures d where d.ticket_id=t.id
      ) movement join public.staff_profiles sp on sp.user_id=movement.staff_id
      where movement.staff_id=auth.uid() or public.has_permission('entry_correct')),'[]'::jsonb))
  from public.tickets t join public.bookings b on b.id=t.booking_id join public.events e on e.id=b.event_id where t.id=ticket_key
$$;

create function public.depart_guests(ticket_key uuid, guest_count integer, request_key uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := app_private.require_permission('entry_scan');
  t public.tickets;
  event_key uuid;
begin
  if guest_count is null or guest_count<1 or request_key is null then raise exception 'GUEST_COUNTS'; end if;
  select * into t from public.tickets where id=ticket_key for update;
  if not found then raise exception 'TICKET_MISSING'; end if;

  insert into app_private.guest_departures(request_id,ticket_id,staff_id,guests)
    values(request_key,ticket_key,actor,guest_count) on conflict (request_id) do nothing;
  if not found then
    if exists (select 1 from app_private.guest_departures where request_id=request_key and ticket_id=ticket_key
      and staff_id=actor and guests=guest_count) then return app_private.entry_result(ticket_key); end if;
    raise exception 'INVALID_REQUEST';
  end if;
  if guest_count>t.admitted_guests-t.departed_guests then raise exception 'EXIT_LIMIT'; end if;

  update public.tickets set departed_guests=departed_guests+guest_count where id=ticket_key;
  select event_id into event_key from public.bookings where id=t.booking_id;
  perform app_private.audit(actor,event_key,'entry.departed',ticket_key,jsonb_build_object('guests',guest_count));
  return app_private.entry_result(ticket_key);
end
$$;

revoke all on function public.entry_guest_list(uuid,text,integer),public.depart_guests(uuid,integer,uuid) from public,anon,authenticated;
grant execute on function public.entry_guest_list(uuid,text,integer),public.depart_guests(uuid,integer,uuid) to authenticated;
