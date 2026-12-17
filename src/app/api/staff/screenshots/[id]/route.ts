import { getStaff } from '@/lib/auth';
import { isUuid } from '@/lib/domain';
import { serviceClient, sessionClient } from '@/lib/supabase';

export async function GET(_request: Request, { params }: RouteContext<'/api/staff/screenshots/[id]'>) {
  if (!await getStaff()) return new Response(null, { status: 401 });
  const id = (await params).id;
  if (!isUuid(id)) return new Response(null, { status: 404 });
  const db = await sessionClient();
  const visible = await db.from('payment_submissions').select('screenshot_path').eq('id', id).maybeSingle();
  if (!visible.data || visible.error) return new Response(null, { status: 404 });
  const result = await serviceClient().storage.from('payment-screenshots').download(visible.data.screenshot_path);
  if (result.error || !['image/png','image/jpeg','image/webp'].includes(result.data.type)) return new Response(null, { status: 404 });
  return new Response(result.data, { headers: { 'Content-Type': result.data.type, 'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline' } });
}
