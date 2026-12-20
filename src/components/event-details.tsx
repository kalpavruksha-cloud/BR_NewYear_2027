/* eslint-disable @next/next/no-img-element -- event artwork comes from the configured Storage bucket */
import Link from 'next/link';
import { ArrowRight, CalendarDays, Clock3, MapPin, MessageCircle, Phone, Ticket } from 'lucide-react';
import { artwork } from '@/lib/supabase';
import { bookingWhatsAppHref, dateLabel, dateTime, httpsUrl, timeLabel, type EventView, type Organisation } from '@/lib/domain';
import { normaliseMobile } from '@/lib/validation';
import { CategoryContent, contactHref, cover } from './public';
import { Countdown } from './countdown';
import { Status } from './ui';

const flyerPhotos = new Map([
  ['New Year’s Eve Dinner', { file: 'buffet', width: 759, height: 197, alt: 'Buffet trays with a selection of dishes' }],
  ['Live music, dancing, games and fashion show', { file: 'live-music', width: 795, height: 228, alt: 'A live band and dancers on stage' }],
  ['360° selfie spot', { file: 'selfie-spot', width: 530, height: 240, alt: 'A group posing at a lighted selfie spot' }],
  ['Midnight Countdown', { file: 'midnight-countdown', width: 795, height: 235, alt: 'A crowd watching fireworks at a New Year celebration' }],
]);

