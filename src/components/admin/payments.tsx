/* eslint-disable @next/next/no-img-element -- protected payment screenshots must bypass public image optimisation */
import Link from 'next/link';
import { addPaymentNote, paymentDecision, recordExceptionReceipt } from '@/app/actions/admin';
import { requireStaff } from '@/lib/auth';
import { canOperateBookings, dateTime, first, isAdmin, isUuid, label, money, type Search } from '@/lib/domain';
import { StaffForm } from '@/components/staff-forms';
import { Area, Field, Select, Status, Toggle } from '@/components/ui';
import { Empty, Heading, errorIf, holdExpired, searchUrl } from './common';

type Row = { id: string; utr: string; duplicate_reference: boolean; late: boolean; submitted_at: string; decision: string;
  booking: { id: string; reference: string; name: string; mobile: string; source: string; guests: number; total_paise: number; payment_status: string;
    needs_exception: boolean; allow_correction: boolean; reservation: { expires_at: string } | null;
    event: { name: string; allow_corrections: boolean } | null; items: { name: string; quantity: number }[];
    notes: { note: string; created_at: string }[] } };

export async function PaymentQueue({ search }: { search: Search }) {
  const { db, profile } = await requireStaff('payments_review');
  const decision = first(search.decision) || 'pending';
  const event = first(search.event);
  const page = Math.min(10000, Math.max(1, Number.parseInt(first(search.page), 10) || 1));
  let query = db.from('payment_submissions').select(
    'id,utr,duplicate_reference,late,submitted_at,decision,booking:bookings!inner(id,event_id,reference,name,mobile,source,guests,total_paise,payment_status,needs_exception,allow_correction,reservation:inventory_reservations(expires_at),event:events(name,allow_corrections),items:booking_items(name,quantity),notes:booking_notes(note,created_at))',
    { count: 'exact' },
  ).order('submitted_at', { ascending: false }).order('id').range((page - 1) * 12, page * 12 - 1);
  if (['pending', 'verified', 'rejected', 'correction', 'cancelled'].includes(decision)) query = query.eq('decision', decision);
  if (isUuid(event)) query = query.eq('booking.event_id', event);
  const [submissions, events] = await Promise.all([query, db.from('events').select('id,name').order('starts_at', { ascending: false })]);
  [submissions.error, events.error].forEach(errorIf);
  const rows = (submissions.data ?? []) as unknown as Row[];
  return <>
    <Heading title="Payment verification">Match each UPI reference and amount with the restaurant’s received transaction.</Heading>
    <form className="card filters" method="get"><Select title="Event" name="event" value={event} options={[['', 'All events'], ...(events.data ?? []).map((e) => [e.id,e.name] as const)]} />
      <Select title="Review status" name="decision" value={decision} options={[['all','All submissions'],['pending','Under verification'],['verified','Verified'],['rejected','Rejected'],['correction','Correction requested'],['cancelled','Cancelled']]} />
      <button className="button secondary">Apply filters</button></form>
    {!rows.length && <Empty>No payment submissions match these filters.</Empty>}
    {rows.map((row) => {
      const b = row.booking;
      const exception = row.late || b.needs_exception || holdExpired(b.reservation?.expires_at);
      const image = '/api/staff/screenshots/' + row.id;
      return <article className="card stack" key={row.id}>
        <div className="split"><div><h2 className="feature-title">{canOperateBookings(profile.role) ? <Link href={'/admin/bookings/' + b.id}>{b.reference}</Link> : b.reference}</h2>
          <p className="tiny muted">{b.event?.name} · {dateTime(row.submitted_at)} · {label(b.source)}</p></div>
          <div className="inline"><Status value={row.decision === 'pending' ? b.payment_status : row.decision} />
            {row.duplicate_reference && <span className="tag bad">Reference also submitted elsewhere</span>}
            {row.decision === 'pending' && exception && <span className="tag warn">Expired hold · exception</span>}</div>
        </div>
        <div className="grid-3">
          <div><strong>{b.name}</strong><p>{b.mobile}</p></div>
          <div><strong>{b.guests} guests</strong><p>{b.items.map((line) => line.quantity + ' × ' + line.name).join(', ')}</p></div>
          <div><strong>{money(b.total_paise)}</strong><p className="wrap-text">UTR {row.utr}</p></div>
        </div>
        <details className="form-group"><summary className="font-bold">Payment screenshot and review</summary>
          <div className="grid-2 mt-4">
            <div className="stack"><a className="text-link w-fit" href={image} target="_blank" rel="noreferrer">Open screenshot ↗</a>
              <a href={image} target="_blank" rel="noreferrer"><img src={image} width={240} height={260} className="max-h-64 w-auto object-contain rounded-lg border border-[#dfe6db]" loading="lazy" alt={'Payment screenshot for ' + b.reference} /></a>
            </div>
            {row.decision === 'pending' && <StaffForm className="stack" action={paymentDecision.bind(null, row.id)} submit="Save payment decision">
              <Select title="Decision" name="decision" options={[['verified','Approve payment'],['rejected','Reject payment'],...(b.event?.allow_corrections ? [['correction','Request correction'] as const] : [])]} />
              <Field title="Actual received amount in ₹ (approval)" name="amount" inputMode="decimal" />
              <Field title="Received at (IST, optional)" name="received_time" type="datetime-local" hint="Uses the verification time when left empty." />
              <Toggle name="verified">I independently verified the received transaction in the restaurant’s account.</Toggle>
              <Toggle name="exception">I reviewed the expired hold and authorise a fresh capacity check for this exception.</Toggle>
              <Area title="Reason for rejection or correction, or internal approval note" name="note" maxLength={2000} />
            </StaffForm>}
          </div>
        </details>
        {row.decision === 'pending' && isAdmin(profile.role) && <details className="form-group">
          <summary className="font-bold">Record an exception payment for manual refund</summary>
          <StaffForm className="stack mt-4" action={recordExceptionReceipt.bind(null, row.id)} submit="Record receipt and cancel booking">
            <p className="notice">Use this when a verified receipt cannot be allocated because the hold expired, the event closed or the amount differs. This closes the booking and records the collection for refund reconciliation.</p>
            <Field title="Actual received amount in ₹" name="amount" inputMode="decimal" required />
            <Field title="Received at (IST, optional)" name="received_time" type="datetime-local" />
            <Area title="Internal exception reason" name="reason" maxLength={2000} required />
            <Toggle name="verified">I independently verified this transaction in the restaurant’s account.</Toggle>
          </StaffForm>
        </details>}
        <details className="form-group"><summary className="font-bold">Internal notes ({b.notes.length})</summary>
          <div className="mt-4 stack">{b.notes.map((n, i) => <p className="wrap-text tiny" key={i}>{n.note}<br /><span className="muted">{dateTime(n.created_at)}</span></p>)}
            <StaffForm className="stack" submit="Add internal note" action={addPaymentNote.bind(null, b.id)}>
              <Area title="Internal note" name="note" maxLength={2000} required />
            </StaffForm>
          </div>
        </details>
      </article>;
    })}
    <div className="inline">
      {page > 1 && <Link className="button secondary" href={searchUrl('/admin/payments', search, { page: String(page - 1) })}>Previous</Link>}
      {page * 12 < (submissions.count ?? 0) && <Link className="button secondary" href={searchUrl('/admin/payments', search, { page: String(page + 1) })}>Next</Link>}
    </div>
  </>;
}
