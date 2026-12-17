import Link from 'next/link';
import { randomBytes } from 'node:crypto';
import { notFound } from 'next/navigation';
import { BookingForm } from '@/components/booking-form';
import { reserve } from '@/app/actions/booking';
import { artwork } from '@/lib/supabase';
import { getEvent } from '@/lib/public-data';

export const metadata = { title: 'Book tickets' };

export default async function Book({ params }: PageProps<'/book/[slug]'>) {
  const { slug } = await params;
  const view = await getEvent(slug);
  if (!view) notFound();
  return <div className="wrap section-compact stack">
    <Link href={'/events/' + slug} className="text-link tiny w-fit">← Event details</Link>
    <h1 className="page-title">Book tickets</h1><p className="muted">{view.event.name}</p>
    {view.accepting ? <BookingForm view={view} action={reserve.bind(null, slug)} request={randomBytes(32).toString('hex')}
      images={Object.fromEntries(view.categories.map((item) => [item.id, artwork(item.image_path) ?? '']))} /> :
      <p className="notice">Online bookings are currently closed for this event.</p>}
  </div>;
}
