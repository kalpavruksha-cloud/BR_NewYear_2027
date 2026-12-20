import Link from 'next/link';
import { ClipboardList, Ticket } from 'lucide-react';
import { getBooking } from '@/lib/public-data';
import { dateTime, first, guestLink, money, reservationLink, statusLink } from '@/lib/domain';
import { CopyButton, Field, Status } from '@/components/ui';
import { ReservationInvitation } from '@/components/reservation-invitation';

export const metadata = { title: 'Booking status', robots: { index: false, follow: false } };

export default async function BookingStatus({ searchParams }: PageProps<'/booking-status'>) {
  const query = await searchParams;
  const reference = first(query.reference).toUpperCase().trim();
  const token = first(query.token).trim();
  const booking = await getBooking(reference, token);
  if (booking?.staff_reservation) return <section className="mhold section-compact">
    <ReservationInvitation booking={booking}>
      {booking.status === 'under_verification' && <p className="notice">Payment details received. Brindavan Resto will confirm your booking after checking the payment.
        {booking.needs_exception && ' Your hold has expired and staff will recheck availability.'}</p>}
      {booking.status === 'expired' && <p className="notice">Your hold has ended. If you already paid, send your payment details for review.</p>}
      {booking.message && <p className="notice wrap-text">{booking.message}</p>}
      {booking.ticket_token && <Link className="button w-fit" href={'/ticket/' + booking.ticket_token}><Ticket size={17} /> View ticket</Link>}
      {booking.can_submit && <Link className="button w-fit" href={reservationLink(reference, token)}>
        {booking.status === 'expired' ? 'Submit an earlier payment' : booking.status === 'payment_rejected' ? 'Correct payment details' : 'Continue to UPI payment'}
      </Link>}
    </ReservationInvitation>
  </section>;
  return <section className="section-compact mhold stack">
    <p className="eyebrow">My reservation</p><h1 className="page-title">Booking status</h1>
    {!booking ? <form className="card stack" method="get" action="/booking-status">
      <p className="muted">Open your saved private booking link, or enter the booking reference and access token from that link.</p>
      {(reference || token) && <p role="alert" className="notice error">We could not find a booking using those details.</p>}
      <Field title="Booking reference" name="reference" defaultValue={reference} maxLength={42} required autoComplete="off" placeholder="BR-…" />
      <Field title="Private access token" name="token" type="password" required minLength={64} maxLength={64} autoComplete="off" />
      <button className="button w-fit" type="submit"><ClipboardList size={17} /> Find booking</button>
    </form> : <article className="card stack">
      <div className="split"><h2 className="feature-title">{booking.event.name}</h2><Status value={booking.status} /></div>
      <p><strong>{booking.reference}</strong><br />{booking.name}<br />{dateTime(booking.event.starts_at)}</p>
      {booking.status === 'under_verification' && <p className="notice">Payment details received. Your booking is pending until staff independently verify the payment.
        {booking.needs_exception && ' The reservation expired and staff will also review capacity.'}</p>}
      {booking.status === 'expired' && <p className="notice">Your reservation expired. If you already paid, submit your payment details for review.</p>}
      {booking.message && <p className="notice wrap-text">{booking.message}</p>}
      {booking.items.map((item) => <div className="split tiny" key={item.category_id}><span>{item.quantity} × {item.name}</span><strong>{money(item.quantity * item.unit_paise)}</strong></div>)}
      <hr className="rule" /><div className="split"><span className="inline">{booking.guests} guests
        {booking.payment_status !== booking.status && <Status value={booking.payment_status} />}</span><strong>{money(booking.total_paise)}</strong></div>
      <div className="inline">
        {booking.ticket_token && <Link href={'/ticket/' + booking.ticket_token} className="button"><Ticket size={17} /> Open ticket</Link>}
        {booking.can_submit && <Link href={reservationLink(reference, token)} className="button">
          {booking.status === 'payment_rejected' ? 'Correct payment details' : booking.status === 'expired' ? 'Submit an earlier payment' : 'Continue to payment'}
        </Link>}
        <CopyButton value={guestLink(statusLink(reference, token))} text="Copy private booking link" />
      </div>
    </article>}
  </section>;
}
