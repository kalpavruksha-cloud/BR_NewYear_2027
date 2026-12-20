alter table public.ticket_categories add column archived_at timestamptz;
alter table public.ticket_categories add constraint archived_category_inactive check (archived_at is null or not active);

alter table public.bookings alter column customer_id drop not null;
alter table public.bookings drop constraint bookings_customer_id_fkey,
  add constraint bookings_customer_id_fkey foreign key (customer_id) references public.customers on delete set null;

insert into public.role_permissions(role,permission) values ('super_admin','customer_remove');

create function public.remove_ticket_category(event_key uuid, category_key uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := app_private.require_permission('event_remove');
  category public.ticket_categories;
begin
  -- Checkout and category edits use the event lock before reading or changing ticket inventory.
  perform 1 from public.events where id=event_key for update;
  select * into category from public.ticket_categories where id=category_key and event_id=event_key for update;
  if not found or category.archived_at is not null then return; end if;

  if exists (select 1 from public.booking_items where category_id=category_key) then
    update public.ticket_categories set active=false, archived_at=now() where id=category_key;
    perform app_private.audit(actor,event_key,'category.archived',category_key);
  else
    delete from public.ticket_categories where id=category_key;
    perform app_private.audit(actor,event_key,'category.deleted',category_key);
  end if;
end
$$;

create or replace function public.save_category(event_key uuid, category_key uuid, patch jsonb) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare actor uuid := app_private.require_permission('event_write'); c public.ticket_categories; usage_count bigint;
begin
  perform 1 from public.events where id=event_key for update;
  if not found then raise exception 'EVENT_MISSING'; end if;
  if category_key is not null then
    select * into c from public.ticket_categories where id=category_key and event_id=event_key for update;
    if not found or c.archived_at is not null then raise exception 'CATEGORY_REMOVED'; end if;
    c := jsonb_populate_record(c,patch);
    select coalesce((i.category_counts->>category_key::text)::bigint,0) into usage_count
      from app_private.inventory(event_key,null,clock_timestamp()) i;
    if c.inventory_limit < usage_count then raise exception 'CAPACITY_BELOW_ALLOCATED'; end if;
    update public.ticket_categories set name=c.name,description=c.description,inclusions=c.inclusions,image_path=c.image_path,
      price_paise=c.price_paise,offer_paise=c.offer_paise,offer_starts_at=c.offer_starts_at,offer_ends_at=c.offer_ends_at,
      guests_per_ticket=c.guests_per_ticket,adults_per_ticket=c.adults_per_ticket,children_per_ticket=c.children_per_ticket,
      inventory_limit=c.inventory_limit,max_per_booking=c.max_per_booking,active=c.active,display_order=c.display_order where id=category_key;
  else
    c := jsonb_populate_record(null::public.ticket_categories,patch);
    insert into public.ticket_categories(event_id,name,description,inclusions,image_path,price_paise,offer_paise,offer_starts_at,
      offer_ends_at,guests_per_ticket,adults_per_ticket,children_per_ticket,inventory_limit,max_per_booking,active,display_order)
    values(event_key,c.name,c.description,coalesce(c.inclusions,'{}'),c.image_path,c.price_paise,c.offer_paise,c.offer_starts_at,c.offer_ends_at,
      c.guests_per_ticket,coalesce(c.adults_per_ticket,0),coalesce(c.children_per_ticket,0),c.inventory_limit,
      coalesce(c.max_per_booking,10),coalesce(c.active,true),coalesce(c.display_order,0)) returning id into category_key;
  end if;
  perform app_private.audit(actor,event_key,'category.saved',category_key);
  return category_key;
end
$$;

create or replace function public.duplicate_event(event_key uuid, new_name text, new_slug text, new_prefix text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare actor uuid := app_private.require_permission('event_write'); e public.events; copy_id uuid; old_section record; menu_key uuid;
begin
  select * into e from public.events where id=event_key for share;
  if not found then raise exception 'EVENT_MISSING'; end if;
  insert into public.events(name,slug,reference_prefix,description,banner_path,logo_path,gallery_paths,venue,address,maps_url,contact_phone,
    capacity,terms,cancellation_policy,refund_policy,children_policy,parking_info,require_guest_breakdown,allow_corrections,release_on_cancel)
  values(new_name,new_slug,new_prefix,e.description,e.banner_path,e.logo_path,e.gallery_paths,e.venue,e.address,e.maps_url,e.contact_phone,
    e.capacity,e.terms,e.cancellation_policy,e.refund_policy,e.children_policy,e.parking_info,e.require_guest_breakdown,e.allow_corrections,e.release_on_cancel)
  returning id into copy_id;
  insert into public.event_sections(event_id,kind,title,description,label,display_order)
    select copy_id,kind,title,description,label,display_order from public.event_sections where event_id=event_key;
  for old_section in select * from public.food_menu_categories where event_id=event_key loop
    insert into public.food_menu_categories(event_id,name,description,display_order)
      values(copy_id,old_section.name,old_section.description,old_section.display_order) returning id into menu_key;
    insert into public.food_menu_items(category_id,name,description,display_order)
      select menu_key,name,description,display_order from public.food_menu_items where category_id=old_section.id;
  end loop;
  insert into public.ticket_categories(event_id,name,description,inclusions,image_path,price_paise,offer_paise,guests_per_ticket,
    adults_per_ticket,children_per_ticket,inventory_limit,max_per_booking,active,display_order)
    select copy_id,name,description,inclusions,image_path,price_paise,null,guests_per_ticket,adults_per_ticket,
      children_per_ticket,inventory_limit,max_per_booking,active,display_order
    from public.ticket_categories where event_id=event_key and archived_at is null;
  perform app_private.audit(actor,copy_id,'event.duplicated',copy_id,jsonb_build_object('source',event_key));
  return copy_id;
end
$$;

create function public.delete_customer_record(customer_key uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare actor uuid := app_private.require_permission('customer_remove');
begin
  delete from public.customers where id=customer_key;
  if found then perform app_private.audit(actor,null,'customer.deleted',customer_key); end if;
end
$$;

create function public.staff_accounts()
returns table(user_id uuid, display_name text, role public.staff_role, active boolean, email text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app_private.require_permission('staff_manage');
  return query select s.user_id,s.display_name,s.role,s.active,u.email::text
    from public.staff_profiles s join auth.users u on u.id=s.user_id order by s.display_name,s.user_id;
end
$$;

create function public.audit_staff_sign_in_change(staff_key uuid, changed_field text) returns void
language plpgsql security definer set search_path = ''
as $$
declare actor uuid := app_private.require_permission('staff_manage');
begin
  if changed_field is null or changed_field not in ('email','password') then raise exception 'INVALID_REQUEST'; end if;
  perform app_private.audit(actor,null,'staff.sign_in_updated',staff_key,jsonb_build_object('field',changed_field));
end
$$;

create function public.staff_access() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('user_id',s.user_id,'display_name',s.display_name,'role',s.role,'active',s.active,
    'permissions',coalesce((select jsonb_agg(p.permission) from public.role_permissions p where p.role=s.role),'[]'::jsonb))
  from public.staff_profiles s where s.user_id=auth.uid() and s.active
$$;

create function public.staff_booking_page(event_key uuid, complimentary boolean) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app_private.require_permission(case when complimentary then 'finance_manage' else 'desk_book' end);
  return (
    with options as materialized (
      select e.id,e.name,e.starts_at from public.events e
      where e.status in ('published','booking_open','booking_closed') and e.archived_at is null and e.ends_at>now()
      order by e.starts_at,e.id limit 1000
    ), selected as (
      select id from options order by (id=event_key) desc nulls last,starts_at,id limit 1
    )
    select jsonb_build_object('events',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by starts_at,id)
      from options),'[]'::jsonb),'selected_id',(select id from selected),'view',(select public.staff_event(id) from selected))
  );
end
$$;

revoke all on function public.remove_ticket_category(uuid,uuid),public.delete_customer_record(uuid),public.staff_accounts(),
  public.audit_staff_sign_in_change(uuid,text),public.staff_access(),public.staff_booking_page(uuid,boolean) from public,anon,authenticated;
grant execute on function public.remove_ticket_category(uuid,uuid),public.delete_customer_record(uuid),public.staff_accounts(),
  public.audit_staff_sign_in_change(uuid,text),public.staff_access(),public.staff_booking_page(uuid,boolean) to authenticated;
