import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { authConfigured, sessionClient } from './supabase';
import type { Role, Staff } from './domain';

export const roleName: Record<Role, string> = {
  super_admin: 'Super Admin', admin: 'Admin', event_manager: 'Event manager', booking_staff: 'Booking agent',
  payment_verifier: 'Payment verification staff', entry_staff: 'Entry staff',
};
const roleHomes: Record<Role, string> = {
  super_admin: '/admin/bookings', admin: '/admin/bookings', event_manager: '/admin/bookings', booking_staff: '/admin/bookings/new',
  payment_verifier: '/admin/payments', entry_staff: '/entry',
};
export const staffHome = (role: Role) => roleHomes[role];

let retryManagementSchemaAt = 0;

const getStaffContext = cache(async () => {
  if (!authConfigured()) return null;
  const db = await sessionClient();
  const { data: auth, error: authError } = await db.auth.getUser();
  if (authError || !auth.user) return null;
  if (Date.now() >= retryManagementSchemaAt) {
    const { data, error } = await db.rpc('staff_access');
    if (error?.code !== 'PGRST202') {
      const access = data as (Staff & { permissions: string[] }) | null;
      if (error || !access?.active || access.user_id !== auth.user.id) return null;
      const { permissions, ...profile } = access;
      return { db, profile, permissions };
    }
    // Vercel and Supabase can be released separately. Retry only the schema check, never cache staff access.
    retryManagementSchemaAt = Date.now() + 60_000;
  }

  const result = await db.from('staff_profiles').select('user_id,display_name,role,active').eq('user_id', auth.user.id).maybeSingle();
  const profile = result.data as Staff | null;
  return profile?.active ? { db, profile, permissions: null } : null;
});

export async function getStaff() {
  return (await getStaffContext())?.profile ?? null;
}

export async function requireStaff(permission?: string) {
  const context = await getStaffContext();
  if (!context) redirect('/admin/login');
  const { profile, db, permissions } = context;
  if (permission) {
    const allowed = permissions ? permissions.includes(permission) : (await db.rpc('has_permission', { needed: permission })).data === true;
    if (!allowed) redirect(staffHome(profile.role));
  }
  return { profile, db, managementSchema: permissions !== null };
}
