'use server';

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
  return error ? { error: actionError(error, 'Admission could not be recorded. Check the ticket before retrying.') } : { entry: data };
}
