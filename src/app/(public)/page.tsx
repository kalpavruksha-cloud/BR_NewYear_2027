import Link from 'next/link';
import { ArrowDown, ArrowRight, Ticket } from 'lucide-react';
import { EventCards, HowToBook, cover } from '@/components/public';
import { getCatalog } from '@/lib/public-data';

export default async function Home() {
  const { organisation, events } = await getCatalog();
  const upcoming = events.filter((event) => !['cancelled', 'completed'].includes(event.status));
  return <>
    <section className="site-hero on-dark" style={{ backgroundImage: 'url(' + cover(upcoming[0]?.banner_path) + ')' }}>
      <div className="wrap hero-inner">
        <div className="eyebrow">Events at {organisation.name}</div>
        <h1 className="hero-title">A night to<br /><em>remember.</em></h1>
        <p>Find your next occasion at {organisation.name}. Explore events and reserve passes for your group.</p>
        <div className="inline">
          <Link className="button gold" href="/events">Explore events <ArrowRight size={18} /></Link>
          <a className="button secondary" href="#how-to-book">How to book <ArrowDown size={16} /></a>
        </div>
      </div>
    </section>
    <div className="availability-bar"><div className="wrap split">
      <div className="inline"><span className="status-light" aria-hidden /><span>{upcoming.length ? 'Upcoming events announced' : 'The next event will be announced here'}</span></div>
      <Link className="text-link" href="/booking-status"><Ticket size={16} /> Find your booking <ArrowRight size={16} /></Link>
    </div></div>
    <section className="section wrap stack" id="events">
      <div className="split items-end"><div className="stack"><p className="eyebrow">At Brindavan</p><h2 className="section-title">Upcoming events</h2></div>
        {!!upcoming.length && <Link className="text-link mb-1" href="/events">All events <ArrowRight size={16} /></Link>}
      </div>
      <EventCards events={upcoming.slice(0, 6)} />
    </section>
    <HowToBook />
  </>;
}
