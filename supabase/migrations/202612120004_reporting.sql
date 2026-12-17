create function app_private.filtered_bookings(filters jsonb) returns setof public.bookings
language sql stable set search_path = ''
as $$
  select b.* from public.bookings b
  where (nullif(filters->>'event','') is null or b.event_id=(filters->>'event')::uuid)
    and (nullif(filters->>'from','') is null or b.created_at >= (filters->>'from')::timestamptz)
    and (nullif(filters->>'to','') is null or b.created_at < (filters->>'to')::timestamptz)
    and (nullif(filters->>'source','') is null or b.source::text=filters->>'source')
    and (nullif(filters->>'payment','') is null or b.payment_status::text=filters->>'payment')
    and (nullif(filters->>'status','') is null or
      (case when b.status='payment_pending' and exists(select 1 from public.inventory_reservations r where r.booking_id=b.id and r.expires_at<=now())
        then 'expired' else b.status::text end)=filters->>'status')
    and (nullif(filters->>'category','') is null or exists(
      select 1 from public.booking_items i where i.booking_id=b.id and i.category_id=(filters->>'category')::uuid))
    and (nullif(filters->>'q','') is null or position(lower(filters->>'q') in lower(b.name||' '||b.mobile||' '||b.reference))>0
      or exists(select 1 from public.tickets t where t.booking_id=b.id and position(upper(filters->>'q') in t.serial)>0))
$$;

create function public.booking_register(filters jsonb, page_offset integer) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app_private.require_permission('bookings_read');
  return (
    with matched as materialized (select * from app_private.filtered_bookings(filters)), paged as (
      select b.id,b.reference,b.name,b.mobile,b.source,b.payment_status,b.guests,b.created_at,b.total_paise,e.name as event_name,
        case when b.status='payment_pending' and r.expires_at<=now() then 'expired' else b.status::text end status,
        t.serial,t.admitted_guests,
        (select string_agg(i.quantity::text||' × '||i.name,', ' order by i.name) from public.booking_items i where i.booking_id=b.id) categories
      from matched b join public.events e on e.id=b.event_id left join public.inventory_reservations r on r.booking_id=b.id
      left join public.tickets t on t.booking_id=b.id order by b.created_at desc,b.id desc limit 25 offset greatest(page_offset,0)
    )
    select jsonb_build_object('total',(select count(*) from matched),'rows',coalesce(
      (select jsonb_agg(to_jsonb(p) order by p.created_at desc,p.id desc) from paged p),'[]'::jsonb))
  );
end
$$;

create function public.dashboard_stats(filters jsonb) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare show_money boolean := public.has_permission('reports_private');
begin
  perform app_private.require_permission('reports_ops');
  return (
    with bookings as materialized(select * from app_private.filtered_bookings(filters)),
    event_space as (
      select coalesce(sum(e.capacity),0) capacity, coalesce(sum(i.available),0) available, coalesce(sum(i.reserved),0) reserved
      from public.events e cross join lateral app_private.inventory(e.id) i
      where (nullif(filters->>'event','') is not null and e.id=(filters->>'event')::uuid)
        or (nullif(filters->>'event','') is null and e.status in ('published','booking_open','booking_closed','sold_out'))
    ), sales as (
      select to_char(b.confirmed_at at time zone 'Asia/Kolkata','YYYY-MM-DD') label, sum(i.quantity) value
      from bookings b join public.booking_items i on i.booking_id=b.id where b.confirmed_at is not null group by 1
      order by 1 desc limit 30
    ), revenue as (
      select to_char(p.verified_at at time zone 'Asia/Kolkata','YYYY-MM-DD') label, sum(p.amount_paise) value
      from bookings b join public.payments p on p.booking_id=b.id where show_money and p.mode<>'complimentary'
      group by 1 order by 1 desc limit 30
    ), categories as (
      select i.name label,sum(i.quantity) value from bookings b join public.booking_items i on i.booking_id=b.id
      where b.status='confirmed' group by i.name order by 2 desc,1 limit 20
    ), sources as (select source label,count(*) value from bookings group by source),
    payment_statuses as (select payment_status label,count(*) value from bookings group by payment_status),
    attendance as (
      select coalesce(sum(t.admitted_guests),0) admitted,
        coalesce(sum(t.permitted_guests-t.admitted_guests) filter(where t.voided_at is null and b.status='confirmed'),0) remaining
      from bookings b join public.tickets t on t.booking_id=b.id
    )
    select jsonb_build_object('capacity',es.capacity,'available',es.available,'reserved',es.reserved,
      'bookings',(select count(*) from bookings),
      'confirmed',(select coalesce(sum(guests),0) from bookings where status='confirmed'),
      'online',(select count(*) from bookings where source='online'),
      'counter',(select count(*) from bookings where source='counter'),
      'pending',(select count(*) from bookings where status='under_verification' and payment_status='under_verification'),
      'revenue',case when show_money then (select coalesce(sum(p.amount_paise),0) from public.payments p join bookings b on b.id=p.booking_id) end,
      'refunds',case when show_money then (select coalesce(sum(r.amount_paise),0) from public.refunds r join bookings b on b.id=r.booking_id) end,
      'complimentary',(select coalesce(sum(guests),0) from bookings where source='complimentary' and status='confirmed'),
      'admitted',a.admitted,'remaining',a.remaining,
      'charts',jsonb_build_object('sales',coalesce((select jsonb_agg(to_jsonb(x) order by x.label) from sales x),'[]'::jsonb),
        'revenue',coalesce((select jsonb_agg(to_jsonb(x) order by x.label) from revenue x),'[]'::jsonb),
        'categories',coalesce((select jsonb_agg(to_jsonb(x) order by x.value desc,x.label) from categories x),'[]'::jsonb),
        'sources',coalesce((select jsonb_agg(to_jsonb(x) order by x.label) from sources x),'[]'::jsonb),
        'payments',coalesce((select jsonb_agg(to_jsonb(x) order by x.label) from payment_statuses x),'[]'::jsonb),
        'attendance',jsonb_build_array(jsonb_build_object('label','Admitted','value',a.admitted),jsonb_build_object('label','Remaining','value',a.remaining))))
    from event_space es cross join attendance a
  );
