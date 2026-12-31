'use server';

import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/lib/auth';
import { actionError } from '@/lib/errors';
import { entryCode } from '@/lib/entry';
import { isUuid, type Entry } from '@/lib/domain';

export async function lookupEntry(value: string): Promise<{ entry?: Entry; error?: string }> {
  const { db } = await requireStaff('entry_scan');
  const code = entryCode(value);
  if (!code) return { error: 'Enter a valid ticket serial or scan a Brindavan entry QR.' };
  const { data, error } = await db.rpc('entry_lookup', { lookup_code: code });
  if (error) return { error: actionError(error, 'Ticket could not be verified. Try again.') };
  return data ? { entry: data } : { error: 'Ticket not found.' };
}

export async function checkIn(id: string, guests: number, request: string, reason?: string): Promise<{ entry?: Entry; error?: string }> {
  const { db } = await requireStaff(reason === undefined ? 'entry_scan' : 'entry_correct');
  if (!isUuid(id) || !isUuid(request) || !Number.isInteger(guests) || guests === 0 || Math.abs(guests) > 100000) return { error: 'Enter a valid number of guests.' };
  if (reason !== undefined && (reason.trim().length < 3 || reason.length > 2000)) return { error: 'Enter a reason for the correction.' };
  const { data, error } = await db.rpc('admit_guests', {
    ticket_key: id, guest_delta: guests, request_key: request, correction_reason: reason ?? null,
  });
  if (error?.code === '23514' && error.message.includes('tickets_departed_within_admitted')) {
    return { error: 'The admitted count must cover guests whose exits were already recorded.' };
  }
  if (error) return { error: actionError(error, 'Admission could not be recorded. Check the ticket before retrying.') };
  revalidatePath('/entry');
  return { entry: data };
}

export async function checkOut(id: string, guests: number, request: string): Promise<{ entry?: Entry; error?: string }> {
  const { db } = await requireStaff('entry_scan');
  if (!isUuid(id) || !isUuid(request) || !Number.isInteger(guests) || guests < 1 || guests > 100000) return { error: 'Enter a valid number of guests.' };
  const { data, error } = await db.rpc('depart_guests', { ticket_key: id, guest_count: guests, request_key: request });
  if (error) return { error: actionError(error, 'Exit could not be recorded. Check the ticket before retrying.') };
  revalidatePath('/entry');
  return { entry: data };
}
