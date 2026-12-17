create function public.record_exception_receipt(submission_key uuid, actual_paise bigint, independently_verified boolean,
  reason_text text, received_time timestamptz default null) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := app_private.require_permission('finance_manage');
  b public.bookings; s public.payment_submissions; r public.inventory_reservations; e public.events; stamp timestamptz;
begin
  if not coalesce(independently_verified,false) then raise exception 'VERIFY_FIRST'; end if;
  if length(trim(coalesce(reason_text,''))) not between 3 and 2000 then raise exception 'REASON_REQUIRED'; end if;
  select b1.* into b from public.bookings b1 join public.payment_submissions s1 on s1.booking_id=b1.id where s1.id=submission_key;
  if not found then raise exception 'BOOKING_MISSING'; end if;
  select * into e from public.events where id=b.event_id for update;
  select * into b from public.bookings where id=b.id for update;
  select * into s from public.payment_submissions where id=submission_key;
  if s.decision <> 'pending' or b.status <> 'under_verification' then raise exception 'ALREADY_REVIEWED'; end if;
  stamp := clock_timestamp();
  if received_time > stamp then raise exception 'INVALID_DATE'; end if;
  if actual_paise is null or actual_paise not between 1 and 300000000000 then raise exception 'AMOUNT_MISMATCH'; end if;
  select * into r from public.inventory_reservations where booking_id=b.id;
  if not (b.needs_exception or r.expires_at<=stamp or r.released_at is not null or e.status in ('cancelled','completed')
    or e.ends_at<=stamp or actual_paise<>b.total_paise) then raise exception 'EXCEPTION_REVIEW'; end if;
  perform pg_advisory_xact_lock(hashtextextended(s.utr,0));
  if exists (select 1 from public.payments where utr=s.utr) then raise exception 'DUPLICATE_UTR'; end if;
  insert into public.payments(booking_id,submission_id,mode,utr,amount_paise,verified_by,verified_at,received_at)
    values(b.id,s.id,'upi',s.utr,actual_paise,actor,stamp,coalesce(received_time,stamp));
  update public.payment_submissions set decision='verified',decided_by=actor,decided_at=stamp where id=s.id;
  update public.payment_submissions set duplicate_reference=true where utr=s.utr and id<>s.id;
  update public.inventory_reservations set released_at=coalesce(released_at,stamp) where booking_id=b.id;
  update public.bookings set status='cancelled',payment_status='verified',needs_exception=true,inventory_released=true,
    cancelled_at=stamp,allow_correction=false,public_message='The restaurant has recorded your payment. Contact booking assistance for refund status.'
    where id=b.id;
  perform app_private.audit(actor,b.event_id,'payment.exception_receipt_recorded',b.id,
    jsonb_build_object('submission',s.id,'received_paise',actual_paise,'reason',trim(reason_text)));
  return b.id;
end
$$;

revoke all on function public.record_exception_receipt(uuid,bigint,boolean,text,timestamptz) from public, anon, authenticated;
grant execute on function public.record_exception_receipt(uuid,bigint,boolean,text,timestamptz) to authenticated;
