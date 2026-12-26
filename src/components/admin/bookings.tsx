import Link from 'next/link';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { ArrowUpRight, Link2, Plus, Ticket, UsersRound } from 'lucide-react';
import { createCounter, updateBookingContact } from '@/app/actions/booking';
import { cancelBooking, recordRefund, setGuestListVisibility } from '@/app/actions/admin';
import { getStaff, requireStaff } from '@/lib/auth';
import { artwork } from '@/lib/supabase';
import { dateTime, first, guestLink, guestListStatus, isUuid, label, money, reservationLink, ticketDownloadPath, type EventSummary, type EventView, type Line, type Search } from '@/lib/domain';
import { queryFilters } from '@/lib/validation';
import { BookingForm, EventPicker } from '@/components/booking-form';
import { StaffForm } from '@/components/staff-forms';
import { Area, Field, Select, Status } from '@/components/ui';
import { Empty, Filters, Heading, Saved, errorIf, holdExpired, searchUrl } from './common';
import { RecordHoldCollection, StaffBookingForm } from './staff-reservation-form';
import { ShareWithGuest } from './share-with-guest';

type RegisterRow = { id: string; reference: string; name: string; event_name: string; mobile: string;
  source: string; status: string; payment_status: string; guests: number; created_at: string; total_paise: number;
  serial: string | null; admitted_guests: number | null; categories: string | null; expires_at: string | null };
const guestListViews = ['', 'payment_pending', 'under_verification', 'confirmed', 'expired'];

export async function BookingRegister({ search }: { search: Search }) {
  const { db, profile } = await requireStaff('bookings_read');
  const canManage = profile.role === 'super_admin';
  const removed = canManage && first(search.removed) === '1';
  const filters = { ...queryFilters(search), removed };
  const page = Math.min(10000, Math.max(1, Number.parseInt(first(search.page), 10) || 1));
  const [events, categories, register] = await Promise.all([
    db.from('events').select('id,name').order('starts_at', { ascending: false }),
    db.from('ticket_categories').select('id,name').order('name'),
    db.rpc('booking_register', { filters, page_offset: (page - 1) * 25 }),
  ]);
  [events.error, categories.error, register.error].forEach(errorIf);
  const data = register.data as { total: number; rows: RegisterRow[] };
  const staffBookingIds = data.rows.filter((row) => row.source !== 'online').map((row) => row.id);
  const attribution = canManage && staffBookingIds.length ? await db.from('bookings')
    .select('id,creator:staff_profiles!bookings_created_by_fkey(display_name)').in('id', staffBookingIds) : null;
  errorIf(attribution?.error);
  const creators = (attribution?.data ?? []) as unknown as { id: string; creator: { display_name: string } | null }[];
  const bookedBy = new Map(creators.map(({ id, creator }) => [id, creator?.display_name]));
  const newBooking = '/admin/bookings/new' + (filters.event ? '?event=' + filters.event : '');
  return <>
    <Heading title={removed ? 'Removed guests' : 'Guest list'} action={profile.role !== 'event_manager' &&
      <Link className="button" href={newBooking}><Plus size={17} /> New booking</Link>}>
      {removed ? 'Open a booking to restore it to the guest list.' : 'Find a guest, check their booking and follow up on payment.'}
    </Heading>
    <Saved search={search} />
    <Filters search={removed ? search : { ...search, removed: undefined }} events={events.data ?? []} categories={categories.data ?? []} booking />
    <nav className="guest-list-views" aria-label="Guest list status">
      {guestListViews.map((status) => <Link key={status} aria-current={!removed && (filters.status ?? '') === status ? 'page' : undefined}
        href={searchUrl('/admin/bookings', search, { status, payment: '', page: '', removed: '', saved: '' })}>
        {status ? guestListStatus(status) : 'All guests'}
      </Link>)}
      {canManage && <Link aria-current={removed ? 'page' : undefined}
        href={searchUrl('/admin/bookings', search, { removed: '1', status: '', payment: '', page: '', saved: '' })}>Removed guests</Link>}
    </nav>
    {!data.rows.length ? <Empty>No bookings match this view.</Empty> : <ul className="guest-list">
      {data.rows.map((row) => <li key={row.id}><Link className="guest-list-row" href={'/admin/bookings/' + row.id}>
        <div className="guest-list-name">
          <strong>{row.name}</strong>
          <span className="tiny muted">{row.mobile} · {row.reference}</span>
          <span className="tiny muted">{row.event_name} · {row.source === 'counter' ? 'Staff booking' : label(row.source)}</span>
          {bookedBy.get(row.id) && <span className="tiny muted">Booked by {bookedBy.get(row.id)}</span>}
        </div>
        <div className="guest-list-party">
          <strong className="inline"><UsersRound size={16} /> {row.guests} {row.guests === 1 ? 'guest' : 'guests'} · {money(row.total_paise)}</strong>
          {row.categories && <span className="tiny muted">{row.categories}</span>}
        </div>
        <div className="guest-list-state">
          <Status value={row.status} text={guestListStatus(row.status)} />
          {row.status === 'payment_pending' && row.expires_at && <span className="tiny muted">Until {dateTime(row.expires_at)}</span>}
          {row.payment_status === 'refunded' && <span className="tiny muted">Refunded</span>}
        </div>
        <ArrowUpRight className="guest-list-open" size={19} aria-hidden />
      </Link></li>)}
    </ul>}
    <div className="split tiny"><p>{data.total} {data.total === 1 ? 'booking' : 'bookings'}</p><div className="inline">
      {page > 1 && <Link className="button secondary" href={searchUrl('/admin/bookings', search, { page: String(page - 1) })}>Previous</Link>}
      {page * 25 < data.total && <Link className="button secondary" href={searchUrl('/admin/bookings', search, { page: String(page + 1) })}>Next</Link>}
    </div></div>
  </>;
}

