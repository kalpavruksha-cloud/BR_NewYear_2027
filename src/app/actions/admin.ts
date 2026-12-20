'use server';

import { randomUUID } from 'node:crypto';
import type { PostgrestSingleResponse } from '@supabase/supabase-js';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireStaff } from '@/lib/auth';
import { eventStates, isUuid, roles, type Result } from '@/lib/domain';
import { actionError } from '@/lib/errors';
import { serviceClient } from '@/lib/supabase';
import { deleteUpload, formFile, MAX_IMAGE, uploadImage } from '@/lib/uploads';
import { checked, dateInput, eventSaveIssue, eventSlugFromName, formInteger, formText, formUrl, limited, paise } from '@/lib/validation';

const slugInput = z.string().max(100).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const prefixInput = z.string().regex(/^BR-[A-Z0-9]{2,16}$/);
const rowText = z.string().trim().max(4000).nullable();
const sectionRows = z.array(z.object({
  title: z.string().trim().min(1).max(200), label: z.string().trim().max(120).nullable(), description: rowText,
  kind: z.enum(['highlight', 'entertainment', 'schedule', 'faq']), display_order: z.number().int(),
})).max(200);
const dish = z.object({ name: z.string().trim().min(1).max(160), description: rowText, display_order: z.number().int() });
const menuRows = z.array(dish.extend({ items: z.array(dish).max(100) })).max(50);
type Bucket = 'event-artwork' | 'payment-qr';
type Upload = { bucket: Bucket; path: string };
const txt = (form: FormData, key: string, max: number) => limited(formText(form, key), max) || null;

function optionalEventSlug(form: FormData) {
  const value = formText(form, 'slug');
  if (!value) return undefined;
  const slug = slugInput.safeParse(value);
  if (!slug.success) throw new Error('Enter lowercase letters, numbers and hyphens for the URL slug, or leave it blank.');
  return slug.data;
}

async function saveWithEventSlug(name: string, slug: string | undefined,
  save: (candidate: string) => PromiseLike<PostgrestSingleResponse<string>>,
) {
  const base = slug ?? eventSlugFromName(name);
  let result = await save(base);
  if (result.error?.code === '23505' && result.error.message.includes('"events_slug_key"')) {
    if (slug) throw new Error('Choose a different URL slug. Another event already uses this one.');
    const suffix = '-' + randomUUID().slice(0, 8);
    result = await save(base.slice(0, 100 - suffix.length).replace(/-$/, '') + suffix);
  }
  if (result.error) throw result.error;
  return result.data;
}

async function attach(form: FormData, name: string, folder: string, uploads: Upload[], bucket: Bucket = 'event-artwork') {
  const file = formFile(form, name);
  if (!file) return undefined;
  const path = await uploadImage(bucket, folder, file);
  uploads.push({ bucket, path });
  return path;
}

async function cleanup(uploads: Upload[], error: unknown) {
  // A lost PostgREST response can follow a commit. Only clean up definitive errors.
  const problem = error as { code?: string };
  if (error instanceof Error || (problem.code && problem.code !== '57014')) {
    await Promise.allSettled(uploads.map(({ bucket, path }) => deleteUpload(bucket, path)));
  }
}

