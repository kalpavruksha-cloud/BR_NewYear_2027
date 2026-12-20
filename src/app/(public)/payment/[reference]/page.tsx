/* eslint-disable @next/next/no-img-element -- token-protected payment QR response */
import Link from 'next/link';
import { Download, Smartphone, Wallet } from 'lucide-react';
import { notFound, redirect } from 'next/navigation';
import { getBooking } from '@/lib/public-data';
import { dateTime, first, guestLink, money, statusLink } from '@/lib/domain';
import { CopyButton } from '@/components/ui';
import { PaymentForm } from '@/components/payment-form';
import { ReservationInvitation } from '@/components/reservation-invitation';
import { ReservationTerms } from '@/components/reservation-terms';

export const metadata = { title: 'UPI payment', robots: { index: false, follow: false } };

export default async function PaymentPage({ params, searchParams }: PageProps<'/payment/[reference]'>) {
  const reference = (await params).reference.toUpperCase();
  const token = first((await searchParams).token);
  const booking = await getBooking(reference, token);
  if (!booking) notFound();
  const status = statusLink(reference, token);
  if (!booking.can_submit) redirect(status);
  const expired = booking.needs_exception || booking.status === 'expired';
  if (booking.staff_reservation && !booking.terms_accepted && booking.terms && booking.terms_version) {
    return <section className="mhold section-compact">
      <ReservationInvitation booking={booking}>
        <ReservationTerms reference={reference} token={token} terms={booking.terms} version={booking.terms_version} expired={expired} />
      </ReservationInvitation>
    </section>;
  }
  const amount = money(booking.total_paise);
  const { upi_id: upiId, display_name: payee, qr_path: qrPath, deep_link_enabled: allowUpiApp } = booking.payment;
  const qr = qrPath ? '/api/payment-qr/' + encodeURIComponent(reference) + '?' + new URLSearchParams({ token }) : null;
  const deepLink = upiId && (allowUpiApp || !qr) ? 'upi://pay?' + new URLSearchParams({
    pa: upiId, pn: payee, am: (booking.total_paise / 100).toFixed(2), cu: 'INR', tr: reference, tn: reference,
  }) : null;
  return <section className="wrap section-compact stack">
    {booking.staff_reservation ? <ReservationInvitation booking={booking} />
      : <div className="split items-end"><div className="stack"><p className="eyebrow">{booking.event.name}</p><h1 className="page-title">Pay by UPI</h1></div>
        <Link href={status} className="button secondary">View booking status</Link></div>}
    {expired ? <p className="notice">Your reservation has expired. If you already paid, submit the proof below for exception review. Check availability before making a new payment.</p>
      : !booking.staff_reservation && <p className="notice">Your reservation hold ends {dateTime(booking.expires_at)}. Your booking is confirmed after staff verify the payment.</p>}
    <div className={expired ? 'mhold' : 'booking-grid'}>
      {!expired && <article className="card stack guest-payment">
        <div className="guest-payment-heading split on-dark">
          <div><h2 className="feature-title inline"><Wallet size={21} /> Pay by UPI</h2><p className="tiny muted mt-1">Booking {reference}</p></div>
          <strong>{amount}</strong>
        </div>
        <div className="stack gap-2">
          <p><span className="tiny muted block">Payee</span><strong>{payee}</strong></p>
          {upiId && <p className="wrap-text"><span className="tiny muted block">UPI ID</span>{upiId}</p>}
        </div>
        {qr && <div className="qr-card"><img src={qr} width="226" height="226" alt="Official restaurant UPI payment QR code" /></div>}
        <div className="inline">
          {deepLink && <a className="button" href={deepLink}><Smartphone size={17} /> Open UPI app</a>}
          {upiId && <CopyButton value={upiId} text="Copy UPI ID" />}
          {qr && <a className="button secondary" href={qr + '&download=1'} download><Download size={16} /> Download QR</a>}
        </div>
        {booking.payment.instructions && <p className="wrap-text muted">{booking.payment.instructions}</p>}
        <div className="inline"><CopyButton value={guestLink(status)} text="Copy private booking link" /></div>
      </article>}
      <PaymentForm reference={reference} token={token} maxBytes={booking.payment.screenshot_limit_bytes} />
    </div>
  </section>;
}