export async function NewDeskBooking({ search, complimentary = false }: { search: Search; complimentary?: boolean }) {
  const { db, profile, managementSchema } = await requireStaff(complimentary ? 'finance_manage' : 'desk_book');
  const agent = profile.role === 'booking_staff';
  const requestedEvent = first(search.event);
  const eventId = isUuid(requestedEvent) ? requestedEvent : null;
  let events: Pick<EventSummary, 'id' | 'name'>[];
  let view: EventView | null = null;
  if (managementSchema && (eventId || complimentary)) {
    const result = await db.rpc('staff_booking_page', { event_key: eventId, complimentary });
    errorIf(result.error);
    const page = result.data as {
      events: Pick<EventSummary, 'id' | 'name'>[]; selected_id: string | null; view: EventView | null;
    };
    events = page.events;
    // The booking page RPC falls back to another event when the requested one is unavailable.
    if (complimentary || page.selected_id === eventId) view = page.view;
  } else {
    const options = await db.from('events').select('id,name').in('status', ['published', 'booking_open', 'booking_closed'])
      .is('archived_at', null).gt('ends_at', new Date().toISOString()).order('starts_at').order('id');
    errorIf(options.error);
    events = options.data ?? [];
    const selected = events.find(({ id }) => id === eventId) ?? (complimentary ? events[0] : undefined);
    if (selected) {
      const result = await db.rpc('staff_event', { event_key: selected.id });
      errorIf(result.error);
      view = result.data;
    }
  }
  return <>
    <Heading title={complimentary ? 'Complimentary passes' : 'New booking'}
      action={!complimentary && <div className="inline tiny">
        <Link href="/admin/guide" className="text-link">Booking guide</Link>
        {!agent && <Link href="/admin/bookings" className="text-link">Guest list</Link>}
      </div>}>
      {complimentary ? 'Issue an authorised complimentary ticket using the event’s shared capacity.' : view?.event.name}
    </Heading>
    {!complimentary && requestedEvent && !view && events.length > 0 &&
      <p className="notice error" role="alert">That event is unavailable for new bookings. Choose an event below.</p>}
    {complimentary ? events.length > 1 && <EventPicker events={events} current={view?.event.id} /> : events.length > 0 &&
      <div className="card"><EventPicker key={view?.event.id ?? 'choose-event'} events={events} current={view?.event.id} required /></div>}
    {view ? complimentary ? <BookingForm key={view.event.id} view={view} mode="complimentary" request={randomUUID()}
      action={createCounter.bind(null, view.event.id, true)} images={Object.fromEntries(view.categories.map((c) => [c.id, artwork(c.image_path) ?? '']))} />
      : <StaffBookingForm key={view.event.id} view={view} request={randomUUID()} administrator={profile.role === 'super_admin'} />
      : (!events.length || complimentary) && <Empty>{agent ? 'No events are available for bookings. Check with your administrator.'
        : 'Publish an event and add its passes to take bookings.'}</Empty>}
    {complimentary && <Link className="text-link tiny w-fit" href="/admin/bookings?source=complimentary">View complimentary booking history →</Link>}
  </>;
}

