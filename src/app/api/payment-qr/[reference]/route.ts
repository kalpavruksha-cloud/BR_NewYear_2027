import { getBooking } from '@/lib/public-data';
import { rateLimit, serviceClient } from '@/lib/supabase';

export async function GET(request: Request, { params }: RouteContext<'/api/payment-qr/[reference]'>) {
  const search = new URL(request.url).searchParams;
  const reference = (await params).reference.toUpperCase();
  try {
    await rateLimit('qr-read', 70, 900);
    const booking = await getBooking(reference, search.get('token') ?? '');
    if (!booking?.can_submit || !booking.payment.qr_path || booking.needs_exception || booking.status === 'expired'
      || (booking.staff_reservation && !booking.terms_accepted)) {
      return new Response(null, { status: 404 });
    }
    const response = await serviceClient().storage.from('payment-qr').download(booking.payment.qr_path);
    if (response.error) return new Response(null, { status: 404 });
    const type = response.data.type;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(type)) return new Response(null, { status: 404 });
    const filename = 'restaurant-upi-qr.' + (type === 'image/jpeg' ? 'jpg' : type.slice(6));
    return new Response(response.data, { headers: {
      'Content-Type': type, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': (search.has('download') ? 'attachment' : 'inline') + '; filename="' + filename + '"',
    } });
  } catch {
    return new Response(null, { status: 503 });
  }
}
