import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { authConfigured, sessionClient } from './supabase';
import type { Role, Staff } from './domain';

export const roleName: Record<Role, string> = {
  super_admin: 'Super administrator', event_manager: 'Event manager', booking_staff: 'Booking agent',
  payment_verifier: 'Payment verification staff', entry_staff: 'Entry staff',
};
const roleHomes: Record<Role, string> = {
  super_admin: '/admin/bookings', event_manager: '/admin/bookings', booking_staff: '/admin/bookings/new',
  payment_verifier: '/admin/payments', entry_staff: '/entry',
};
export const staffHome = (role: Role) => roleHomes[role];

export const getStaff = cache(async () => {
  if (!authConfigured()) return null;
  const db = await sessionClient();
  const { data: auth, error: authError } = await db.auth.getUser();
  if (authError || !auth.user) return null;
  const result = await db.from('staff_profiles').select('user_id,display_name,role,active').eq('user_id', auth.user.id).maybeSingle();
  const profile = result.data as Staff | null;
  return profile?.active ? profile : null;
});

export async function requireStaff(permission?: string) {
  const profile = await getStaff();
  if (!profile) redirect('/admin/login');
  const db = await sessionClient();
  if (permission) {
    const result = await db.rpc('has_permission', { needed: permission });
    if (result.error || !result.data) redirect(staffHome(profile.role));
  }
  return { profile, db };
}