export async function saveEvent(id: string | null, _previous: Result, form: FormData): Promise<Result> {
  const { db } = await requireStaff('event_write');
  const uploads: Upload[] = [];
  let saved: string;
  try {
    const slug = optionalEventSlug(form);
    const prefix = prefixInput.safeParse(formText(form, 'reference_prefix').toUpperCase());
    const status = z.enum(eventStates).safeParse(formText(form, 'status'));
    if (!prefix.success) throw new Error('Enter a booking reference prefix such as BR-EVENT.');
    if (!status.success) throw new Error('Choose an event status.');
    const name = limited(formText(form, 'name'), 160, 1);
    const details = {
      status: status.data, description: txt(form, 'description', 10000), venue: txt(form, 'venue', 200),
      starts_at: dateInput(formText(form, 'starts_at')), ends_at: dateInput(formText(form, 'ends_at')), entry_opens_at: dateInput(formText(form, 'entry_opens_at')),
      booking_opens_at: dateInput(formText(form, 'booking_opens_at')), booking_closes_at: dateInput(formText(form, 'booking_closes_at')),
      capacity: formInteger(form, 'capacity', 1, 100000, true), terms: txt(form, 'terms', 12000),
    };
    const issue = eventSaveIssue(details);
    if (issue) return { error: issue };
    const sections = sectionRows.safeParse(JSON.parse(formText(form, 'sections') || '[]'));
    const menu = menuRows.safeParse(JSON.parse(formText(form, 'menu') || '[]'));
    if (!sections.success || !menu.success) throw new Error('Add a title or name to each section, menu group and dish.');
    const current = id ? await db.from('events').select('gallery_paths,slug').eq('id', id).single() : null;
    if (current?.error) throw current.error;
    const existing = (current?.data?.gallery_paths ?? []) as string[];
    const removed = new Set(form.getAll('remove_gallery').map(String));
    const gallery = existing.filter((image) => !removed.has(image));
    const patch = {
      ...details, name, reference_prefix: prefix.data, address: txt(form, 'address', 600),
      contact_phone: txt(form, 'contact_phone', 35), maps_url: formUrl(formText(form, 'maps_url')),
      cancellation_policy: txt(form, 'cancellation_policy', 6000),
      refund_policy: txt(form, 'refund_policy', 6000), children_policy: txt(form, 'children_policy', 4000), parking_info: txt(form, 'parking_info', 4000),
      require_guest_breakdown: checked(form, 'require_guest_breakdown'), allow_corrections: checked(form, 'allow_corrections'),
      release_on_cancel: checked(form, 'release_on_cancel'), gallery_paths: gallery,
      banner_path: await attach(form, 'banner', 'events', uploads) ?? (checked(form, 'remove_banner') ? null : undefined),
      logo_path: await attach(form, 'logo', 'events', uploads) ?? (checked(form, 'remove_logo') ? null : undefined),
    };
    const galleryImage = await attach(form, 'gallery', 'gallery', uploads);
    if (galleryImage) gallery.push(galleryImage);
    if (gallery.length > 24) throw new Error('Remove a gallery image before adding another. The limit is 24.');
    saved = await saveWithEventSlug(name, slug ?? current?.data?.slug, (candidate) =>
      db.rpc('save_event', { event_key: id, patch: { ...patch, slug: candidate }, sections: sections.data, menu: menu.data }),
    );
  } catch (error) {
    await cleanup(uploads, error);
    return { error: actionError(error, 'Event could not be saved. Check the required publication fields and date order.') };
  }
  revalidatePath('/events');
  redirect('/admin/events/' + saved + '?saved=1');
}

export async function duplicateEvent(id: string, _previous: Result, form: FormData): Promise<Result> {
  const { db } = await requireStaff('event_write');
  let saved: string;
  try {
    const slug = optionalEventSlug(form);
    const name = limited(formText(form, 'name'), 160, 1);
    const prefix = prefixInput.safeParse(formText(form, 'reference_prefix').toUpperCase());
    if (!prefix.success) throw new Error('Enter a booking reference prefix such as BR-EVENT.');
    saved = await saveWithEventSlug(name, slug, (candidate) =>
      db.rpc('duplicate_event', { event_key: id, new_name: name, new_slug: candidate, new_prefix: prefix.data }),
    );
  } catch (error) {
    return { error: actionError(error) };
  }
  redirect('/admin/events/' + saved + '?saved=1');
}

export async function removeEvent(id: string, change: 'delete' | 'archive' | 'restore', _previous: Result, form: FormData): Promise<Result> {
  const { db } = await requireStaff('event_remove');
  if (!isUuid(id)) return { error: actionError(new Error('INVALID_REQUEST')) };
  if (change === 'delete' && !checked(form, 'confirmed')) return { error: 'Confirm that you want to delete this event.' };
  const result = change === 'delete'
    ? await db.rpc('delete_event', { event_key: id })
    : await db.rpc('set_event_archived', { event_key: id, archive: change === 'archive' });
  if (result.error) return { error: actionError(result.error) };
  revalidatePath('/admin/events');
  revalidatePath('/admin/bookings/new');
  revalidatePath('/events');
  revalidatePath('/');
  redirect('/admin/events?saved=1');
}

export async function setGuestListVisibility(id: string, remove: boolean): Promise<Result> {
  const { db } = await requireStaff('bookings_manage');
  if (!isUuid(id)) return { error: actionError(new Error('INVALID_REQUEST')) };
  const { error } = await db.rpc('set_guest_list_visibility', { booking_key: id, remove_from_list: remove });
  if (error) return { error: actionError(error) };
  revalidatePath('/admin/bookings');
  revalidatePath('/admin/bookings/' + id);
  redirect('/admin/bookings?saved=1');
}

