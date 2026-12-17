/* eslint-disable @next/next/no-img-element -- approved artwork has a configured Storage origin */
import type { ReactNode } from 'react';
import { CalendarDays, MapPin, UsersRound } from 'lucide-react';
import { dateTime, guestListStatus, money, type PublicBooking } from '@/lib/domain';
import { artwork } from '@/lib/supabase';
import { getCatalog } from '@/lib/public-data';
import { cover } from '@/components/public';
import { Status } from '@/components/ui';

export async function ReservationInvitation({ booking, children }: { booking: PublicBooking; children?: ReactNode }) {
  const { organisation } = await getCatalog();
  const { event } = booking;
  const logo = artwork(event.logo_path || organisation.logo_path);
  const held = booking.status === 'payment_pending';
  return <article className="reservation-invite">
    <header className="reservation-invite-header on-dark" style={{ backgroundImage: 'url(' + cover(event.banner_path) + ')' }}>
      {logo && <img className="reservation-invite-logo" src={logo} alt="" />}
      <p className="eyebrow">{organisation.name}</p>
      <h1 className="section-title">{event.name}</h1>
      <p className="tiny">Booking {booking.reference}</p>
    </header>
    <div className="reservation-invite-body stack">
      <div className="split items-start">
        <div><p className="tiny muted">{held ? 'Reserved for' : 'Guest name'}</p><h2 className="feature-title mt-1">{booking.name}</h2></div>
        <Status value={booking.status} text={guestListStatus(booking.status)} />
      </div>
      <ul className="reservation-invite-facts tiny">
        <li><CalendarDays size={16} />{dateTime(event.starts_at)}</li>
        {event.venue && <li><MapPin size={16} />{event.venue}</li>}
        <li><UsersRound size={16} />{booking.guests} {booking.guests === 1 ? 'guest' : 'guests'}</li>
      </ul>
      <ul className="stack gap-1 tiny">
        {booking.items.map((item) => <li key={item.category_id} className="split">
          <span>{item.quantity} × {item.name}</span><strong>{money(item.quantity * item.unit_paise)}</strong>
        </li>)}
      </ul>
      <div className="reservation-invite-total split">
        <div><p className="tiny">{held ? 'Amount due' : 'Booking total'}</p><strong>{money(booking.total_paise)}</strong></div>
        {held && <div className="tiny"><p>Held until</p><strong>{dateTime(booking.expires_at)}</strong></div>}
      </div>
      {children}
    </div>
  </article>;
}
