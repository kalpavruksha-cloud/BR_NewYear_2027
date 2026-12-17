create function public.save_event(event_key uuid, patch jsonb, sections jsonb, menu jsonb) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := app_private.require_permission('event_write'); e public.events;
  capacity_state record; menu_group jsonb; menu_key uuid;
begin
  if event_key is not null then
    select * into e from public.events where id=event_key for update;
    if not found then raise exception 'EVENT_MISSING'; end if;
    e := jsonb_populate_record(e,patch);
    select * into capacity_state from app_private.inventory(event_key,null,clock_timestamp());
    if coalesce(e.capacity,0) < capacity_state.confirmed + capacity_state.reserved then raise exception 'CAPACITY_BELOW_ALLOCATED'; end if;
  else
    e := jsonb_populate_record(null::public.events,patch);
  end if;
  if jsonb_array_length(sections) > 200 or jsonb_array_length(menu) > 50 then raise exception 'TOO_MANY_ROWS'; end if;
  if event_key is null then
    insert into public.events(slug,name,reference_prefix,description,banner_path,logo_path,gallery_paths,
      starts_at,ends_at,entry_opens_at,venue,address,maps_url,contact_phone,capacity,booking_opens_at,booking_closes_at,
      terms,cancellation_policy,refund_policy,children_policy,parking_info,require_guest_breakdown,allow_corrections,release_on_cancel,status)
    values(e.slug,e.name,e.reference_prefix,e.description,e.banner_path,e.logo_path,coalesce(e.gallery_paths,'{}'),
      e.starts_at,e.ends_at,e.entry_opens_at,e.venue,e.address,e.maps_url,e.contact_phone,e.capacity,e.booking_opens_at,e.booking_closes_at,
      e.terms,e.cancellation_policy,e.refund_policy,e.children_policy,e.parking_info,coalesce(e.require_guest_breakdown,false),
      coalesce(e.allow_corrections,true),coalesce(e.release_on_cancel,false),coalesce(e.status,'draft'))
    returning id into event_key;
  else
    update public.events set slug=e.slug,name=e.name,reference_prefix=e.reference_prefix,description=e.description,
      banner_path=e.banner_path,logo_path=e.logo_path,gallery_paths=e.gallery_paths,starts_at=e.starts_at,ends_at=e.ends_at,
      entry_opens_at=e.entry_opens_at,venue=e.venue,address=e.address,maps_url=e.maps_url,contact_phone=e.contact_phone,
      capacity=e.capacity,booking_opens_at=e.booking_opens_at,booking_closes_at=e.booking_closes_at,terms=e.terms,
      cancellation_policy=e.cancellation_policy,refund_policy=e.refund_policy,children_policy=e.children_policy,
      parking_info=e.parking_info,require_guest_breakdown=e.require_guest_breakdown,allow_corrections=e.allow_corrections,
      release_on_cancel=e.release_on_cancel,status=e.status,updated_at=now() where id=event_key;
  end if;
  if sections is not null then
    delete from public.event_sections where event_id=event_key;
    insert into public.event_sections(event_id,kind,title,description,label,display_order)
    select event_key,x.kind,x.title,x.description,x.label,x.display_order
      from jsonb_to_recordset(sections) as x(kind text,title text,description text,label text,display_order integer);
  end if;
  if menu is not null then
    delete from public.food_menu_categories where event_id=event_key;
    for menu_group in select * from jsonb_array_elements(menu) loop
      if jsonb_array_length(menu_group->'items') > 100 then raise exception 'TOO_MANY_ROWS'; end if;
      insert into public.food_menu_categories(event_id,name,description,display_order)
      values(event_key,menu_group->>'name',menu_group->>'description',(menu_group->>'display_order')::integer)
      returning id into menu_key;
      insert into public.food_menu_items(category_id,name,description,display_order)
      select menu_key,x.name,x.description,x.display_order
        from jsonb_to_recordset(menu_group->'items') as x(name text,description text,display_order integer);
    end loop;
  end if;
  perform app_private.audit(actor,event_key,'event.saved',event_key,jsonb_build_object('status',coalesce(e.status,'draft')));
  return event_key;
end
$$;