export async function saveCategory(eventId: string, id: string | null, _previous: Result, form: FormData): Promise<Result> {
  const { db } = await requireStaff('event_write');
  const uploads: Upload[] = [];
  let saved: string;
  try {
    const offer = formText(form, 'offer_paise');
    const patch = {
      name: limited(formText(form, 'name'), 120, 1), description: txt(form, 'description', 4000),
      inclusions: limited(formText(form, 'inclusions'), 5000).split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
      price_paise: paise(formText(form, 'price_paise')), offer_paise: offer ? paise(offer) : null,
      offer_starts_at: dateInput(formText(form, 'offer_starts_at')), offer_ends_at: dateInput(formText(form, 'offer_ends_at')),
      guests_per_ticket: formInteger(form, 'guests_per_ticket', 1, 100, false),
      adults_per_ticket: formInteger(form, 'adults_per_ticket', 0, 100, false),
      children_per_ticket: formInteger(form, 'children_per_ticket', 0, 100, false),
      inventory_limit: formInteger(form, 'inventory_limit', 1, 100000, true),
      max_per_booking: formInteger(form, 'max_per_booking', 1, 100, false),
      display_order: formInteger(form, 'display_order', -10000, 10000, false), active: checked(form, 'active'),
      image_path: await attach(form, 'image', 'categories', uploads) ?? (checked(form, 'remove_image') ? null : undefined),
    };
    const result = await db.rpc('save_category', { event_key: eventId, category_key: id, patch });
    if (result.error) throw result.error;
    saved = result.data;
  } catch (error) { await cleanup(uploads, error); return { error: actionError(error) }; }
  redirect('/admin/ticket-categories?event=' + eventId + '&category=' + saved + '&saved=1');
}

export async function removeTicketCategory(eventId: string, categoryId: string, _previous: Result, form: FormData): Promise<Result> {
  const { db, profile, managementSchema } = await requireStaff('event_remove');
  if (!isUuid(eventId) || !isUuid(categoryId)) return { error: actionError(new Error('INVALID_REQUEST')) };
  if (!checked(form, 'confirmed')) return { error: 'Confirm that you want to remove this category.' };
  if (managementSchema) {
    const { error } = await db.rpc('remove_ticket_category', { event_key: eventId, category_key: categoryId });
    if (error) return { error: actionError(error) };
  } else {
    const { data, error } = await serviceClient().from('ticket_categories').delete().eq('event_id', eventId).eq('id', categoryId).select('id').maybeSingle();
    if (error?.code === '23503') return { error: 'This category has bookings. Turn off new bookings in its settings to stop selling it.' };
    if (error) return { error: actionError(error) };
    if (data) await auditManagementChange(profile.user_id, 'category.deleted', categoryId, eventId);
  }
  revalidatePath('/admin/bookings/new');
  revalidatePath('/admin/complimentary');
  revalidatePath('/events/[slug]', 'page');
  revalidatePath('/book/[slug]', 'page');
  redirect('/admin/ticket-categories?event=' + eventId + '&saved=1');
}

export async function deleteCustomerRecord(id: string, search: string, _previous: Result, form: FormData): Promise<Result> {
  const { db, profile, managementSchema } = await requireStaff('reports_private');
  if (profile.role !== 'super_admin') return { error: actionError(new Error('FORBIDDEN')) };
  if (!isUuid(id)) return { error: actionError(new Error('INVALID_REQUEST')) };
  if (!checked(form, 'confirmed')) return { error: 'Confirm that you want to delete this customer record.' };
  if (managementSchema) {
    const { error } = await db.rpc('delete_customer_record', { customer_key: id });
    if (error) return { error: actionError(error) };
  } else {
    const { data, error } = await serviceClient().from('customers').delete().eq('id', id).select('id').maybeSingle();
    if (error?.code === '23503') return { error: 'This customer has bookings. The database update is required to delete the contact record.' };
    if (error) return { error: actionError(error) };
    if (data) await auditManagementChange(profile.user_id, 'customer.deleted', id);
  }
  revalidatePath('/admin/reports');
  const query = new URLSearchParams({ saved: '1' });
  if (search) query.set('q', search.slice(0, 100));
  redirect('/admin/customers?' + query);
}

async function auditManagementChange(actorId: string, action: string, targetId: string, eventId: string | null = null, details = {}) {
  const { error } = await serviceClient().from('activity_logs').insert({
    actor_id: actorId, event_id: eventId, action, target_id: targetId, details,
  });
  if (error) console.error('Unable to audit management change', error.code);
}

