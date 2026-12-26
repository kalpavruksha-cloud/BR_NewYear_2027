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
        <li>Open <strong>New booking</strong>, choose the event and select <strong>Show event</strong>.</li>
        <li>Enter the guest’s name and mobile number, then use <strong>+</strong> to select tickets. Check the guest count and total.</li>
        <li>After receiving payment, choose the payment method, tick the amount received and select <strong>Issue ticket</strong>. For UPI, enter the transaction reference.</li>
        <li>Select <strong>Send ticket and PDF link</strong>. WhatsApp opens to the booking mobile with the ticket page and PDF download. Tap <strong>Send</strong>.</li>
        <li>To attach the PDF itself, choose <strong>Share PDF file</strong> on a supported phone, or download the PDF and attach it in WhatsApp.</li>
      </ol>
    </section>
    <section className="card stack max-w-3xl">
      <h2 className="feature-title">Send a payment link</h2>
      <ol className="list-decimal space-y-3 pl-5">
        <li>In <strong>New booking</strong>, choose the event and select <strong>Show event</strong>. Enter the guest’s mobile and select tickets, then choose <strong>Send payment link</strong> and select <strong>Create payment link</strong>.</li>
        <li>Select <strong>Send payment link on WhatsApp</strong> and tap <strong>Send</strong> in WhatsApp. The message shows the amount and hold deadline.</li>
        <li>The guest opens the private link, accepts the terms, pays the restaurant by UPI and submits their transaction reference and screenshot.</li>
        <li>After the administrator approves the payment, the booking opens with <strong>Send ticket and PDF link</strong>.</li>
      </ol>
    </section>
    {role === 'super_admin' && <section className="card stack max-w-3xl">
      <h2 className="feature-title">Manage bookings</h2>
      <ul className="list-disc space-y-3 pl-5">
        <li>Save the restaurant’s UPI ID or official QR in <Link href="/admin/payment-settings" className="text-link">Payment settings</Link> to activate staff links. Updates apply to new links.</li>
        <li>Search <Link href="/admin/bookings" className="text-link">Guest list</Link> by mobile, name or reference. Open the booking to edit guest details, record payment or cancel.</li>
        <li>Open a booking and choose <strong>Remove from guest list</strong>. Find it under <strong>Removed guests</strong> to restore it.</li>
        <li>Review guest UPI submissions in <Link href="/admin/payments" className="text-link">Payment verification</Link>. Match payment with the restaurant’s account before issuing a ticket.</li>
        <li>Use <Link href="/admin/events" className="text-link">Events</Link> to update the schedule and <Link href="/admin/ticket-categories" className="text-link">Ticket categories</Link> to change prices for new bookings.</li>
        <li>Open an unused event and choose <strong>Delete event</strong>. For an event with bookings, choose <strong>Archive event</strong> and use <strong>Archived events</strong> to restore it.</li>
      </ul>
    </section>}
  </>;
}
