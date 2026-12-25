'use server';

import { redirect } from 'next/navigation';
import { staffHome, requireStaff } from '@/lib/auth';
import { authConfigured, sessionClient } from '@/lib/supabase';
import { formText } from '@/lib/validation';
import type { Role, Result } from '@/lib/domain';

export async function signIn(_previous: Result, form: FormData): Promise<Result> {
  if (!authConfigured()) return { error: 'Staff sign-in will be available after Supabase is configured.' };
  const email = formText(form, 'email').toLowerCase();
  const password = String(form.get('password') ?? '');
  if (!email.includes('@') || email.length > 254 || !password || password.length > 128) return { error: 'Enter your staff email and password.' };
  const db = await sessionClient();
  const result = await db.auth.signInWithPassword({ email, password });
  if (result.error || !result.data.user) return { error: 'Sign-in failed. Check your details or contact your administrator.' };
  const { data } = await db.from('staff_profiles').select('role,active').eq('user_id', result.data.user.id).maybeSingle();
  if (!data?.active) {
    await db.auth.signOut();
    return { error: 'This account does not have active staff access.' };
  }
  redirect(staffHome(data.role as Role));
}

export async function signOut() {
  if (authConfigured()) await (await sessionClient()).auth.signOut({ scope: 'local' });
  redirect('/admin/login');
}

export async function changePassword(_previous: Result, form: FormData): Promise<Result> {
  const { db, profile } = await requireStaff();
  if (profile.role === 'booking_staff') return { error: 'Ask your administrator to reset your password.' };
  const currentPassword = String(form.get('current_password') ?? '');
  const password = String(form.get('password') ?? '');
  if (!currentPassword || currentPassword.length > 128) return { error: 'Enter your current password.' };
  if (password.length < 12 || password.length > 128 || password !== form.get('confirmation')) {
    return { error: 'Enter matching passwords of at least 12 characters.' };
  }
  if (password === currentPassword) return { error: 'Choose a different new password.' };

  const { data: { user } } = await db.auth.getUser();
  if (!user?.email || user.id !== profile.user_id) return { error: 'Sign in again to change your password.' };
  const confirmed = await db.auth.signInWithPassword({ email: user.email, password: currentPassword });
  if (confirmed.error?.code === 'invalid_credentials') return { error: 'Check your current password.' };
  if (confirmed.error?.status === 429) return { error: 'Wait a few minutes before trying again.' };
  if (confirmed.error || confirmed.data.user?.id !== profile.user_id) return { error: 'Your sign-in could not be verified. Try again.' };

  const result = await db.auth.updateUser({ password, current_password: currentPassword });
  if (result.error?.code === 'same_password') return { error: 'Choose a different new password.' };
  if (result.error?.code === 'weak_password') return { error: 'Choose a stronger new password.' };
  if (result.error) return { error: 'Your password could not be changed. Try signing in again first.' };
  return { success: 'Password updated. Use the new password the next time you sign in.' };
}
