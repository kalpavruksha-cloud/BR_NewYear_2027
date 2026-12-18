import { getStaff } from '@/lib/auth';
import { serviceClient, sessionClient } from '@/lib/supabase';

export async function GET() {
  if (!await getStaff()) return new Response(null, { status: 401 });
  const db = await sessionClient();
  const permission = await db.rpc('has_permission', { needed: 'settings_write' });
  if (!permission.data || permission.error) return new Response(null, { status: 403 });
  const settings = await db.from('payment_settings').select('qr_path').eq('id', true).single();
  if (settings.error || !settings.data.qr_path) return new Response(null, { status: 404 });
  const image = await serviceClient().storage.from('payment-qr').download(settings.data.qr_path);
  if (image.error || !['image/png', 'image/jpeg', 'image/webp'].includes(image.data.type)) {
    return new Response(null, { status: 404 });
  }
  return new Response(image.data, { headers: {
    'Content-Type': image.data.type,
    'Content-Disposition': 'inline',
    'Cache-Control': 'private, no-store',
  } });
}
