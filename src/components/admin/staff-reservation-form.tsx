'use client';

import Link from 'next/link';
import { Banknote, Clock3, LoaderCircle, Minus, Plus, Send, Ticket } from 'lucide-react';
import { startTransition, useActionState, useState } from 'react';
import { confirmStaffHold, createStaffBooking } from '@/app/actions/booking';
import { localDateTime, money, type EventView } from '@/lib/domain';
import { normaliseMobile } from '@/lib/validation';
import { Area, Field, ResultMessage, Toggle } from '@/components/ui';

function CollectionFields() {
  const [method, setMethod] = useState('cash');
  return <>
    <div className="grid-2">
      <label className="field"><span>Payment method</span><select className="control" name="mode"
        value={method} onChange={(event) => setMethod(event.target.value)}>
        <option value="cash">Cash</option><option value="upi">UPI</option><option value="other">Other</option>
      </select></label>
      <Field title="Amount received (₹)" name="received" inputMode="decimal" maxLength={14} required />
      {method === 'upi' && <Field title="UPI transaction reference" name="utr" minLength={6} maxLength={35} required autoCapitalize="characters" />}
    </div>
    <label className="check"><input name="verified" type="checkbox" required />
      <span>I have checked that the restaurant received this payment.</span>
    </label>
  </>;
}

export function StaffBookingForm({ view, request }: { view: EventView; request: string }) {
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
  const regularTotal = sum((category) => category.price_paise);
  const guestBreakdown = view.event.require_guest_breakdown && adultMinimum + childMinimum < guests;
  const end = view.event.ends_at ?? view.read_at;
  const deadline = localDateTime(new Date(Math.min(
    Date.parse(end), Date.parse(view.read_at) + (view.staff_reservations?.hold_minutes ?? 20) * 60000,
  )).toISOString());
  const phone = normaliseMobile(mobile);
  const search = new URLSearchParams({ q: phone, event: view.event.id });
  const hold = intent === 'hold';

  return <form className="staff-sale-grid" action={dispatch} onSubmit={(event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => dispatch(data));
  }}>
    <div className="stack">
      <section className="card stack" aria-labelledby="guest-details">
        <h2 className="feature-title" id="guest-details">Guest details</h2>
        <div className="grid-2">
          <Field title="Name for the booking" name="name" required minLength={2} maxLength={120} autoComplete="name" />
          <Field title="Mobile number" name="mobile" required type="tel" maxLength={30} autoComplete="tel"
            value={mobile} onChange={(event) => setMobile(event.target.value)} />
        </div>
        {/^[6-9]\d{9}$/.test(phone) && <Link className="text-link tiny w-fit" href={'/admin/bookings?' + search} target="_blank" rel="noreferrer">
          Check existing bookings for this mobile ↗
        </Link>}
        <details className="staff-optional"><summary>Different WhatsApp number or a note</summary><div className="grid-2 mt-3">
          <Field title="WhatsApp number" name="whatsapp" type="tel" maxLength={30} />
          <Area title="Booking notes" name="requirements" maxLength={2000} />
        </div></details>
      </section>
      <section className="card stack" aria-labelledby="staff-pass-heading">
        <div className="split"><h2 className="feature-title" id="staff-pass-heading">Choose passes</h2>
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
      {regularTotal > total && <p className="muted tiny">Includes {money(regularTotal - total)} in pass discounts.</p>}
      <fieldset className="stack">
        <legend className="font-bold mb-2">Payment</legend>
        <label className="staff-sale-choice">
          <input type="radio" name="intent" value="hold" checked={hold} onChange={() => setIntent('hold')} disabled={!canHold} />
          <Clock3 size={18} /><span>Hold for payment</span>
        </label>
        <label className="staff-sale-choice">
          <input type="radio" name="intent" value="collected" checked={!hold} onChange={() => setIntent('collected')} />
          <Banknote size={18} /><span>Payment received</span>
        </label>
      </fieldset>
      {!canHold && <p className="notice tiny">Ask an administrator to set the official UPI QR and account details to enable private payment links.</p>}
      {hold ? <Field title="Hold until (IST)" name="hold_until" type="datetime-local" defaultValue={deadline}
        max={localDateTime(end)} required hint="Places return to availability when the hold expires." />
        : <CollectionFields />}
      <input type="hidden" name="items" value={JSON.stringify(lines.map(({ category, quantity }) => ({ category_id: category.id, quantity })))} />
      <input type="hidden" name="expected_paise" value={total} />
      <ResultMessage value={state} />
      <button className="button" type="submit" disabled={pending || !guests || (hold && !canHold)}>
        {pending ? <LoaderCircle size={17} className="animate-spin" /> : hold ? <Send size={17} /> : <Ticket size={17} />}
        {pending ? 'Saving booking…' : hold ? 'Hold & share' : 'Confirm & issue ticket'}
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
    <p className="tiny muted">Amount due {money(total)}</p>
    <CollectionFields />
    {expired && <Toggle name="exception">I reviewed this expired hold and want to check capacity again.</Toggle>}
    <ResultMessage value={state} />
    <button className="button w-fit" type="submit" disabled={pending}>
      {pending && <LoaderCircle size={17} className="animate-spin" />}
      {pending ? 'Recording…' : 'Confirm & issue ticket'}
    </button>
  </form>;
}
