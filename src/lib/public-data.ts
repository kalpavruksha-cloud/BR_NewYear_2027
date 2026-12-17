import 'server-only';
import { cache } from 'react';
import { blankOrganisation, isReference, isToken, type EventSummary, type EventView, type Organisation, type PublicBooking, type Ticket } from './domain';
import { databaseConfigured, serviceClient } from './supabase';

export const getCatalog = cache(async (): Promise<{ organisation: Organisation; events: EventSummary[] }> => {
  if (!databaseConfigured()) return { organisation: blankOrganisation, events: [] };
  const { data, error } = await serviceClient().rpc('catalog');
  if (error) throw new Error('Event catalog temporarily unavailable.');
  return data;
});

export const getEvent = cache(async (slug: string): Promise<EventView | null> => {
  if (!databaseConfigured() || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 100) return null;
  const { data, error } = await serviceClient().rpc('published_event', { event_slug: slug });
  if (error) throw new Error('Event information temporarily unavailable.');
  return data;
});

export async function getBooking(reference: string, token: string): Promise<PublicBooking | null> {
  if (!databaseConfigured() || !isReference(reference) || !isToken(token)) return null;
  const { data, error } = await serviceClient().rpc('booking_lookup', { booking_ref: reference, access_token: token });
  if (error) throw new Error('Booking lookup temporarily unavailable.');
  return data;
}

export async function getTicket(token: string): Promise<Ticket | null> {
  if (!databaseConfigured() || !isToken(token)) return null;
  const { data, error } = await serviceClient().rpc('share_ticket', { token });
  if (error) throw new Error('Ticket lookup temporarily unavailable.');
  return data;
}
