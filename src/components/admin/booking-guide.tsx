import Link from 'next/link';
import type { Role } from '@/lib/domain';
import { Heading } from './common';

export function BookingGuide({ role }: { role: Role }) {
  const canBook = role === 'booking_staff' || role === 'super_admin';
  return <>
    <Heading title="Booking guide" action={canBook && <Link href="/admin/bookings/new" className="button">New booking</Link>} />
    <section className="card stack max-w-3xl">
      <h2 className="feature-title">Book and share a ticket</h2>
      <ol className="list-decimal space-y-3 pl-5">
        <li>Open <strong>New booking</strong>. Choose the event if more than one is available.</li>
        <li>Enter the guest’s name and mobile number, then use <strong>+</strong> to select tickets. Check the guest count and total.</li>
        <li>After receiving payment, choose the payment method, tick the amount received and select <strong>Issue ticket</strong>. For UPI, enter the transaction reference.</li>
        <li>Select <strong>Send on WhatsApp</strong>. The message opens with the booking link in the chat for the mobile number you entered. Tap <strong>Send</strong> in WhatsApp.</li>
      </ol>
    </section>
    <section className="card stack max-w-3xl">
      <h2 className="feature-title">Reserve now and collect later</h2>
      <p>When the event offers <strong>Hold for payment</strong>, select it and choose <strong>Save reservation</strong>. Send the private link on WhatsApp so the guest can pay before the hold expires.</p>
      <p>Ask an administrator to review payment proof or record a payment on a saved reservation.</p>
    </section>
    {role === 'super_admin' && <section className="card stack max-w-3xl">
      <h2 className="feature-title">Manage bookings</h2>
      <ul className="list-disc space-y-3 pl-5">
        <li>Search <Link href="/admin/bookings" className="text-link">Guest list</Link> by mobile, name or reference. Open the booking to edit guest details, record payment or cancel.</li>
        <li>Review guest UPI submissions in <Link href="/admin/payments" className="text-link">Payment verification</Link>. Match payment with the restaurant’s account before issuing a ticket.</li>
        <li>Use <Link href="/admin/events" className="text-link">Events</Link> to update the schedule and <Link href="/admin/ticket-categories" className="text-link">Ticket categories</Link> to change prices for new bookings.</li>
      </ul>
    </section>}
  </>;
}