export async function saveSettings(area: 'organisation' | 'payment', _previous: Result, form: FormData): Promise<Result> {
  const { db } = await requireStaff('settings_write');
  const uploads: Upload[] = [];
  try {
    let patch;
    if (area === 'organisation') {
      const socials = ['Instagram', 'Facebook', 'YouTube'].flatMap((name) => {
        const url = formUrl(formText(form, name));
        return url ? [[name, url]] : [];
      });
      patch = {
        name: limited(formText(form, 'name'), 120, 1), group_name: limited(formText(form, 'group_name'), 120),
        address: txt(form, 'address', 600), contact_phone: txt(form, 'contact_phone', 35), alternate_phone: txt(form, 'alternate_phone', 35),
        maps_url: formUrl(formText(form, 'maps_url')), footer_text: txt(form, 'footer_text', 3000), social_links: Object.fromEntries(socials),
        primary_color: formText(form, 'primary_color'), accent_color: formText(form, 'accent_color'),
        logo_path: await attach(form, 'logo', 'brand', uploads) ?? (checked(form, 'remove_logo') ? null : undefined),
      };
    } else {
      const upiId = txt(form, 'upi_id', 120);
      if (upiId && !/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/.test(upiId)) {
        throw new Error('Enter a valid UPI ID in the form name@bank.');
      }
      patch = {
        upi_id: upiId, display_name: txt(form, 'display_name', 120), instructions: txt(form, 'instructions', 6000),
        online_enabled: checked(form, 'online_enabled'), deep_link_enabled: checked(form, 'deep_link_enabled'),
        reservation_minutes: formInteger(form, 'reservation_minutes', 2, 120, false),
        review_hold_minutes: formInteger(form, 'review_hold_minutes', 0, 1440, false),
        screenshot_limit_bytes: Math.min(MAX_IMAGE, Number(formInteger(form, 'limit_kib', 64, 3072, false)) * 1024),
        qr_path: await attach(form, 'qr', 'restaurant', uploads, 'payment-qr') ?? (checked(form, 'remove_qr') ? null : undefined),
      };
    }
    const result = await db.rpc('save_settings', { area, patch });
    if (result.error) throw result.error;
  } catch (error) { await cleanup(uploads, error); return { error: actionError(error, 'Settings could not be saved. Please try again.') }; }
  revalidatePath('/admin/settings');
  revalidatePath('/admin/payment-settings');
  if (area === 'payment') revalidatePath('/admin/bookings/new');
  revalidatePath('/');
  return { success: 'Settings saved.' };
}

export async function paymentDecision(id: string, _previous: Result, form: FormData): Promise<Result> {
  const { db, profile } = await requireStaff('payments_review');
  const decision = formText(form, 'decision');
  let bookingId: string | undefined;
  try {
    const result = await db.rpc('review_payment', {
      submission_key: id, decision, amount_paise: decision === 'verified' ? paise(formText(form, 'amount')) : null,
      independently_verified: checked(form, 'verified'), accept_exception: checked(form, 'exception'),
      note: txt(form, 'note', 2000), received_time: dateInput(formText(form, 'received_time')),
    });
    if (result.error) throw result.error;
    if (decision === 'verified' && profile.role === 'super_admin' && isUuid(result.data?.booking_id ?? '')) {
      bookingId = result.data.booking_id;
    }
  } catch (error) { return { error: actionError(error) }; }
  revalidatePath('/admin/payments');
  if (bookingId) {
    revalidatePath('/admin/bookings');
    redirect('/admin/bookings/' + bookingId);
  }
  return { success: decision === 'verified' ? 'Payment verified and ticket issued.' : 'Payment decision recorded.' };
}

export async function addPaymentNote(id: string, _previous: Result, form: FormData): Promise<Result> {
  const { db } = await requireStaff('payments_review');
  try {
    const { error } = await db.rpc('payment_note', { booking_key: id, note_text: limited(formText(form, 'note'), 2000, 1) });
    if (error) throw error;
    revalidatePath('/admin/payments');
    return { success: 'Internal note added.' };
  } catch (error) { return { error: actionError(error) }; }
}

export async function recordExceptionReceipt(id: string, _previous: Result, form: FormData): Promise<Result> {
  const { db } = await requireStaff('finance_manage');
  let bookingId: string;
  try {
    const result = await db.rpc('record_exception_receipt', {
      submission_key: id, actual_paise: paise(formText(form, 'amount')), independently_verified: checked(form, 'verified'),
      reason_text: limited(formText(form, 'reason'), 2000, 3), received_time: dateInput(formText(form, 'received_time')),
    });
    if (result.error) throw result.error;
    bookingId = result.data;
  } catch (error) { return { error: actionError(error) }; }
  revalidatePath('/admin/payments');
  redirect('/admin/bookings/' + bookingId);
}