create function public.duplicate_event(event_key uuid, new_name text, new_slug text, new_prefix text) returns uuid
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
      children_per_ticket,inventory_limit,max_per_booking,active,display_order from public.ticket_categories where event_id=event_key;
  perform app_private.audit(actor,copy_id,'event.duplicated',copy_id,jsonb_build_object('source',event_key));
  return copy_id;
end
$$;

create function public.save_category(event_key uuid, category_key uuid, patch jsonb) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare actor uuid := app_private.require_permission('event_write'); c public.ticket_categories; usage_count bigint;
begin
  perform 1 from public.events where id=event_key for update;
  if not found then raise exception 'EVENT_MISSING'; end if;
  if category_key is not null then
    select * into c from public.ticket_categories where id=category_key and event_id=event_key for update;
    if not found then raise exception 'INVALID_SELECTION'; end if;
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
    values(event_key,c.name,c.description,coalesce(c.inclusions,'{}'),c.image_path,c.price_paise,c.offer_paise,c.offer_starts_at,
      c.offer_ends_at,c.guests_per_ticket,coalesce(c.adults_per_ticket,0),coalesce(c.children_per_ticket,0),c.inventory_limit,
      coalesce(c.max_per_booking,10),coalesce(c.active,true),coalesce(c.display_order,0)) returning id into category_key;
  end if;
  perform app_private.audit(actor,event_key,'category.saved',category_key);
  return category_key;
end
$$;

