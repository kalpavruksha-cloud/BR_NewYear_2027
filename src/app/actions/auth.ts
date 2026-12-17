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
  const { db } = await requireStaff();
  const password = String(form.get('password') ?? '');
  if (password.length < 12 || password.length > 128 || password !== form.get('confirmation')) {
    return { error: 'Enter matching passwords of at least 12 characters.' };
  }
  const result = await db.auth.updateUser({ password });
  return result.error ? { error: 'Your password could not be changed. Sign in again or ask your administrator.' } :
    { success: 'Password updated.' };
}
