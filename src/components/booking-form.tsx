'use client';

/* eslint-disable @next/next/no-img-element -- category images use the configured artwork bucket */
import { useActionState, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Minus, Plus, Ticket } from 'lucide-react';
import { type EventView, money, dateTime, type Result } from '@/lib/domain';
import { checkoutSchema, paise } from '@/lib/validation';
import { Area, Field, ResultMessage, Select, Submit, Toggle } from './ui';

type Customer = { name: string; mobile: string; whatsapp: string; email: string; requirements: string;
  adults: number | null; children: number | null; terms_accepted: boolean };
const empty: Customer = { name: '', mobile: '', whatsapp: '', email: '', requirements: '', adults: null, children: null, terms_accepted: false };

export function BookingForm({ view, request, action, mode = 'online', images = {} }: {
  view: EventView; request: string; action: (previous: Result, data: FormData) => Promise<Result>;
  mode?: 'online' | 'counter' | 'complimentary'; images?: Record<string, string>;
}) {
  const [step, setStep] = useState(1);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [customer, setCustomer] = useState(empty);
  const [error, setError] = useState('');
  const [result, dispatch] = useActionState(action, {});
  const [method, setMethod] = useState('cash');
  const complimentary = mode === 'complimentary';
  const picked = view.categories.flatMap((category) => quantities[category.id] ? [{ category, quantity: quantities[category.id] }] : []);
  const sum = (getValue: (category: EventView['categories'][number]) => number) => picked.reduce((total, { category, quantity }) => total + getValue(category) * quantity, 0);
  const guests = sum((category) => category.guests_per_ticket);
  const adultMinimum = sum((category) => category.adults_per_ticket);
  const childMinimum = sum((category) => category.children_per_ticket);
  const subtotal = sum((category) => category.price_paise);
  const final = complimentary ? 0 : sum((category) => category.current_paise);
  const guestBreakdown = view.event.require_guest_breakdown && adultMinimum + childMinimum < guests;
  const payload = {
    ...customer, items: picked.map(({ category, quantity }) => ({ category_id: category.id, quantity })),
    expected_paise: final, terms_version: view.terms_version,
  };

  function go(next: number) {
    setError('');
    setStep(next);
    requestAnimationFrame(() => document.getElementById('booking-step')?.focus());
  }

  function details(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? '');
    const proposed = {
      name: value('name'), mobile: value('mobile'), whatsapp: value('whatsapp'), email: value('email'), requirements: value('requirements'),
      adults: guestBreakdown ? Number(value('adults')) : null, children: guestBreakdown ? Number(value('children')) : null,
      terms_accepted: form.get('terms') === 'on',
    };
    const check = checkoutSchema.safeParse({ ...payload, ...proposed });
    if (!check.success) { setError(check.error.issues[0]?.message ?? 'Check the customer details.'); return; }
    if (guestBreakdown && ((proposed.adults ?? 0) < adultMinimum || (proposed.children ?? 0) < childMinimum ||
      (proposed.adults ?? 0) + (proposed.children ?? 0) !== guests)) {
      setError('Enter adult and child counts totalling ' + guests + ' and meeting the pass entitlements.');
      return;
    }
    setCustomer({ ...proposed, mobile: check.data.mobile, whatsapp: check.data.whatsapp ?? '' });
    go(3);
  }

  const back = <button type="button" className="button secondary" onClick={() => go(step - 1)}><ArrowLeft size={16} /> Back</button>;
  return <div className="stack">
    <ol aria-label="Booking progress" className="progress">{['Select tickets', 'Customer details', 'Review'].map((title, i) =>
      <li key={title} aria-current={step === i + 1 ? 'step' : undefined}>{i + 1}. {title}</li>)}</ol>
    <div className="booking-grid">
      <section className="stack">
        <h2 tabIndex={-1} className="feature-title" id="booking-step">{['Select tickets', 'Customer details', 'Review booking'][step - 1]}</h2>
        {error && <p role="alert" className="notice error">{error}</p>}
        {step === 1 && <>
          {!view.categories.length && <p className="notice">There are no ticket categories available for this event.</p>}
          {view.categories.map((category) => {
            const quantity = quantities[category.id] || 0;
            const canAdd = quantity < Math.min(category.available, category.max_per_booking) && guests + category.guests_per_ticket <= view.available_guests;
            return <article className="card pass-item" key={category.id}>
              {images[category.id] && <img src={images[category.id]} className="pass-image" alt="" />}
              <div className="split"><h3 className="feature-title">{category.name}</h3><div className="inline">
                {!complimentary && category.current_paise < category.price_paise && <del className="muted tiny">{money(category.price_paise)}</del>}
                <strong>{complimentary ? 'Complimentary' : money(category.current_paise)}</strong>
              </div></div>
              {category.description && <p className="muted wrap-text">{category.description}</p>}
              <p className="tiny">{category.guests_per_ticket} {category.guests_per_ticket === 1 ? 'guest' : 'guests'} per pass
                {(category.adults_per_ticket > 0 || category.children_per_ticket > 0) &&
                  ' · ' + category.adults_per_ticket + ' adult / ' + category.children_per_ticket + ' child places specified'}</p>
              {!!category.inclusions.length && <ul className="list-disc pl-5 tiny muted">{category.inclusions.map((inclusion, index) => <li key={index}>{inclusion}</li>)}</ul>}
              <div className="split"><span className={'tag ' + (category.available ? 'good' : 'bad')}>{category.available ? category.available + ' available' : 'Sold out'}</span>
                <div className="qty"><button type="button" disabled={!quantity} aria-label={'Remove one ' + category.name}
                  onClick={() => setQuantities({ ...quantities, [category.id]: quantity - 1 })}><Minus size={16} /></button>
                  <output aria-label={category.name + ' quantity'}>{quantity}</output><button type="button" disabled={!canAdd} aria-label={'Add one ' + category.name}
                    onClick={() => setQuantities({ ...quantities, [category.id]: quantity + 1 })}><Plus size={16} /></button></div>
              </div>
            </article>;
          })}
          <button type="button" className="button w-fit" disabled={!picked.length} onClick={() => go(2)}>Continue <ArrowRight size={17} /></button>
        </>}
        {step === 2 && <form className="card stack" onSubmit={details}>
          <div className="grid-2">
            <Field title="Full name" name="name" required minLength={2} maxLength={120} autoComplete="name" defaultValue={customer.name} />
            <Field title="Mobile number" name="mobile" type="tel" required maxLength={30} autoComplete="tel" defaultValue={customer.mobile} />
            <Field title="WhatsApp number (optional)" name="whatsapp" type="tel" maxLength={30} defaultValue={customer.whatsapp} />
            <Field title="Email (optional)" name="email" type="email" maxLength={254} autoComplete="email" defaultValue={customer.email} />
            {guestBreakdown && <>
              <Field title="Adults" name="adults" type="number" required min={adultMinimum} max={guests - childMinimum} defaultValue={customer.adults ?? adultMinimum} />
              <Field title="Children" name="children" type="number" required min={childMinimum} max={guests - adultMinimum} defaultValue={customer.children ?? childMinimum} />
            </>}
          </div>
          {adultMinimum + childMinimum === guests && <p className="muted tiny">{adultMinimum} adults and {childMinimum} children, based on the tickets selected.</p>}
          <Area title="Special requirements (optional)" name="requirements" defaultValue={customer.requirements} maxLength={2000} />
          {mode === 'online' && <>
            <details className="faq"><summary>Read event terms and conditions</summary><p className="wrap-text muted">{view.event.terms}</p></details>
            <label className="check"><input name="terms" type="checkbox" required defaultChecked={customer.terms_accepted} /><span>I accept the event terms and conditions.</span></label>
          </>}
          <div className="inline">{back}<button type="submit" className="button">Review booking <ArrowRight size={17} /></button></div>
        </form>}
        {step === 3 && <form className="card stack" action={(form) => {
          const sent = Object.fromEntries(form.entries());
          try {
            form.set('payload', JSON.stringify({
              ...payload, mode: mode === 'counter' ? method : undefined, utr: sent.utr || undefined,
              received_paise: mode === 'counter' ? paise(String(sent.received ?? '')) : undefined,
              independently_verified: sent.verified === 'on',
            }));
            setError('');
            dispatch(form);
          } catch {
            setError('Enter the exact received amount in rupees.');
          }
        }}>
          <p><strong>{customer.name}</strong><br />{customer.mobile}{customer.email && <><br />{customer.email}</>}</p>
          {customer.whatsapp && <p>WhatsApp {customer.whatsapp}</p>}
          {customer.requirements && <p className="muted wrap-text">{customer.requirements}</p>}
          <p><strong>{view.event.name}</strong><br />{dateTime(view.event.starts_at)}<br />{view.event.venue}</p>
          {guestBreakdown && <p>{customer.adults} adults, {customer.children} children</p>}
          <input type="hidden" name="request" value={request} />
          {mode === 'counter' && <>
            <label className="field"><span>Payment mode</span><select value={method} onChange={(event) => setMethod(event.target.value)} className="control">
              <option value="cash">Cash</option><option value="upi">UPI</option><option value="other">Other</option>
            </select></label>
            <Field title="Received amount in ₹" name="received" inputMode="decimal" required />
            {method === 'upi' && <Field title="UPI reference" name="utr" required minLength={6} maxLength={35} />}
          </>}
          {mode !== 'online' && <Toggle name="verified">{complimentary ? 'I authorise these complimentary passes.' : 'I have independently checked and recorded the received payment.'}</Toggle>}
          <ResultMessage value={result} />
          <div className="inline">{back}<Submit>{mode === 'online' ? 'Reserve and continue to payment' : complimentary ? 'Issue complimentary ticket' : 'Confirm counter booking'}</Submit></div>
        </form>}
      </section>
      <aside className="card booking-total stack" aria-label="Booking summary">
        <h2 className="feature-title inline"><Ticket size={21} /> Booking summary</h2>
        {picked.length ? picked.map(({ category, quantity }) => <div className="split tiny" key={category.id}>
          <span>{quantity} × {category.name}</span><strong>{money(complimentary ? 0 : category.current_paise * quantity)}</strong></div>)
          : <p className="muted tiny">Select passes to see the total.</p>}
        <hr className="rule" /><div className="split tiny"><span>Guests</span><strong>{guests}</strong></div>
        <div className="split tiny"><span>Subtotal</span><span>{money(subtotal)}</span></div>
        {subtotal > final && <div className="split tiny"><span>{complimentary ? 'Complimentary allocation' : 'Discount'}</span><span>−{money(subtotal - final)}</span></div>}
        <div className="split"><strong>Total</strong><strong>{money(final)}</strong></div>
      </aside>
    </div>
  </div>;
}

export const eventOptions = (events: { id: string; name: string }[]): (readonly [string, string])[] => [
  ['', 'Choose an event'], ...events.map((event) => [event.id, event.name] as const),
];

export function EventPicker({ events, current, title = 'Event', required }: {
  events: { id: string; name: string }[]; current?: string; title?: string; required?: boolean;
}) {
  return <form method="get" className="filters"><Select title={title} name="event" value={current} required={required} options={eventOptions(events)} />
    <button className="button secondary" type="submit">Show event</button></form>;
}
