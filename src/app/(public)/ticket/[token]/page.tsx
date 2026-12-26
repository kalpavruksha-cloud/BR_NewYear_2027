/* eslint-disable @next/next/no-img-element -- ticket QR rendered locally with its verification token */
import QRCode from 'qrcode';
import { Download, Printer, Ticket as TicketIcon } from 'lucide-react';
import { notFound } from 'next/navigation';
import { entryQrText } from '@/lib/entry';
import { dateTime, guestLink, ticketDownloadPath, ticketHeadline } from '@/lib/domain';
import { getTicket } from '@/lib/public-data';
import { contactHref, cover } from '@/components/public';
import { Status } from '@/components/ui';
import { TicketShare } from '@/components/ticket-share';
import { RestaurantLogo } from '@/components/restaurant-logo';
import { artwork } from '@/lib/supabase';

export const metadata = { title: 'Event ticket', robots: { index: false, follow: false } };

export default async function TicketPage({ params }: PageProps<'/ticket/[token]'>) {
  const { token } = await params;
  const ticket = await getTicket(token);
  if (!ticket) notFound();
  const path = '/ticket/' + token;
  const pdfPath = ticketDownloadPath(token);
  const { event, organisation } = ticket;
  const phone = event.contact_phone || organisation.contact_phone;
  const logo = artwork(event.logo_path || organisation.logo_path);
  const qr = ticket.valid ? await QRCode.toDataURL(entryQrText(ticket.entry_token), { margin: 3, width: 320, errorCorrectionLevel: 'M' }) : null;
  return <section className="mhold section-compact stack">
    <div className="ticket-shell w-full">
      <header className="ticket-banner stack" style={{ backgroundImage: 'url(' + cover(event.banner_path) + ')' }}>
        <RestaurantLogo className="event-mark" src={logo} alt={organisation.name} />
        <h1 className="page-title">{ticketHeadline(event)}</h1>
        <p className="inline"><TicketIcon size={17} /> {ticket.serial}</p>
      </header>
      <div className="ticket-body">
        <div className="split"><h2 className="feature-title">{ticket.customer}</h2>
          <Status value={ticket.valid ? (ticket.source === 'complimentary' ? 'complimentary' : 'verified') : 'cancelled'} /></div>
        <div className="grid-2">
          <div><p className="tiny muted">Booking reference</p><strong>{ticket.reference}</strong></div>
          <div><p className="tiny muted">Permitted guests</p><strong>{ticket.guest_count}</strong></div>
          <div><p className="tiny muted">Event time</p><strong>{dateTime(event.starts_at)}</strong><p className="tiny muted">Closes {dateTime(event.ends_at)}</p></div>
          <div><p className="tiny muted">Venue</p><strong>{event.venue}</strong>{event.address && <p className="tiny muted wrap-text">{event.address}</p>}</div>
        </div>
        <ul className="stack gap-2">{ticket.items.map((item) => <li key={item.category_id}>
          <strong>{item.quantity} × {item.name}</strong> <span className="muted tiny">· {item.quantity * item.guests_per_ticket} guests</span>
          {!!item.inclusions.length && <p className="tiny muted wrap-text">{item.inclusions.join(' · ')}</p>}
        </li>)}</ul>
        {qr ? <div className="stack justify-items-center text-center"><div className="qr-card"><img src={qr} alt="Entry verification QR code" width="226" height="226" /></div>
          <p><strong>Present this ticket at the entrance</strong><br /><span className="tiny muted">Entry opens {dateTime(event.entry_opens_at)}.</span></p></div>
          : <p role="alert" className="notice error">This ticket is unavailable for entry.</p>}
        {ticket.terms && <div className="border-t border-[#dedfd4] pt-4"><h2 className="font-bold">Event terms</h2><p className="tiny muted wrap-text mt-1">{ticket.terms}</p></div>}
        {phone && <p className="tiny">Booking assistance <a className="text-link" href={contactHref(phone)}>{phone}</a></p>}
      </div>
    </div>
    {ticket.valid && <div className="inline print-hide">
      <a className="button" href={guestLink(pdfPath)}><Download size={16} /> Download PDF</a>
      <a className="button secondary" href={ticketDownloadPath(token, 'png')}><Download size={16} /> Download PNG</a>
      <a className="button secondary" href={guestLink(ticketDownloadPath(token, 'print'))} target="_blank" rel="noreferrer"><Printer size={16} /> Print ticket</a>
      <TicketShare path={path} pdfPath={pdfPath} serial={ticket.serial} />
    </div>}
  </section>;
}
