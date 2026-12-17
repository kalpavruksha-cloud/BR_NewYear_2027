import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies, headers } from 'next/headers';
import { createHmac } from 'node:crypto';

export const authConfigured = () => Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
export const databaseConfigured = () => authConfigured() && Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);

export async function sessionClient() {
  const jar = await cookies();
  const endpoint = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!endpoint || !key) throw new Error('Staff authentication requires Supabase configuration.');
  return createServerClient(endpoint, key, {
    cookieOptions: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' },
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (values) => {
        try {
          values.forEach(({ name, value, options }) => jar.set(name, value, options));
        } catch {
          // Server Components read cookies. The request proxy refreshes those sessions.
        }
      },
    },
  });
}

export function serviceClient() {
  const endpoint = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!endpoint || !key) throw new Error('The booking database is not configured.');
  return createClient(endpoint, key, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
}

export function artwork(path: string | null | undefined) {
  if (!path || !/^[a-z0-9-]+\/[0-9a-f-]+\.(jpg|png|webp)$/.test(path)) return undefined;
  const endpoint = process.env.NEXT_PUBLIC_SUPABASE_URL;
  return endpoint ? new URL('/storage/v1/object/public/event-artwork/' + path, endpoint).href : undefined;
}

export async function rateLimit(bucket: string, maximum: number, seconds: number, key?: string) {
  const secret = process.env.RATE_LIMIT_SECRET;
  if (!secret || secret.length < 32) throw new Error('RATE_CONFIG');
  const incoming = await headers();
  const ip = incoming.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()
    || incoming.get('x-forwarded-for')?.split(',').at(-1)?.trim() || 'unknown';
  const hashed = createHmac('sha256', secret).update(key ?? ip).digest('hex');
  const response = await serviceClient().rpc('consume_rate', {
    bucket_name: bucket, hashed_key: hashed, window_seconds: seconds, max_hits: maximum,
  });
  if (response.error) throw response.error;
  if (!response.data) throw new Error('RATE_LIMIT');
}