export function EventDetails({ view, organisation, preview = false }: { view: EventView; organisation: Organisation; preview?: boolean }) {
  const { event, categories, sections, menu } = view;
  const groups = [
    { kind: 'highlight', title: 'Highlights' }, { kind: 'entertainment', title: 'Entertainment' },
    { kind: 'schedule', title: 'Schedule' }, { kind: 'faq', title: 'Frequently asked questions' },
  ] as const;
  const displayGroups = groups.map((group) => ({ ...group, rows: sections.filter((row) => row.kind === group.kind) })).filter((group) => group.rows.length);
  const phone = event.contact_phone || organisation.contact_phone;
  const maps = httpsUrl(event.maps_url || organisation.maps_url);
  const logo = artwork(event.logo_path);
  const book = '/book/' + event.slug;
  const salesEnd = event.booking_closes_at ?? event.ends_at;
  const policies = [
    ['Terms and conditions', event.terms], ['Cancellation', event.cancellation_policy], ['Refunds', event.refund_policy],
    ['Children’s entry', event.children_policy], ['Parking', event.parking_info],
  ].filter(([, value]) => value);
  const accepting = view.accepting && !preview;
  const contactBooking = !preview && !accepting && phone && ['published', 'booking_open'].includes(event.status)
    && (!salesEnd || Date.parse(view.read_at) < Date.parse(salesEnd));
  const mobile = contactBooking ? normaliseMobile(phone) : '';
  const whatsapp = /^[6-9]\d{9}$/.test(mobile) ? bookingWhatsAppHref(mobile, 'Hello, I’d like to book passes for ' + event.name + '.') : null;
  const soldOut = event.status === 'booking_open' && categories.length > 0 && categories.every((category) => category.available === 0);
  const bookingState = accepting || preview ? event.status : soldOut ? 'sold_out' : event.status === 'booking_open' ? 'booking_closed' : event.status;
  return <>
    {preview && <p className="notice warn">Staff preview. This view uses the saved event configuration.</p>}
    <section className="site-hero event-hero on-dark" style={{ backgroundImage: 'url(' + cover(event.banner_path) + ')' }}>
      <div className="wrap hero-inner">
        {logo && <img src={logo} alt="" className="max-w-24 max-h-24 object-contain" />}
        <div className="eyebrow">{organisation.name}</div>
        <h1 className="hero-title">{event.name}</h1>
        {event.description && <p className="wrap-text">{event.description}</p>}
        {event.starts_at && !['cancelled', 'completed'].includes(event.status) && <Countdown starts={event.starts_at} initialTime={Date.parse(view.read_at)} />}
        <div className="inline">{accepting ? <Link className="button gold" href={book}>Book now <ArrowRight size={18} /></Link>
          : contactBooking ? <>
            <a className="button gold" href={contactHref(phone)}><Phone size={17} aria-hidden /> Call to book</a>
            {whatsapp && <a className="button secondary" href={whatsapp}><MessageCircle size={17} aria-hidden /> WhatsApp to book</a>}
          </> : <Status value={bookingState} />}</div>
      </div>
    </section>
    <div className="cream-line"><nav className="wrap event-jump tiny" aria-label="Event sections">
      <a href="#details">Event details</a>{displayGroups.map((group) => <a key={group.kind} href={'#' + group.kind}>{group.title}</a>)}
      {!!menu.length && <a href="#menu">Menu</a>}{!!categories.length && <a href="#passes">Tickets</a>}{!!policies.length && <a href="#terms">Policies</a>}
    </nav></div>
    <section className="wrap section-compact stack scroll-mt-16" id="details">
      <h2 className="section-title">Event details</h2><div className="grid-3">
        <div className="card stack"><CalendarDays size={23} /><div><h3 className="font-bold">Date</h3><p>{dateLabel(event.starts_at)}</p></div></div>
        <div className="card stack"><Clock3 size={23} /><div><h3 className="font-bold">Programme timing</h3><p>Entry opens {timeLabel(event.entry_opens_at)} IST</p>
          <p className="tiny muted">{dateTime(event.starts_at)} to {dateTime(event.ends_at)}</p></div></div>
        <div className="card stack"><MapPin size={23} /><div><h3 className="font-bold">Venue</h3><p>{event.venue ?? 'To be announced'}</p>
          {(event.address || organisation.address) && <p className="tiny muted wrap-text">{event.address || organisation.address}</p>}
          {maps && <a className="text-link tiny" href={maps} rel="noreferrer">Get directions <ArrowRight size={14} /></a>}</div></div>
      </div>
    </section>
    {displayGroups.map((group) => {
      const showPhotos = event.slug === 'the-last-affair-2027' && group.kind === 'highlight';
      const photos = showPhotos ? group.rows.flatMap((row) => {
        const photo = flyerPhotos.get(row.title);
        return photo ? [{ row, photo }] : [];
      }) : [];
      const rows = showPhotos ? group.rows.filter((row) => !flyerPhotos.has(row.title)) : group.rows;
      return <section key={group.kind} className="wrap section-compact stack scroll-mt-16" id={group.kind}>
        <h2 className="section-title">{group.title}</h2>
        {!!photos.length && <>
          <div className="highlight-photo-grid">{photos.map(({ row, photo }, i) => <article key={i} className="card highlight-photo-card">
            <img src={'/the-last-affair/' + photo.file + '.webp'} alt={photo.alt} width={photo.width} height={photo.height} loading="lazy" decoding="async" />
            <div className="highlight-photo-copy stack"><h3 className="feature-title">{row.title}</h3>
              {row.description && <p className="wrap-text muted">{row.description}</p>}</div>
          </article>)}</div>
          <p className="tiny muted">Illustrations from the event flyer.</p>
        </>}
        {!!rows.length && <div className={group.kind === 'faq' ? '' : 'grid-3'}>{rows.map((row, i) => group.kind === 'faq'
          ? <details key={i} className="faq"><summary>{row.title}</summary><p className="wrap-text muted">{row.description}</p></details>
          : <article key={i} className="card stack">{row.label && <span className="tag">{row.label}</span>}
            <h3 className="feature-title">{row.title}</h3>{row.description && <p className="wrap-text muted">{row.description}</p>}</article>)}</div>}
      </section>;
    })}
    {!!menu.length && <section className="wrap section-compact stack scroll-mt-16" id="menu"><h2 className="section-title">Food & drink</h2>
      <div className="grid-3">{menu.map((section, i) => <article className="card stack" key={i}><h3 className="feature-title">{section.name}</h3>
        {section.description && <p className="muted wrap-text">{section.description}</p>}
        <ul className="stack">{section.items.map((item, j) => <li key={j}><strong>{item.name}</strong>{item.description && <p className="muted tiny wrap-text">{item.description}</p>}</li>)}</ul>
      </article>)}</div>
    </section>}
    {!!event.gallery_paths.length && <section className="wrap section-compact stack"><h2 className="section-title">Gallery</h2><div className="grid-3">
      {event.gallery_paths.flatMap((path) => { const url = artwork(path); return url ? [<img key={path} className="event-cover rounded-lg" src={url} alt={event.name + ' gallery'} loading="lazy" />] : []; })}
    </div></section>}
    {!!categories.length && <section className="section-compact how-section scroll-mt-16" id="passes"><div className="wrap stack">
      <div className="split"><h2 className="section-title">Tickets</h2>{accepting && <Link href={book} className="button"><Ticket size={17} /> Book now</Link>}</div>
      {accepting && event.booking_closes_at && <p className="muted tiny">Online bookings close {dateTime(event.booking_closes_at)}.</p>}
      {!accepting && !preview && event.booking_opens_at && Date.parse(event.booking_opens_at) > Date.parse(view.read_at) && !['cancelled','completed'].includes(event.status) &&
        <p className="muted tiny">Scheduled booking opening {dateTime(event.booking_opens_at)}.</p>}
      <div className="grid-3">{categories.map((category) => <article className="card pass-item" key={category.id}><CategoryContent category={category} /></article>)}</div>
    </div></section>}
    {!!policies.length && <section className="wrap section-compact stack scroll-mt-16" id="terms"><h2 className="section-title">Event policies</h2>
      <div>{policies.map(([title, value]) => <details className="faq" key={title}><summary>{title}</summary><p className="muted wrap-text">{value}</p></details>)}</div>
    </section>}
    {phone && <section className="wrap section-compact split"><div><h2 className="feature-title">Booking assistance</h2><p className="muted">Contact {organisation.name} for help with your booking.</p></div>
      <a className="button secondary" href={contactHref(phone)}>{phone}</a></section>}
    {accepting && <div className="mobile-book"><Link className="button" href={book}><Ticket size={17} /> Book now</Link></div>}
  </>;
}