export async function BookingDetail({ id }: { id: string }) {
  const agent = (await getStaff())?.role === 'booking_staff';
  const { db, profile } = await requireStaff(agent ? 'desk_book' : 'bookings_read');
  if (!isUuid(id)) notFound();
  const [booking, items, reservation, ticket, link, payments, refunds, notes] = await Promise.all([
    db.from('bookings').select('*,event:events(name,starts_at,venue,status)').eq('id', id).maybeSingle(),
    db.from('booking_items').select('*').eq('booking_id', id).order('name'),
    db.from('inventory_reservations').select('*').eq('booking_id', id).maybeSingle(),
    db.from('tickets').select('*').eq('booking_id', id).maybeSingle(),
    db.rpc('staff_ticket_link', { booking_key: id }),
    db.from('payments').select('*').eq('booking_id', id).maybeSingle(),
    db.from('refunds').select('*').eq('booking_id', id).order('refunded_at', { ascending: false }),
    db.from('booking_notes').select('note,created_at').eq('booking_id', id).order('created_at', { ascending: false }),
  ]);
  [booking.error, items.error, reservation.error, ticket.error, link.error, payments.error, refunds.error, notes.error].forEach(errorIf);
  if (!booking.data) notFound();
  const b = booking.data;
  if (agent && (b.source !== 'counter' || b.created_by !== profile.user_id)) notFound();
  const lines = (items.data ?? []) as Line[];
  const t = ticket.data;
  const expired = holdExpired(reservation.data?.expires_at);
  const bookingState = b.status === 'payment_pending' && expired ? 'expired' : b.status as string;
  const canManage = profile.role === 'super_admin';
  const removed = Boolean(b.guest_list_removed_at);
  const canBook = canManage || agent;
  const reservationSecret = canBook && b.source === 'counter' && reservation.data && b.status !== 'confirmed' && b.status !== 'cancelled'
    ? await db.rpc('staff_reservation_link', { booking_key: id }) : null;
  errorIf(reservationSecret?.error);
  const holdPath = reservationSecret?.data ? reservationLink(b.reference, reservationSecret.data) : null;
  const shareHold = b.event && !['draft', 'cancelled', 'completed'].includes(b.event.status) ? holdPath : null;
  const canRecord = canManage && shareHold && ['payment_pending', 'expired'].includes(b.status);
  const ticketLinks = link.data && b.status === 'confirmed' && b.event && b.event.status !== 'cancelled' && !t?.voided_at
    ? { path: '/ticket/' + link.data, pdf: { path: ticketDownloadPath(link.data), serial: t?.serial ?? b.reference } }
    : null;
  const guestCount = b.guests + (b.guests === 1 ? ' guest' : ' guests');
  const awaitingPayment = bookingState === 'payment_pending';
  const holdMessage = awaitingPayment
    ? 'Hi ' + b.name + ', Brindavan Resto has reserved ' + guestCount + ' for ' + b.event?.name
      + ' under booking ' + b.reference + '. Use this private link to pay ' + money(b.total_paise) + ' by '
      + dateTime(reservation.data?.expires_at) + ' and submit your payment details.'
    : 'Hi ' + b.name + ', here is the private link for booking ' + b.reference + ' at Brindavan Resto.';
  const attendance = t?.admitted_guests ? (t.admitted_guests === t.permitted_guests ? 'fully_checked_in' : 'partially_checked_in') : 'not_checked_in';
  const canRefund = b.status === 'cancelled' && payments.data?.mode !== 'complimentary' && Boolean(payments.data) && b.payment_status !== 'refunded';
  return <>
    <Link href={agent ? '/admin/bookings/new' : '/admin/bookings'} className="text-link tiny">← {agent ? 'New booking' : 'Guest list'}</Link>
    <Heading title={b.name} action={<div className="inline">
      <Status value={bookingState} text={guestListStatus(bookingState)} />
      {canManage && <a className="text-link tiny" href="#guest-list-action">{removed ? 'Restore to list' : 'Remove guest'}</a>}
    </div>}>
      {b.reference} · {b.event?.name}
    </Heading>
    {canManage && removed && <p className="notice">This booking is in <Link className="text-link" href="/admin/bookings?removed=1">Removed guests</Link>.</p>}
    {shareHold && <section className="card stack staff-next-action">
      <div className="split">
        <div><h2 className="feature-title inline"><Link2 size={21} /> {awaitingPayment ? 'Payment link ready' : 'Private booking link'}</h2>
          <p className="tiny muted mt-1">{awaitingPayment ? 'Hold ends ' + dateTime(reservation.data?.expires_at)
            : bookingState === 'expired' ? 'The hold has expired. The guest can use this link to submit proof of an earlier payment.' : 'The guest can use this link to check their status.'}</p>
        </div>
        <strong>{guestCount} · {money(b.total_paise)}</strong>
      </div>
      <ShareWithGuest type={awaitingPayment ? 'payment' : 'reservation'} path={shareHold} bookingMobile={b.mobile} message={holdMessage} />
      {canRecord && <details className="staff-optional"><summary>Record a received payment</summary>
        <RecordHoldCollection id={id} expired={expired} total={b.total_paise} />
      </details>}
    </section>}
    {ticketLinks && <section className="card stack staff-next-action">
      <div className="split"><div><h2 className="feature-title inline"><Ticket size={21} /> Ticket ready</h2>
        <p className="tiny muted mt-1">{guestCount} · {t?.serial}</p></div>
        <a className="button secondary" href={guestLink(ticketLinks.path)}>View & print ticket <ArrowUpRight size={17} /></a></div>
      {canBook && <ShareWithGuest type="ticket" path={ticketLinks.path} pdf={ticketLinks.pdf} bookingMobile={b.mobile}
        message={'Hi ' + b.name + ', booking ' + b.reference + ' for ' + guestCount + ' at ' + b.event?.name
          + ' is confirmed. Open this ticket to find your entry QR.'} />}
    </section>}
    <div className="grid-2">
      <article className="card stack"><h2 className="feature-title">Customer</h2><p><strong>{b.name}</strong><br />{b.mobile}{b.email && <><br />{b.email}</>}</p>
        {b.whatsapp && <p>Alternate WhatsApp {b.whatsapp}</p>}{b.requirements && <p className="wrap-text muted">{b.requirements}</p>}
        <p>{b.guests} guests{b.adults !== null && ' · ' + b.adults + ' adults, ' + b.children + ' children'}</p>
        <div className="inline"><Status value={b.payment_status} />{t && <Status value={attendance} />}</div>
      </article>
      <article className="card stack"><h2 className="feature-title">Passes and totals</h2>
        {lines.map((line) => <div key={line.category_id} className="stack gap-1">
          <div className="split"><strong>{line.quantity} × {line.name}</strong><span>{money(line.quantity * line.unit_paise)}</span></div>
          {!!line.inclusions.length && <p className="tiny muted">{line.inclusions.join(' · ')}</p>}
        </div>)}
        <hr className="rule" /><div className="split"><strong>Total</strong><strong>{money(b.total_paise)}</strong></div>
        <p className="tiny muted">{b.source === 'counter' ? 'Staff booking' : label(b.source)} · Created {dateTime(b.created_at)}</p>
        {t && <p className="tiny">Ticket {t.serial} · {t.admitted_guests} of {t.permitted_guests} admitted</p>}
      </article>
    </div>
    {canManage && <details className="card"><summary className="font-bold">Edit guest details</summary>
      <StaffForm className="stack mt-4" action={updateBookingContact.bind(null, id)} submit="Save guest details" preserve>
        <div className="grid-2">
          <Field title="Guest name" name="name" defaultValue={b.name} minLength={2} maxLength={120} required />
          <Field title="Mobile" name="mobile" type="tel" defaultValue={b.mobile} maxLength={30} required />
          <Field title="Alternate WhatsApp" name="whatsapp" type="tel" defaultValue={b.whatsapp ?? ''} maxLength={30} />
          <Field title="Email" name="email" type="email" defaultValue={b.email ?? ''} maxLength={254} />
        </div>
        <Area title="Guest requirements" name="requirements" defaultValue={b.requirements ?? ''} maxLength={2000} />
      </StaffForm>
    </details>}
    {payments.data && <article className="card stack"><h2 className="feature-title">Verified collection</h2>
      <div className="split"><span>{label(payments.data.mode)} {payments.data.utr ?? ''}</span><strong>{money(payments.data.amount_paise)}</strong></div>
      <p className="tiny muted">Verified {dateTime(payments.data.verified_at)} · Staff ID {payments.data.verified_by}</p>
    </article>}
    {!!refunds.data?.length && <article className="card stack"><h2 className="feature-title">Refund history</h2>
      {refunds.data.map((refund) => <div key={refund.id}><strong>{money(refund.amount_paise)}</strong> · {refund.external_reference}
        <p className="tiny muted">{dateTime(refund.refunded_at)} · {refund.reason}</p></div>)}</article>}
    {!!notes.data?.length && <article className="card stack"><h2 className="feature-title">Internal notes</h2>{notes.data.map((note, i) =>
      <div key={i}><p className="wrap-text">{note.note}</p><p className="tiny muted">{dateTime(note.created_at)}</p></div>)}</article>}
    {canManage && <section className="card stack" id="guest-list-action">
      <h2 className="feature-title">{removed ? 'Restore guest to list' : 'Remove guest from list'}</h2>
      <StaffForm className="stack" action={setGuestListVisibility.bind(null, id, !removed)}
        submit={removed ? 'Restore guest' : 'Remove from guest list'}>
        <p className="tiny muted">{removed ? 'Return this booking to the main guest list.' : 'Move this booking to Removed guests. Use Cancel booking when you need to void a ticket.'}</p>
      </StaffForm>
    </section>}
    {canManage && b.status !== 'cancelled' && <details className="card"><summary className="font-bold">Cancel booking</summary>
      <StaffForm className="stack mt-4" action={cancelBooking.bind(null, id)} submit="Cancel booking">
        <p className="notice">Cancellation voids the ticket. The event’s inventory release policy will be applied.</p>
        <Area name="reason" title="Cancellation reason" required maxLength={2000} />
      </StaffForm></details>}
    {canManage && canRefund && <details className="card"><summary className="font-bold">Record a manual refund</summary>
      <StaffForm className="stack mt-4" action={recordRefund.bind(null, id)} submit="Record refund">
        <p className="notice">Complete the refund manually before recording it here.</p>
        <div className="grid-3"><Field title="Refund amount (₹)" name="amount" inputMode="decimal" required />
          <Field title="Refund reference" name="reference" maxLength={180} required /><Field title="Refunded at (IST)" name="refunded_at" type="datetime-local" required /></div>
        <Area title="Refund reason" name="reason" required maxLength={2000} />
      </StaffForm></details>}
  </>;
}

