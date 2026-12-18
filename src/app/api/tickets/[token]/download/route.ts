import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { imageFallback, isToken, restaurantLogo } from '@/lib/domain';
import { getTicket } from '@/lib/public-data';
import { rateLimit, serviceClient } from '@/lib/supabase';
import { renderTicket } from '@/lib/ticket-render';

export const runtime = 'nodejs';
export const maxDuration = 60;

async function artworkImage(object: string | null) {
  if (!object) return undefined;
  const result = await serviceClient().storage.from('event-artwork').download(object);
  return result.error ? undefined : new Uint8Array(await result.data.arrayBuffer());
}

export async function GET(request: Request, { params }: RouteContext<'/api/tickets/[token]/download'>) {
  const { token } = await params;
  const format = new URL(request.url).searchParams.get('format') || 'pdf';
  if (!isToken(token) || (format !== 'png' && format !== 'pdf' && format !== 'print')) return new Response(null, { status: 404 });
  try {
    await rateLimit('ticket-download', 30, 900);
    const ticket = await getTicket(token);
    if (!ticket?.valid) return new Response('This ticket is unavailable for download.', { status: 404 });
    const [banner, logo] = await Promise.all([
      artworkImage(ticket.event.banner_path), artworkImage(ticket.event.logo_path || ticket.organisation.logo_path),
    ]);
    const [defaultArt, defaultLogo] = await Promise.all([
      banner ? undefined : readFile(path.join(process.cwd(), 'public', imageFallback.slice(1))).catch(() => undefined),
      logo ? undefined : readFile(path.join(process.cwd(), 'public', restaurantLogo.slice(1))),
    ]);
    const bytes = await renderTicket(ticket, format, { banner: banner ?? defaultArt, logo: logo ?? defaultLogo });
    return new Response(new Uint8Array(bytes), { headers: {
      'Content-Type': format === 'png' ? 'image/png' : 'application/pdf',
      'Content-Disposition': (format === 'print' ? 'inline' : 'attachment') + '; filename="' + ticket.serial
        + (format === 'print' ? '-print.pdf' : '.' + format) + '"',
      'Cache-Control': 'private, no-store',
    } });
  } catch (error) {
    if (error instanceof Error && error.message === 'RATE_LIMIT') return new Response('Try the download again in a few minutes.', { status: 429 });
    console.error('Ticket document could not be generated', error instanceof Error ? error.name : 'storage error');
    return new Response('The ticket file could not be generated. Try again.', { status: 503 });
  }
}
