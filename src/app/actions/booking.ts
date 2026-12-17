'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/lib/auth';
import { actionError } from '@/lib/errors';
import { isReference, isToken, isUuid, reservationLink, statusLink, type Result } from '@/lib/domain';
import { checked, checkoutSchema, dateInput, formInteger, formText, paise, toUtr, validUtr } from '@/lib/validation';
import { rateLimit, serviceClient } from '@/lib/supabase';
import { getBooking } from '@/lib/public-data';
import { deleteUpload, formFile, uploadImage } from '@/lib/uploads';

function validatePayload(value: unknown) {
  const parsed = checkoutSchema.safeParse(value);
  if (!parsed.success) throw new Error('Check ' + (parsed.error.issues[0]?.path[0]?.toString().replaceAll('_', ' ') ?? 'the details') + ' and try again.');
  if (parsed.data.utr) parsed.data.utr = toUtr(parsed.data.utr);
  return parsed.data;
}

function getPayload(form: FormData) {
  const raw = formText(form, 'payload');
  if (raw.length > 12000) throw new Error('Check the selected tickets and customer details.');
  return validatePayload(JSON.parse(raw));
}

export async function reserve(slug: string, _previous: Result, form: FormData): Promise<Result> {
  let destination: string;
  try {
    const token = formText(form, 'request');
    if (!isToken(token) || !/^[a-z0-9-]{1,100}$/.test(slug)) throw new Error('INVALID_LINK');
    await rateLimit('reserve-ip', 20, 900);
    const payload = getPayload(form);
    await rateLimit('reserve-mobile', 5, 900, payload.mobile);
    const { data, error } = await serviceClient().rpc('reserve_booking', { event_slug: slug, payload, access_token: token });
    if (error) throw error;
    destination = reservationLink(data.reference, data.token);
  } catch (error) { return { error: actionError(error, 'Unable to reserve these passes. Please review the selection and try again.') }; }
  redirect(destination);
}

export async function createCounter(eventId: string, complimentary: boolean, _previous: Result, form: FormData): Promise<Result> {
  const { db } = await requireStaff(complimentary ? 'finance_manage' : 'desk_book');
  let destination: string;
  try {
    const request = formText(form, 'request');
    if (!isUuid(eventId) || !isUuid(request)) throw new Error('INVALID_REQUEST');
    const { data, error } = await db.rpc('counter_booking', {
      event_key: eventId, payload: getPayload(form), complimentary, request_key: request,
    });
    if (error) throw error;
    destination = '/admin/bookings/' + data.id;
  } catch (error) { return { error: actionError(error) }; }
  redirect(destination);
}

function collection(form: FormData) {
  const method = formText(form, 'mode');
  if (method !== 'cash' && method !== 'upi' && method !== 'other') throw new Error('INVALID_MODE');
  const utr = method === 'upi' ? toUtr(formText(form, 'utr')) : null;
  if (utr !== null && !validUtr(utr)) throw new Error('INVALID_UTR');
  if (!checked(form, 'verified')) throw new Error('VERIFY_FIRST');
  return { method, utr, received: paise(formText(form, 'received')), verified: true };
}

export async function createStaffBooking(eventId: string, request: string, _previous: Result, form: FormData): Promise<Result> {
  const { db } = await requireStaff('desk_book');
  const intent = formText(form, 'intent');
  let bookingId: string;
  try {
    if (!isUuid(eventId) || !isUuid(request) || (intent !== 'hold' && intent !== 'collected')) throw new Error('INVALID_REQUEST');
    const items = formText(form, 'items');
    if (!items || items.length > 4000) throw new Error('INVALID_SELECTION');
    const payment = intent === 'collected' ? collection(form) : null;
    const payload = validatePayload({
      name: formText(form, 'name'), mobile: formText(form, 'mobile'), whatsapp: formText(form, 'whatsapp'),
      requirements: formText(form, 'requirements'),
      adults: formInteger(form, 'adults', 0, 100000, true),
      children: formInteger(form, 'children', 0, 100000, true),
      items: JSON.parse(items), expected_paise: formInteger(form, 'expected_paise', 0, 300000000000, false),
      mode: payment?.method, utr: payment?.utr ?? undefined, received_paise: payment?.received,
      independently_verified: payment?.verified,
    });
    const result = intent === 'hold'
      ? await db.rpc('staff_reserve_booking', {
        event_key: eventId, request_key: request, payload: { ...payload, hold_until: dateInput(formText(form, 'hold_until')) },
      })
      : await db.rpc('counter_booking', { event_key: eventId, request_key: request, payload, complimentary: false });
    if (result.error) throw result.error;
    bookingId = result.data.id;
  } catch (error) { return { error: actionError(error, 'The booking could not be saved. Review the details and try again.') }; }
  revalidatePath('/admin/bookings');
  redirect('/admin/bookings/' + bookingId);
}

