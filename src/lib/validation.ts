import { z } from 'zod';
import { bookingStates, first, httpsUrl, isUuid, paymentStates, sources, type Event, type Search } from './domain';

export function eventSlugFromName(name: string) {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-/, '')
    .slice(0, 100).replace(/-$/, '') || 'event';
}

const publicationFields = [
  ['description', 'Event description'],
  ['capacity', 'Guest capacity'],
  ['venue', 'Venue name'],
  ['entry_opens_at', 'Entry opens'],
  ['starts_at', 'Event starts'],
  ['ends_at', 'Event closes'],
  ['terms', 'Event terms and conditions'],
] as const;
const bookingWindowFields = [
  ['booking_opens_at', 'Bookings open'],
  ['booking_closes_at', 'Bookings close'],
] as const;

export function requiredEventFields(status: Event['status']) {
  if (status === 'draft') return [];
  return status === 'booking_open' ? [...publicationFields, ...bookingWindowFields] : publicationFields;
}

type EventSaveDetails = Pick<Event, 'status' | typeof publicationFields[number][0] | typeof bookingWindowFields[number][0]>;

export function eventSaveIssue(event: EventSaveDetails) {
  const missing = requiredEventFields(event.status).filter(([key]) => !event[key]).map(([, title]) => title);
  if (missing.length) return 'Enter ' + missing.join(', ') + ' for this event status. Choose Draft to save incomplete details.';

  const { starts_at: start, ends_at: end, entry_opens_at: entry, booking_opens_at: bookingStart, booking_closes_at: bookingEnd } = event;
  if (start && end && Date.parse(end) <= Date.parse(start)) return 'Set Event closes to a date and time after Event starts.';
  if (entry && start && Date.parse(entry) > Date.parse(start)) return 'Set Entry opens at or before Event starts.';
  if (bookingStart && bookingEnd && Date.parse(bookingEnd) <= Date.parse(bookingStart)) return 'Set Bookings close to a date and time after Bookings open.';
  if (bookingEnd && end && Date.parse(bookingEnd) > Date.parse(end)) return 'Set Bookings close at or before Event closes.';
}

export function normaliseMobile(value: string) {
  return value.replace(/[\s()-]/g, '').replace(/^(?:\+91|0091)(?=[6-9]\d{9}$)/, '');
}

const mobile = z.string().max(30).transform(normaliseMobile).pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a valid Indian mobile number.'));
const clean = z.string().trim().max(2000).refine((value) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value), 'Remove unsupported characters.');
const optionalCount = z.number().int().min(0).max(100000).nullable();

export const checkoutSchema = z.object({
  name: clean.pipe(z.string().min(2, 'Enter the customer’s full name.').max(120)),
  mobile,
  whatsapp: z.union([z.literal(''), mobile]).optional(),
  email: z.union([z.literal(''), z.email().max(254)]).optional(),
  requirements: clean.optional(),
  adults: optionalCount.optional(),
  children: optionalCount.optional(),
  items: z.array(z.object({ category_id: z.uuid(), quantity: z.number().int().min(1).max(100) })).min(1, 'Select at least one ticket.').max(30),
  expected_paise: z.number().int().min(0).max(300000000000),
  terms_accepted: z.boolean().optional(),
  terms_version: z.string().length(64).nullable().optional(),
  mode: z.enum(['cash', 'upi', 'other']).optional(),
  utr: z.string().max(35).optional(),
  independently_verified: z.boolean().optional(),
  received_paise: z.number().int().min(0).max(300000000000).optional(),
});

export function paise(value: string, amountLabel = 'an amount') {
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value.trim())) throw new Error('Enter ' + amountLabel + ' in rupees with up to two decimal places.');
  const [whole, fraction = ''] = value.trim().split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export const toUtr = (value: string) => value.trim().toUpperCase();
export const validUtr = (value: string) => /^[A-Z0-9]{6,35}$/.test(value);
export const formText = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
export const checked = (form: FormData, name: string) => form.get(name) === 'on';
export function limited(value: string, max: number, min = 0) {
  if (value.length < min || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    throw new Error(min ? 'Check the required fields and their lengths.' : 'A field exceeds its allowed length or contains unsupported characters.');
  }
  return value;
}

export function formInteger(form: FormData, name: string, min: number, max: number, optional: false): number;
export function formInteger(form: FormData, name: string, min: number, max: number, optional: boolean): number | null;
export function formInteger(form: FormData, name: string, min: number, max: number, optional: boolean): number | null {
  const entry = formText(form, name);
  if (!entry && optional) return null;
  if (!/^-?\d+$/.test(entry) || Number(entry) < min || Number(entry) > max) throw new Error('Check the number entered for ' + name.replaceAll('_', ' ') + '.');
  return Number(entry);
}

export function dateInput(value: string) {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error('Enter a valid date and time in IST.');
  if (!Number.isFinite(Date.parse(value + '+05:30'))) throw new Error('Enter a valid date and time in IST.');
  return value + ':00+05:30';
}

export function categoryBookingDetails(form: FormData) {
  const price = paise(formText(form, 'price_paise'), 'the regular price');
  if (price < 1 || price > 100_000_000) throw new Error('Enter a regular price between ₹0.01 and ₹10,00,000.');

  const offer = formText(form, 'offer_paise');
  const offerPrice = offer ? paise(offer, 'the offer price') : null;
  if (offerPrice !== null && (offerPrice < 1 || offerPrice >= price)) {
    throw new Error('Enter an offer price above ₹0 and below the regular price, or leave it blank.');
  }
  const offerStart = dateInput(formText(form, 'offer_starts_at'));
  const offerEnd = dateInput(formText(form, 'offer_ends_at'));
  if (offerStart && offerEnd && Date.parse(offerEnd) <= Date.parse(offerStart)) {
    throw new Error('Set Offer ends to a time after Offer starts.');
  }

  const guests = formInteger(form, 'guests_per_ticket', 1, 100, false);
  const adults = formInteger(form, 'adults_per_ticket', 0, 100, true) ?? 0;
  const children = formInteger(form, 'children_per_ticket', 0, 100, true) ?? 0;
  if (adults + children > guests) throw new Error('Set the adult and child minimums so their total fits within Guests per ticket.');

  return {
    price_paise: price, offer_paise: offerPrice, offer_starts_at: offerStart, offer_ends_at: offerEnd,
    guests_per_ticket: guests, adults_per_ticket: adults, children_per_ticket: children,
  };
}

export function formUrl(value: string) {
  if (!value) return null;
  const safe = httpsUrl(limited(value, 1500));
  if (!safe) throw new Error('Use a valid HTTPS link.');
  return safe;
}

function day(value: string, end = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const start = new Date(value + 'T00:00:00+05:30');
  if (!Number.isFinite(start.getTime())) return undefined;
  return new Date(start.getTime() + (end ? 86400000 : 0)).toISOString();
}

export function queryFilters(search: Search) {
  const f = (key: string) => first(search[key]).trim();
  const event = f('event');
  const category = f('category');
  const q = f('q').slice(0, 100);
  const phone = normaliseMobile(q);
  return {
    event: isUuid(event) ? event : undefined, category: isUuid(category) ? category : undefined,
    from: day(f('from')), to: day(f('to'), true), q: /^[6-9]\d{9}$/.test(phone) ? phone : q || undefined,
    source: sources.find((value) => value === f('source')),
    payment: paymentStates.find((value) => value === f('payment')),
    status: bookingStates.find((value) => value === f('status')),
  };
}