export async function cancelBooking(id: string, _previous: Result, form: FormData): Promise<Result> {
  const { db } = await requireStaff('finance_manage');
  const result = await db.rpc('cancel_booking', { booking_key: id, reason: formText(form, 'reason') });
  if (result.error) return { error: actionError(result.error) };
  revalidatePath('/admin/bookings/' + id);
  return { success: 'Booking cancelled.' };
}

export async function recordRefund(id: string, _previous: Result, form: FormData): Promise<Result> {
  const { db } = await requireStaff('finance_manage');
  try {
    const { error } = await db.rpc('record_refund', {
      booking_key: id, refund_paise: paise(formText(form, 'amount')), reference_text: limited(formText(form, 'reference'), 180, 1),
      reason_text: limited(formText(form, 'reason'), 2000, 3), refund_date: dateInput(formText(form, 'refunded_at')),
    });
    if (error) throw error;
    revalidatePath('/admin/bookings/' + id);
    return { success: 'Manual refund recorded.' };
  } catch (error) { return { error: actionError(error) }; }
}

export async function saveStaff(id: string | null, _previous: Result, form: FormData): Promise<Result> {
  const { db } = await requireStaff('staff_manage');
  let created: string | undefined;
  try {
    const role = z.enum(roles).safeParse(formText(form, 'role'));
    const name = limited(formText(form, 'name'), 120, 1);
    if (!role.success) throw new Error('Choose a staff role.');
    if (!id) {
      const email = z.email().max(254).safeParse(formText(form, 'email').toLowerCase());
      const password = String(form.get('password') ?? '');
      if (!email.success || password.length < 12 || password.length > 128) throw new Error('Enter a valid staff email and a unique password of at least 12 characters.');
      const result = await serviceClient().auth.admin.createUser({ email: email.data, password, email_confirm: true });
      if (result.error || !result.data.user) return { error: 'Staff account could not be created. Check whether the email is already registered.' };
      created = result.data.user.id;
      id = created;
    }
    if (!isUuid(id)) throw new Error('INVALID_REQUEST');
    const { error } = await db.rpc('save_staff', {
      staff_key: id, staff_name: name, staff_role: role.data, enabled: checked(form, 'active'),
    });
    if (error) {
      if (created && error.code && error.code !== '57014') await serviceClient().auth.admin.deleteUser(created);
      throw error;
    }
  } catch (error) { return { error: actionError(error) }; }
  revalidatePath('/admin/staff');
  return { success: created ? 'Staff account created.' : 'Staff access updated.' };
}

export async function updateStaffSignIn(id: string, field: 'email' | 'password', _previous: Result, form: FormData): Promise<Result> {
  const { db, profile, managementSchema } = await requireStaff('staff_manage');
  if (!isUuid(id) || (field !== 'email' && field !== 'password')) return { error: actionError(new Error('INVALID_REQUEST')) };
  if (id === profile.user_id && field === 'password') return { error: 'Use Change password to update your own password.' };

  const account = await db.from('staff_profiles').select('user_id').eq('user_id', id).maybeSingle();
  if (account.error || !account.data) return { error: 'This staff account could not be found.' };

  let update: { email: string; email_confirm: true } | { password: string };
  if (field === 'email') {
    const email = z.email().max(254).safeParse(formText(form, 'email').toLowerCase());
    if (!email.success) return { error: 'Enter a valid staff sign-in email.' };
    update = { email: email.data, email_confirm: true };
  } else {
    const password = String(form.get('password') ?? '');
    if (password.length < 12 || password.length > 128 || password !== form.get('confirmation')) {
      return { error: 'Enter matching passwords of at least 12 characters.' };
    }
    update = { password };
  }

  const { error } = await serviceClient().auth.admin.updateUserById(id, update);
  if (error) {
    if (error.code === 'email_exists' || error.code === 'user_already_exists') return { error: 'That email belongs to another account.' };
    return { error: field === 'email' ? 'The sign-in email could not be updated.' : 'The password could not be reset. Try a different password.' };
  }

  if (managementSchema) {
    const audit = await db.rpc('audit_staff_sign_in_change', { staff_key: id, changed_field: field });
    if (audit.error) console.error('Unable to audit staff sign-in change', audit.error.code);
  } else {
    await auditManagementChange(profile.user_id, 'staff.sign_in_updated', id, null, { field });
  }
  revalidatePath('/admin/staff');
  return { success: field === 'email' ? 'Sign-in email updated.' : 'Password reset.' };
}