end
$$;

create function public.report_rows(report_kind text, filters jsonb, page_offset integer, page_size integer)
returns setof jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if report_kind in ('categories','attendance','remaining','daily','complimentary','staff_sales') then
    perform app_private.require_permission('reports_ops');
  elsif report_kind in ('register','confirmed','pending','rejected','revenue','cash','upi','cancelled','refunds','customers') then
    perform app_private.require_permission('reports_private');
  else raise exception 'INVALID_REPORT';
  end if;
  return query
    with matches as materialized (select * from app_private.filtered_bookings(case when report_kind in ('refunds','revenue','cash','upi','daily','attendance') then filters-'from'-'to' else filters end)),
    booking_rows as (
      select b.*,e.name as event_name,t.serial,t.admitted_guests,
        case when b.status='payment_pending' and r.expires_at<=now() then 'expired' else b.status::text end effective_status
      from matches b join public.events e on e.id=b.event_id left join public.tickets t on t.booking_id=b.id
      left join public.inventory_reservations r on r.booking_id=b.id
    ), documents as (
      select b.created_at stamp,b.reference sort_key,jsonb_build_object('reference',b.reference,'event',b.event_name,'customer',b.name,
        'mobile',b.mobile,'source',b.source,'booking_status',b.effective_status,'payment_status',b.payment_status,'guests',b.guests,
        'amount_inr',b.total_paise::numeric/100,'ticket',b.serial,'booked_at',to_char(b.created_at at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS'),
        'categories',(select string_agg(i.quantity::text||' x '||i.name,', ' order by i.name) from public.booking_items i where i.booking_id=b.id)) document
      from booking_rows b where report_kind='register' or (report_kind='confirmed' and b.status='confirmed')
        or (report_kind='pending' and b.status in ('payment_pending','under_verification') and b.effective_status<>'expired')
        or (report_kind='rejected' and b.payment_status='rejected') or (report_kind='cancelled' and b.status='cancelled')
      union all
      select p.verified_at,p.id::text,jsonb_build_object('reference',b.reference,'event',b.event_name,'mode',p.mode,'transaction_reference',p.utr,
        'amount_inr',p.amount_paise::numeric/100,'staff',s.display_name,'verified_at',to_char(p.verified_at at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS'))
      from booking_rows b join public.payments p on p.booking_id=b.id join public.staff_profiles s on s.user_id=p.verified_by
      where p.mode<>'complimentary' and (report_kind='revenue' or report_kind=p.mode::text)
        and (nullif(filters->>'from','') is null or p.verified_at >= (filters->>'from')::timestamptz)
        and (nullif(filters->>'to','') is null or p.verified_at < (filters->>'to')::timestamptz)
      union all
      select r.refunded_at,r.id::text,jsonb_build_object('reference',b.reference,'event',b.event_name,'refund_reference',r.external_reference,
        'amount_inr',r.amount_paise::numeric/100,'reason',r.reason,'staff',s.display_name,
        'refunded_at',to_char(r.refunded_at at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS'))
      from booking_rows b join public.refunds r on r.booking_id=b.id join public.staff_profiles s on s.user_id=r.recorded_by
      where report_kind='refunds' and (nullif(filters->>'from','') is null or r.refunded_at >= (filters->>'from')::timestamptz)
        and (nullif(filters->>'to','') is null or r.refunded_at < (filters->>'to')::timestamptz)
      union all
      select null::timestamptz,b.event_name||' '||i.name,jsonb_build_object('event',b.event_name,'category',i.name,
        'tickets',sum(i.quantity),'guests',sum(i.quantity*i.guests_per_ticket))
      from booking_rows b join public.booking_items i on i.booking_id=b.id
      where report_kind='categories' and b.status='confirmed' group by b.event_name,i.category_id,i.name
      union all
      select null::timestamptz,((b.confirmed_at at time zone 'Asia/Kolkata')::date)::text||b.event_name,
        jsonb_build_object('date',(b.confirmed_at at time zone 'Asia/Kolkata')::date,'event',b.event_name,
          'bookings',count(distinct b.id),'tickets',sum(i.quantity),'guests',sum(i.quantity*i.guests_per_ticket))
      from booking_rows b join public.booking_items i on i.booking_id=b.id
      where report_kind='daily' and b.confirmed_at is not null
        and (nullif(filters->>'from','') is null or b.confirmed_at >= (filters->>'from')::timestamptz)
        and (nullif(filters->>'to','') is null or b.confirmed_at < (filters->>'to')::timestamptz)
      group by (b.confirmed_at at time zone 'Asia/Kolkata')::date,b.event_name
      union all
      select null::timestamptz,s.user_id::text||b.event_name,jsonb_build_object('staff',s.display_name,'event',b.event_name,
        'bookings',count(distinct b.id),'tickets',sum(i.quantity),'guests',sum(i.quantity*i.guests_per_ticket))
      from booking_rows b join public.staff_profiles s on s.user_id=b.created_by join public.booking_items i on i.booking_id=b.id
      where report_kind='staff_sales' and b.status='confirmed' group by s.user_id,s.display_name,b.event_name
      union all
      select b.created_at,b.reference,jsonb_build_object('event',b.event_name,'reference',b.reference,'ticket',b.serial,'guests',b.guests,
        'status',b.status,'staff',s.display_name) from booking_rows b join public.staff_profiles s on s.user_id=b.created_by
      where report_kind='complimentary' and b.source='complimentary'
      union all
      select c.created_at,c.id::text,jsonb_build_object('event',b.event_name,'ticket',b.serial,'reference',b.reference,
        'guest_change',c.guest_delta,'admitted_total',b.admitted_guests,'staff',s.display_name,'reason',c.reason,
        'admitted_at',to_char(c.created_at at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS'))
      from booking_rows b join public.tickets t on t.booking_id=b.id join public.check_ins c on c.ticket_id=t.id
        join public.staff_profiles s on s.user_id=c.staff_id
      where report_kind='attendance' and (nullif(filters->>'from','') is null or c.created_at >= (filters->>'from')::timestamptz)
        and (nullif(filters->>'to','') is null or c.created_at < (filters->>'to')::timestamptz)
      union all
      select b.created_at,b.reference,jsonb_build_object('event',b.event_name,'ticket',b.serial,'reference',b.reference,
        'permitted',b.guests,'admitted',b.admitted_guests,'remaining',b.guests-b.admitted_guests)
      from booking_rows b where report_kind='remaining' and b.status='confirmed' and b.admitted_guests<b.guests
      union all
      select max(b.created_at),c.id::text,jsonb_build_object('customer',c.name,'mobile',c.mobile,'whatsapp',c.whatsapp,'email',c.email,
        'bookings',count(*),'latest_booking',to_char(max(b.created_at) at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI:SS'))
      from booking_rows b join public.customers c on c.id=b.customer_id where report_kind='customers' group by c.id
    )
    select d.document from documents d order by d.stamp desc nulls last,d.sort_key,d.document::text
    limit least(greatest(page_size,1),500) offset greatest(page_offset,0);
end
$$;

revoke all on all functions in schema app_private from public, anon, authenticated;
revoke all on function public.booking_register(jsonb,integer),public.dashboard_stats(jsonb),public.report_rows(text,jsonb,integer,integer)
  from public, anon, authenticated;
grant execute on function public.booking_register(jsonb,integer),public.dashboard_stats(jsonb),public.report_rows(text,jsonb,integer,integer)
  to authenticated;