create function public.save_settings(area text, patch jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare actor uuid := app_private.require_permission('settings_write'); org public.organisation_settings; pay public.payment_settings;
begin
  if area='organisation' then
    select * into org from public.organisation_settings where id for update;
    org := jsonb_populate_record(org,patch);
    update public.organisation_settings set name=org.name,group_name=org.group_name,logo_path=org.logo_path,
      primary_color=org.primary_color,accent_color=org.accent_color,contact_phone=org.contact_phone,alternate_phone=org.alternate_phone,
      address=org.address,maps_url=org.maps_url,social_links=org.social_links,footer_text=org.footer_text where id;
  elsif area='payment' then
    select * into pay from public.payment_settings where id for update;
    pay := jsonb_populate_record(pay,patch);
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

create function public.save_staff(staff_key uuid, staff_name text, staff_role public.staff_role, enabled boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare actor uuid;
begin
  perform pg_advisory_xact_lock(53971,129);
  actor := app_private.require_permission('staff_manage');
  if staff_key=actor and (not enabled or staff_role<>'super_admin') then raise exception 'CANNOT_REMOVE_SELF'; end if;
  insert into public.staff_profiles(user_id,role,display_name,active) values(staff_key,staff_role,staff_name,enabled)
    on conflict(user_id) do update set role=excluded.role,display_name=excluded.display_name,active=excluded.active;
  perform app_private.audit(actor,null,'staff.saved',staff_key,jsonb_build_object('role',staff_role,'active',enabled));
end
$$;

create function public.cancel_booking(booking_key uuid, reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare actor uuid := app_private.require_permission('finance_manage'); b public.bookings; e public.events; released boolean;
begin
  if length(trim(coalesce(reason,''))) not between 3 and 2000 then raise exception 'REASON_REQUIRED'; end if;
  select * into b from public.bookings where id=booking_key;
  if not found then raise exception 'BOOKING_MISSING'; end if;
  select * into e from public.events where id=b.event_id for update;
  select * into b from public.bookings where id=booking_key for update;
  if b.status='cancelled' then return; end if;
  released := b.confirmed_at is null or (e.release_on_cancel and not exists(
    select 1 from public.tickets t where t.booking_id=booking_key and t.admitted_guests>0));
  update public.bookings set status='cancelled',cancelled_at=now(),inventory_released=released,
    allow_correction=false,public_message=null where id=booking_key;
  update public.inventory_reservations set released_at=coalesce(released_at,now()) where booking_id=booking_key;
  update public.payment_submissions set decision='cancelled',decided_by=actor,decided_at=now() where booking_id=booking_key and decision='pending';
  update public.tickets set voided_at=now() where booking_id=booking_key and voided_at is null;
  perform app_private.audit(actor,b.event_id,'booking.cancelled',booking_key,jsonb_build_object('reason',trim(reason),'released',released));
end
$$;

create function public.record_refund(booking_key uuid, refund_paise bigint, reference_text text, reason_text text, refund_date timestamptz)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare actor uuid := app_private.require_permission('finance_manage'); b public.bookings; p public.payments; prior public.refunds;
  refunded bigint; refund_key uuid;
begin
  select * into b from public.bookings where id=booking_key for update;
  if not found then raise exception 'BOOKING_MISSING'; end if;
  if b.status<>'cancelled' then raise exception 'CANCEL_FIRST'; end if;
  select * into p from public.payments where booking_id=booking_key;
  if not found or p.mode='complimentary' then raise exception 'NO_VERIFIED_PAYMENT'; end if;
  select * into prior from public.refunds where payment_id=p.id and external_reference=trim(reference_text);
  if found then
    if prior.amount_paise=refund_paise then return prior.id; end if;
    raise exception 'REFUND_REFERENCE_USED';
  end if;
  select coalesce(sum(amount_paise),0) into refunded from public.refunds where payment_id=p.id;
  if refund_paise is null or refund_paise <= 0 or refund_paise > p.amount_paise-refunded then raise exception 'REFUND_AMOUNT'; end if;
  if refund_date is null or refund_date > now() or refund_date < p.received_at then raise exception 'INVALID_DATE'; end if;
  insert into public.refunds(booking_id,payment_id,amount_paise,external_reference,reason,recorded_by,refunded_at)
    values(booking_key,p.id,refund_paise,trim(reference_text),trim(reason_text),actor,refund_date) returning id into refund_key;
  if refunded+refund_paise=p.amount_paise then update public.bookings set payment_status='refunded' where id=booking_key; end if;
  perform app_private.audit(actor,b.event_id,'refund.recorded',booking_key,jsonb_build_object('refund',refund_key,'amount_paise',refund_paise));
  return refund_key;
end
$$;

create function app_private.ticket_payload(ticket_key uuid) returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_build_object('serial',t.serial,'guest_count',t.permitted_guests,'reference',b.reference,'customer',b.name,
    'event',to_jsonb(e),'organisation',app_private.public_org(),'source',b.source,'created_at',t.created_at,'entry_token',ta.entry_token,
    'items',(select jsonb_agg(to_jsonb(i) order by i.name) from public.booking_items i where i.booking_id=b.id),
    'valid', t.voided_at is null and b.status='confirmed' and b.payment_status='verified' and e.status<>'cancelled',
    'terms',b.terms_snapshot)
  from public.tickets t join app_private.ticket_access ta on ta.ticket_id=t.id
  join public.bookings b on b.id=t.booking_id join public.events e on e.id=b.event_id where t.id=ticket_key
$$;

create function public.share_ticket(token text) returns jsonb language sql stable security definer set search_path = ''
as $$
  select app_private.ticket_payload(ticket_id) from app_private.ticket_access where share_token=token
$$;

create function public.staff_ticket_link(booking_key uuid) returns text
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app_private.require_permission('tickets_read');
  return (select ta.share_token from app_private.ticket_access ta join public.tickets t on t.id=ta.ticket_id where t.booking_id=booking_key);
end
$$;

create function app_private.entry_result(ticket_key uuid) returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object('id',t.id,'serial',t.serial,'customer',b.name,'event',e.name,'permitted',t.permitted_guests,
    'admitted',t.admitted_guests,'remaining',t.permitted_guests-t.admitted_guests,'source',b.source,'payment',b.payment_status,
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
    'history',coalesce((select jsonb_agg(jsonb_build_object('time',c.created_at,'guests',c.guest_delta,'reason',c.reason,'staff',sp.display_name)
      order by c.created_at desc,c.id desc) from public.check_ins c join public.staff_profiles sp on sp.user_id=c.staff_id
      where c.ticket_id=t.id and (c.staff_id=auth.uid() or public.has_permission('entry_correct'))),'[]'::jsonb))
  from public.tickets t join public.bookings b on b.id=t.booking_id join public.events e on e.id=b.event_id where t.id=ticket_key
$$;

create function public.entry_lookup(lookup_code text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare ticket_key uuid;
begin
  perform app_private.require_permission('entry_scan');
  if lookup_code ~ '^[0-9a-f]{64}$' then
    select ticket_id into ticket_key from app_private.ticket_access where entry_token=lookup_code;
  else
    select id into ticket_key from public.tickets where serial=upper(trim(lookup_code));
  end if;
  return app_private.entry_result(ticket_key);
end
$$;

create function public.admit_guests(ticket_key uuid, guest_delta integer, request_key uuid, correction_reason text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid; b public.bookings; e public.events; t public.tickets; prior public.check_ins;
  is_correction boolean := correction_reason is not null;
begin
  actor := app_private.require_permission(case when is_correction then 'entry_correct' else 'entry_scan' end);
  select b1.* into b from public.bookings b1 join public.tickets t1 on t1.booking_id=b1.id where t1.id=ticket_key;
  if not found then raise exception 'TICKET_MISSING'; end if;
  perform 1 from public.events where id=b.event_id for share;
  select * into e from public.events where id=b.event_id;
  select * into b from public.bookings where id=b.id for update;
  select * into t from public.tickets where id=ticket_key for update;
  select * into prior from public.check_ins where request_id=request_key;
  if found then
    if prior.ticket_id=ticket_key and prior.staff_id=actor and prior.guest_delta=guest_delta then
      return app_private.entry_result(ticket_key);
    end if;
    raise exception 'INVALID_REQUEST';
  end if;
  if guest_delta is null or guest_delta=0 or request_key is null then raise exception 'GUEST_COUNTS'; end if;
  if is_correction then
    if length(trim(correction_reason)) not between 3 and 2000 then raise exception 'REASON_REQUIRED'; end if;
    if b.inventory_released and guest_delta>0 then raise exception 'TICKET_INVALID'; end if;
  else
    if guest_delta<1 or t.voided_at is not null or b.status<>'confirmed' or b.payment_status<>'verified'
      or e.status in ('draft','cancelled','completed') or clock_timestamp()<e.entry_opens_at or clock_timestamp()>=e.ends_at
      then raise exception 'TICKET_INVALID'; end if;
  end if;
  if guest_delta < -t.admitted_guests or guest_delta > t.permitted_guests-t.admitted_guests then raise exception 'ENTRY_LIMIT'; end if;
  update public.tickets set admitted_guests=admitted_guests+admit_guests.guest_delta where id=ticket_key;
  insert into public.check_ins(ticket_id,guest_delta,staff_id,reason,request_id)
    values(ticket_key,guest_delta,actor,trim(correction_reason),request_key);
  perform app_private.audit(actor,b.event_id,case when is_correction then 'entry.corrected' else 'entry.admitted' end,
    ticket_key,jsonb_build_object('guest_delta',guest_delta,'reason',correction_reason));
  return app_private.entry_result(ticket_key);
end
$$;

revoke all on all functions in schema app_private from public, anon, authenticated;
revoke all on function public.save_event(uuid,jsonb,jsonb,jsonb),public.duplicate_event(uuid,text,text,text),
  public.save_category(uuid,uuid,jsonb),public.save_settings(text,jsonb),public.save_staff(uuid,text,public.staff_role,boolean),
  public.cancel_booking(uuid,text),public.record_refund(uuid,bigint,text,text,timestamptz),public.share_ticket(text),
  public.staff_ticket_link(uuid),public.entry_lookup(text),public.admit_guests(uuid,integer,uuid,text) from public, anon, authenticated;
grant execute on function public.share_ticket(text) to service_role;
grant execute on function public.save_event(uuid,jsonb,jsonb,jsonb),public.duplicate_event(uuid,text,text,text),
  public.save_category(uuid,uuid,jsonb),public.save_settings(text,jsonb),public.save_staff(uuid,text,public.staff_role,boolean),
  public.cancel_booking(uuid,text),public.record_refund(uuid,bigint,text,text,timestamptz),public.staff_ticket_link(uuid),
  public.entry_lookup(text),public.admit_guests(uuid,integer,uuid,text) to authenticated;
