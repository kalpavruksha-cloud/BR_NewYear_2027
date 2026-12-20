/* eslint-disable @next/next/no-img-element -- administrator-managed image paths and private QR responses */
import Link from 'next/link';
import { ArrowRight, CalendarDays, CircleHelp, MapPin, ShieldCheck, Ticket as TicketIcon, UserRound } from 'lucide-react';
import { artwork } from '@/lib/supabase';
import { dateLabel, httpsUrl, imageFallback, type Category, type EventSummary, type Organisation, money } from '@/lib/domain';
import { RestaurantLogo } from './restaurant-logo';
import { ThemeSwitch } from './theme-switch';
import { Status } from './ui';

export { imageFallback };
export const cover = (path: string | null | undefined) => artwork(path) ?? imageFallback;
export const contactHref = (phone: string) => 'tel:' + phone.replace(/[^\d+]/g, '');

export function Brand({ organisation }: { organisation: Organisation }) {
  const logo = artwork(organisation.logo_path);
  return <Link href="/" className="brand" aria-label={organisation.name + ' home'}>
    {logo ? <>
      <RestaurantLogo src={logo} className="brand-upload" />
      <span><strong>{organisation.name}</strong>{organisation.group_name && <small>{organisation.group_name}</small>}</span>
    </> : <RestaurantLogo />}
  </Link>;
}

export function PublicHeader({ organisation }: { organisation: Organisation }) {
  return <header className="public-header on-dark"><div className="wrap nav-row">
    <Brand organisation={organisation} />
    <nav className="main-nav" aria-label="Main navigation">
      <Link href="/">Home</Link><Link href="/events">Events</Link><Link href="/#how-to-book">How to book</Link>
    </nav>
    <div className="nav-actions">
      <Link className="button secondary" href="/booking-status"><TicketIcon size={17} /> Booking status</Link>
      <Link className="button" href="/admin/login"><UserRound size={17} aria-hidden /> Staff login</Link>
      <ThemeSwitch iconOnly />
    </div>
  </div></header>;
}

export function PublicFooter({ organisation: org }: { organisation: Organisation }) {
  const maps = httpsUrl(org.maps_url);
  return <footer className="public-footer on-dark"><div className="wrap">
    <div className="footer-grid">
      <div className="stack"><Brand organisation={org} />{org.footer_text && <p className="tiny muted wrap-text">{org.footer_text}</p>}
        {org.address && <p className="tiny muted wrap-text">{org.address}</p>}
      </div>
      <nav aria-label="Footer navigation" className="inline tiny">
        <Link href="/events">Events</Link><Link href="/booking-status">Booking status</Link>
        {org.contact_phone && <a href={contactHref(org.contact_phone)}>Booking assistance</a>}
        {org.alternate_phone && <a href={contactHref(org.alternate_phone)}>Alternate contact</a>}
        {maps && <a href={maps} rel="noreferrer">Directions</a>}
        {Object.entries(org.social_links).map(([name, url]) => httpsUrl(url) && <a key={name} href={httpsUrl(url)} rel="noreferrer">{name}</a>)}
      </nav>
    </div>
    <div className="footer-bottom split tiny"><span>{org.name} Events</span><Link href="/admin/login">Staff sign in <span aria-hidden>↗</span></Link></div>
  </div></footer>;
}

export function EventCards({ events }: { events: EventSummary[] }) {
  if (!events.length) return <div className="empty-events"><CalendarDays size={32} strokeWidth={1.35} />
    <div><h3 className="feature-title">Events will appear here</h3><p className="muted tiny mt-1">Check back after the next event is announced.</p></div>
  </div>;
  return <div className="grid-3">{events.map((event) => <article key={event.slug} className="card event-card">
    <img className="event-cover" src={cover(event.banner_path)} alt="" loading="lazy" />
    <div className="event-card-content">
      <Status value={event.status} /><h3>{event.name}</h3>
      <p className="inline tiny muted"><CalendarDays size={15} />{dateLabel(event.starts_at)}</p>
      {event.venue && <p className="inline tiny muted"><MapPin size={15} />{event.venue}</p>}
      {event.description && <p className="muted line-clamp-2">{event.description}</p>}
      <Link className="text-link" href={'/events/' + event.slug}>View event <ArrowRight size={17} /></Link>
    </div>
  </article>)}</div>;
}

export function HowToBook() {
  return <section id="how-to-book" className="section how-section"><div className="wrap stack">
    <p className="eyebrow">Reservations</p><h2 className="section-title">How to book</h2>
    <div className="grid-3 mt-2">
      <article className="card step-card"><TicketIcon size={25} /><h3 className="feature-title">Choose your passes</h3><p className="muted">Open the event page and follow its booking instructions. If staff take reservations, call or WhatsApp the booking team.</p></article>
      <article className="card step-card"><ShieldCheck size={25} /><h3 className="feature-title">Pay by UPI</h3><p className="muted">Follow the instructions on your payment page, then submit your payment reference and screenshot for review.</p></article>
      <article className="card step-card"><CircleHelp size={25} /><h3 className="feature-title">Get your ticket</h3><p className="muted">Open your private booking link to download your ticket once payment is verified.</p></article>
    </div>
  </div></section>;
}

export function CategoryContent({ category: c }: { category: Category }) {
  const image = artwork(c.image_path);
  return <>
    {image && <img className="pass-image" src={image} alt="" loading="lazy" />}
    <div className="split"><h3 className="feature-title">{c.name}</h3><div className="inline">
      {c.current_paise < c.price_paise && <del className="tiny muted">{money(c.price_paise)}</del>}
      <strong>{money(c.current_paise)}</strong>
    </div></div>
    {c.description && <p className="muted wrap-text">{c.description}</p>}
    <p className="tiny">{c.guests_per_ticket} {c.guests_per_ticket === 1 ? 'guest' : 'guests'} per pass
      {(c.adults_per_ticket > 0 || c.children_per_ticket > 0) && ' · ' + c.adults_per_ticket + ' adult / ' + c.children_per_ticket + ' child places specified'}
    </p>
    {!!c.inclusions.length && <ul className="list-disc pl-5 muted tiny">{c.inclusions.map((item, i) => <li key={i}>{item}</li>)}</ul>}
    <span className={'tag ' + (c.available ? 'good' : 'bad')}>{c.available ? c.available + ' passes available' : 'Sold out'}</span>
  </>;
}