export async function TicketsAdmin({ search }: { search: Search }) {
  const { db } = await requireStaff('tickets_read');
  const q = first(search.q).toUpperCase().trim().replace(/[^A-Z0-9-]/g, '').slice(0, 45);
  const event = first(search.event);
  const eventId = isUuid(event) ? event : '';
  const page = Math.max(1, Number.parseInt(first(search.page), 10) || 1);
  let query = db.from('tickets').select('id,booking_id,serial,permitted_guests,admitted_guests,voided_at,booking:bookings!inner(name,event:events(name))', { count: 'exact' })
    .order('created_at', { ascending: false }).order('id').range((page - 1) * 25, page * 25 - 1);
  if (q) query = query.like('serial', '%' + q + '%');
  if (eventId) query = query.eq('booking.event_id', eventId);
  const [result, events] = await Promise.all([
    query,
    db.from('events').select('id,name').order('starts_at', { ascending: false, nullsFirst: false }).order('name'),
  ]);
  errorIf(result.error);
  errorIf(events.error);
  const tickets = (result.data ?? []) as unknown as { id: string; booking_id: string; serial: string; permitted_guests: number; admitted_guests: number;
    voided_at: string | null; booking: { name: string; event: { name: string } } }[];
  return <>
    <Heading title="Ticket management">Find an issued ticket and open its booking for print and sharing options.</Heading>
    <form method="get" className="card filters">
      <Field title="Ticket serial or booking reference" name="q" type="search" defaultValue={q} />
      <Select title="Event" name="event" value={eventId} options={[['', 'All events'], ...(events.data ?? []).map((row) => [row.id, row.name] as const)]} />
      <button className="button secondary">Search</button>
    </form>
    {tickets.length ? <div className="card table-scroll"><table><thead><tr><th>Ticket</th><th>Customer</th><th>Event</th><th>Attendance</th><th>Status</th></tr></thead><tbody>
      {tickets.map((t) => <tr key={t.id}><td><Link href={'/admin/bookings/' + t.booking_id} className="text-link">{t.serial}</Link></td>
        <td>{t.booking?.name}</td><td>{t.booking?.event?.name}</td><td>{t.admitted_guests} / {t.permitted_guests}</td>
        <td><Status value={t.voided_at ? 'cancelled' : 'confirmed'} /></td></tr>)}
    </tbody></table></div> : <Empty>No issued tickets match this search.</Empty>}
    <div className="inline">
      {page > 1 && <Link className="button secondary" href={searchUrl('/admin/tickets', search, { page: String(page - 1) })}>Previous</Link>}
      {page * 25 < (result.count ?? 0) && <Link className="button secondary" href={searchUrl('/admin/tickets', search, { page: String(page + 1) })}>Next</Link>}
    </div>
  </>;
}
