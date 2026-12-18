'use client';

import Link from 'next/link';
import { Banknote, Clock3, LoaderCircle, Minus, Plus, Send, Ticket } from 'lucide-react';
import { startTransition, useActionState, useState } from 'react';
import { confirmStaffHold, createStaffBooking } from '@/app/actions/booking';
import { localDateTime, money, type EventView } from '@/lib/domain';
import { normaliseMobile } from '@/lib/validation';
import { Area, Field, ResultMessage, Toggle } from '@/components/ui';

function CollectionFields({ total }: { total: number }) {
  const [method, setMethod] = useState('cash');
  const [verifiedTotal, setVerifiedTotal] = useState<number | null>(null);
  return <>
    <div className="grid-2">
      <label className="field"><span>Payment method</span><select className="control" name="mode"
        value={method} onChange={(event) => {
          setMethod(event.target.value);
          setVerifiedTotal(null);
        }}>
        <option value="cash">Cash</option><option value="upi">UPI</option><option value="other">Other</option>
      </select></label>
      {method === 'upi' && <Field title="UPI transaction reference" name="utr" minLength={6} maxLength={35} required autoCapitalize="characters" />}
    </div>
    <input type="hidden" name="received" value={(total / 100).toFixed(2)} />
    <label className="check"><input name="verified" type="checkbox" required checked={verifiedTotal === total}
      onChange={(event) => setVerifiedTotal(event.target.checked ? total : null)} />
      <span>I checked that the restaurant received {money(total)}.</span>
    </label>
  </>;
}