export async function confirmStaffHold(bookingId: string, _previous: Result, form: FormData): Promise<Result> {
  const { db } = await requireStaff('bookings_manage');
  try {
    if (!isUuid(bookingId)) throw new Error('INVALID_REQUEST');
    const payment = collection(form);
    const { error } = await db.rpc('confirm_staff_reservation', {
      booking_key: bookingId, method: payment.method, received_paise: payment.received, sent_utr: payment.utr,
      independently_verified: payment.verified, accept_exception: checked(form, 'exception'),
    });
    if (error) throw error;
  } catch (error) { return { error: actionError(error, 'The payment could not be recorded. Check the booking and try again.') }; }
  revalidatePath('/admin/bookings');
  redirect('/admin/bookings/' + bookingId);
}

const bookingContactSchema = checkoutSchema.pick({ name: true, mobile: true, whatsapp: true, email: true, requirements: true });

export async function updateBookingContact(bookingId: string, _previous: Result, form: FormData): Promise<Result> {
  const { db } = await requireStaff('bookings_manage');
  if (!isUuid(bookingId)) return { error: actionError(new Error('INVALID_REQUEST')) };
  const contact = bookingContactSchema.safeParse({
    name: formText(form, 'name'), mobile: formText(form, 'mobile'), whatsapp: formText(form, 'whatsapp'),
    email: formText(form, 'email'), requirements: formText(form, 'requirements'),
  });
  if (!contact.success) return { error: 'Check the guest details and try again.' };
  const { error } = await db.rpc('update_booking_contact', { booking_key: bookingId, contact: contact.data });
  if (error) return { error: actionError(error, 'The guest details could not be saved.') };
  revalidatePath('/admin/bookings');
  revalidatePath('/admin/bookings/' + bookingId);
  return { success: 'Guest details updated.' };
}

export async function acceptStaffTerms(reference: string, token: string, _previous: Result, form: FormData): Promise<Result> {
  try {
    if (!isReference(reference) || !isToken(token)) throw new Error('INVALID_LINK');
    const version = formText(form, 'terms_version');
    if (!checked(form, 'terms') || !isToken(version)) throw new Error('TERMS_REQUIRED');
    await rateLimit('staff-link-terms', 50, 900);
    const { error } = await serviceClient().rpc('accept_staff_reservation_terms', {
      booking_ref: reference, access_token: token, terms_version: version,
    });
    if (error) throw error;
  } catch (error) { return { error: actionError(error, 'The booking could not be opened. Try the private link again.') }; }
  revalidatePath('/payment/' + reference);
  redirect(reservationLink(reference, token));
}

export async function submitProof(reference: string, token: string, _previous: Result, form: FormData): Promise<Result> {
  try {
    await rateLimit('payment-ip', 25, 900);
    const booking = await getBooking(reference, token);
    if (!booking?.can_submit) throw new Error('SUBMISSION_CLOSED');
    if (booking.staff_reservation && !booking.terms_accepted) throw new Error('TERMS_REQUIRED');
    await rateLimit('payment-booking', 8, 3600, booking.id);
    const utr = toUtr(formText(form, 'utr'));
    if (!validUtr(utr)) throw new Error('INVALID_UTR');
    const file = formFile(form, 'screenshot');
    if (!file) throw new Error('INVALID_IMAGE');
    const path = await uploadImage('payment-screenshots', booking.id, file, booking.payment.screenshot_limit_bytes);
    const result = await serviceClient().rpc('submit_payment', {
      booking_ref: reference, access_token: token, sent_utr: utr, object_path: path,
    });
    if (result.error) {
      // Only remove an object after a definitive database rejection. A failed network response can follow a commit.
      if (result.error.code && result.error.code !== '57014') await deleteUpload('payment-screenshots', path);
      throw result.error;
    }
  } catch (error) { return { error: actionError(error, 'Payment details could not be submitted. Check your booking status before retrying.') }; }
  redirect(statusLink(reference, token));
}
