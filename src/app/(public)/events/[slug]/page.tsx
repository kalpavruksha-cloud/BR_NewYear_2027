import { notFound } from 'next/navigation';
import { getCatalog, getEvent } from '@/lib/public-data';
import { EventDetails } from '@/components/event-details';

export async function generateMetadata({ params }: PageProps<'/events/[slug]'>) {
  const event = await getEvent((await params).slug);
  return { title: event?.event.name ?? 'Event' };
}

export default async function EventPage({ params }: PageProps<'/events/[slug]'>) {
  const { slug } = await params;
  const [view, { organisation }] = await Promise.all([getEvent(slug), getCatalog()]);
  if (!view) notFound();
  return <EventDetails view={view} organisation={organisation} />;
}
