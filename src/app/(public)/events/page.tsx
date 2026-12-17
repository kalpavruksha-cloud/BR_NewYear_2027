import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { EventCards } from '@/components/public';
import { getCatalog } from '@/lib/public-data';

export const metadata = { title: 'Events' };

export default async function Events() {
  const { events } = await getCatalog();
  const past = events.filter((entry) => ['cancelled', 'completed'].includes(entry.status));
  return <div className="section wrap stack">
    <Link className="text-link w-fit tiny" href="/"><ArrowLeft size={15} /> Home</Link>
    <h1 className="page-title">Events</h1>
    <EventCards events={events.filter((entry) => !['cancelled', 'completed'].includes(entry.status))} />
    {!!past.length && <section className="stack mt-8"><h2 className="section-title">Past events</h2><EventCards events={past} /></section>}
  </div>;
}