export function StaffBookingForm({ view, request, administrator }: {
  view: EventView; request: string; administrator: boolean;
}) {
  const [state, dispatch, pending] = useActionState(createStaffBooking.bind(null, view.event.id, request), {});
  const canHold = view.staff_reservations?.ready ?? false;
  const [intent, setIntent] = useState<'hold' | 'collected'>(canHold ? 'hold' : 'collected');
  const [mobile, setMobile] = useState('');
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const lines = view.categories.flatMap((category) => quantities[category.id] ? [{ category, quantity: quantities[category.id] }] : []);
  const sum = (getValue: (category: EventView['categories'][number]) => number) =>
    lines.reduce((total, { category, quantity }) => total + getValue(category) * quantity, 0);
  const guests = sum((category) => category.guests_per_ticket);
  const adultMinimum = sum((category) => category.adults_per_ticket);
  const childMinimum = sum((category) => category.children_per_ticket);
  const total = sum((category) => category.current_paise);
  const guestBreakdown = view.event.require_guest_breakdown && adultMinimum + childMinimum < guests;
  const end = view.event.ends_at ?? view.read_at;
  const holdMinutes = view.staff_reservations?.hold_minutes ?? 20;
  const phone = normaliseMobile(mobile);
  const search = new URLSearchParams({ q: phone, event: view.event.id });
  const hold = canHold && intent === 'hold';

  return <form className="staff-sale-grid" action={dispatch} onSubmit={(event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (hold && !data.get('hold_until')) {
      const deadline = new Date(Math.min(Date.parse(end), Date.now() + holdMinutes * 60000));
      data.set('hold_until', localDateTime(deadline.toISOString()));
    }
    startTransition(() => dispatch(data));
  }}>
    <div className="stack">
      <section className="card stack" aria-labelledby="guest-details">
        <h2 className="feature-title" id="guest-details">Guest details</h2>
        <div className="grid-2">
          <Field title="Guest name" name="name" required minLength={2} maxLength={120} autoComplete="name" />
          <Field title="Mobile number" name="mobile" required type="tel" maxLength={30} autoComplete="tel" hint="Used for WhatsApp"
            value={mobile} onChange={(event) => setMobile(event.target.value)} />
        </div>
        {administrator && /^[6-9]\d{9}$/.test(phone) && <Link className="text-link tiny w-fit" href={'/admin/bookings?' + search} target="_blank" rel="noreferrer">
          Check existing bookings for this mobile ↗
        </Link>}
        <details className="staff-optional"><summary>Add a note</summary>
          <div className="mt-3"><Area title="Guest requirements" name="requirements" maxLength={2000} /></div>
        </details>
      </section>
      <section className="card stack" aria-labelledby="staff-pass-heading">
        <div className="split"><h2 className="feature-title" id="staff-pass-heading">Choose tickets</h2>
          <span className="tag good">{view.available_guests} guest places available</span></div>
        {!view.categories.length && <p className="muted">There are no active passes for this event.</p>}
        {view.categories.map((category) => {
          const quantity = quantities[category.id] ?? 0;
          const canAdd = quantity < Math.min(category.available, category.max_per_booking)
            && guests + category.guests_per_ticket <= view.available_guests;
          return <div className="staff-pass-option" key={category.id}>
            <div>
              <h3 className="font-bold">{category.name}</h3>
              <p className="tiny muted">{category.guests_per_ticket} {category.guests_per_ticket === 1 ? 'guest' : 'guests'} per pass
                {' · '}{money(category.current_paise)}{category.available === 0 ? ' · Sold out' : ''}</p>
            </div>
            <div className="qty">
              <button type="button" aria-label={'Remove one ' + category.name} disabled={!quantity}
                onClick={() => setQuantities({ ...quantities, [category.id]: quantity - 1 })}><Minus size={16} /></button>
              <output aria-label={category.name + ' quantity'}>{quantity}</output>
              <button type="button" aria-label={'Add one ' + category.name} disabled={!canAdd}
                onClick={() => setQuantities({ ...quantities, [category.id]: quantity + 1 })}><Plus size={16} /></button>
            </div>
          </div>;
        })}
        {guestBreakdown && <div className="grid-2">
          <Field title="Adults" name="adults" type="number" min={adultMinimum} max={guests - childMinimum} required />
          <Field title="Children" name="children" type="number" min={childMinimum} max={guests - adultMinimum} required />
        </div>}
      </section>
    </div>
    <section className="card stack staff-sale-summary" aria-labelledby="staff-sale-heading">
      <h2 className="feature-title inline" id="staff-sale-heading"><Ticket size={21} /> Booking total</h2>
      <div className="staff-sale-total split" aria-live="polite"><span>{guests} {guests === 1 ? 'guest' : 'guests'}</span><strong>{money(total)}</strong></div>
      <fieldset className="stack" aria-describedby={canHold ? undefined : 'payment-link-setup'}>
        <legend className="font-bold mb-2">Payment</legend>
        <label className="staff-sale-choice">
          <input type="radio" name="intent" value="hold" checked={hold} onChange={() => setIntent('hold')} disabled={!canHold} />
          <Clock3 size={18} /><span>Send payment link</span>
        </label>
        <label className="staff-sale-choice">
          <input type="radio" name="intent" value="collected" checked={!hold} onChange={() => setIntent('collected')} />
          <Banknote size={18} /><span>Payment received</span>
        </label>
      </fieldset>
      {!canHold && <p className="notice tiny" id="payment-link-setup">{administrator
        ? <><Link href="/admin/payment-settings" className="text-link">Add a UPI ID or QR</Link> to send payment links.</>
        : 'Ask an administrator to finish UPI setup for payment links.'}</p>}
      {hold ? <details className="staff-optional"><summary>Change the {holdMinutes}-minute hold</summary>
        <div className="mt-3"><Field title="Hold until (IST)" name="hold_until" type="datetime-local" max={localDateTime(end)} /></div>
      </details> : <CollectionFields total={total} />}
      <input type="hidden" name="items" value={JSON.stringify(lines.map(({ category, quantity }) => ({ category_id: category.id, quantity })))} />
      <input type="hidden" name="expected_paise" value={total} />
      <ResultMessage value={state} />
      <button className="button" type="submit" disabled={pending || !guests}>
        {pending ? <LoaderCircle size={17} className="animate-spin" /> : hold ? <Send size={17} /> : <Ticket size={17} />}
        {pending ? 'Saving booking…' : hold ? 'Create payment link' : 'Issue ticket'}
      </button>
    </section>
  </form>;
}

export function RecordHoldCollection({ id, expired, total }: { id: string; expired: boolean; total: number }) {
  const [state, dispatch, pending] = useActionState(confirmStaffHold.bind(null, id), {});
  return <form className="stack mt-3" action={dispatch} onSubmit={(event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => dispatch(data));
  }}>
    <CollectionFields total={total} />
    {expired && <Toggle name="exception">I reviewed this expired hold and want to check capacity again.</Toggle>}
    <ResultMessage value={state} />
    <button className="button w-fit" type="submit" disabled={pending}>
      {pending && <LoaderCircle size={17} className="animate-spin" />}
      {pending ? 'Recording…' : 'Confirm & issue ticket'}
    </button>
  </form>;
}
