/* eslint-disable @next/next/no-img-element -- ImageResponse requires native img elements with embedded raster data */
import { ImageResponse } from 'next/og';
import { PDFDocument } from 'pdf-lib';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { dateTime, ticketHeadline, type Ticket } from './domain';
import { entryQrText } from './entry';

type Format = 'png' | 'pdf' | 'print';
type TicketArtwork = { banner?: Uint8Array; logo?: Uint8Array };
type Line = { text: string; heading?: boolean };
const paper = '#fcf8ec';
const ink = '#163128';

function wrapped(text: string, width: number) {
  return text.split(/\r?\n/).flatMap((line) => {
    const words = line.trim().split(/\s+/u).flatMap((word) => {
      const chars = Array.from(word);
      return Array.from({ length: Math.max(1, Math.ceil(chars.length / width)) }, (_, index) =>
        chars.slice(index * width, (index + 1) * width).join(''));
    });
    const lines = [''];
    for (const word of words) {
      const last = lines.length - 1;
      const candidate = lines[last] ? lines[last] + ' ' + word : word;
      if (Array.from(candidate).length > width) lines.push(word);
      else lines[last] = candidate;
    }
    return lines;
  });
}

async function raster(input: Uint8Array | undefined, width: number, height: number, logo = false) {
  if (!input) return undefined;
  const image = sharp(input, { limitInputPixels: 18_000_000 }).resize(width, height, {
    fit: logo ? 'contain' : 'cover', background: '#00000000',
  });
  const bytes = logo ? await image.png().toBuffer() : await image.jpeg({ quality: 84 }).toBuffer();
  return (logo ? 'data:image/png;base64,' : 'data:image/jpeg;base64,') + bytes.toString('base64');
}

async function renderCover(ticket: Ticket, physical: boolean, art: TicketArtwork) {
  const width = physical ? 1440 : 840;
  const eventLines = wrapped(ticketHeadline(ticket.event), physical ? 40 : 28);
  const titleSize = eventLines.length > 3 ? 33 : 44;
  const bannerHeight = Math.max(physical ? 224 : 276, 166 + Math.ceil(eventLines.length * titleSize * 1.18));
  const qr = await QRCode.toDataURL(entryQrText(ticket.entry_token), { width: 320, margin: 4, errorCorrectionLevel: 'M' });
  const banner = await raster(art.banner, width, bannerHeight);
  const logo = await raster(art.logo, 196, 97, true);
  const phone = ticket.event.contact_phone || ticket.organisation.contact_phone;
  const customerLines = wrapped(ticket.customer, physical ? 46 : 35);
  const infoLines = [
    'Booking ' + ticket.reference + '  ·  ' + ticket.guest_count + ' permitted guests',
    'Event begins ' + dateTime(ticket.event.starts_at),
    'Event closes ' + dateTime(ticket.event.ends_at),
    'Venue ' + (ticket.event.venue ?? ''),
    ...(ticket.items.length <= 4 ? ticket.items.map((item) => item.quantity + ' × ' + item.name) : ['See the booking details for all pass quantities.']),
    ...(phone ? ['Booking assistance ' + phone] : []),
  ].flatMap((line) => wrapped(line, physical ? 62 : 53));
  const qrCallout = 'Present at entry · ' + dateTime(ticket.event.entry_opens_at);
  const qrSize = physical ? 245 : 274;
  const metadataWidth = physical ? 920 : 720;
  const metadataHeight = 104 + customerLines.length * 41 + infoLines.length * 34;
  const height = physical ? Math.max(725, bannerHeight + metadataHeight + 62)
    : Math.max(1120, bannerHeight + metadataHeight + qrSize + 122);
  const image = new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', width, height, backgroundColor: paper, color: ink }}>
      <div style={{ display: 'flex', flexDirection: 'column', position: 'relative', height: bannerHeight, flexShrink: 0, padding: physical ? '27px 48px' : '27px 42px', backgroundColor: ticket.organisation.primary_color, color: paper, justifyContent: 'center' }}>
        {banner && <img src={banner} width={width} height={bannerHeight} style={{ position: 'absolute', left: 0, top: 0 }} alt="" />}
        {banner && <div style={{ position: 'absolute', left: 0, top: 0, width, height: bannerHeight, backgroundColor: 'rgba(10,33,25,.56)' }} />}
        <div style={{ position: 'absolute', left: 0, bottom: 0, width, height: 4, backgroundColor: '#b18c49' }} />
        <div style={{ display: 'flex', alignItems: 'center', fontSize: 23, color: ticket.organisation.accent_color, fontWeight: 700 }}>
          {logo ? <img src={logo} width={196} height={97} alt={ticket.organisation.name} /> : ticket.organisation.name}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 9, fontSize: titleSize, fontWeight: 700, lineHeight: 1.15 }}>
          {eventLines.map((line, i) => <div key={i} style={{ display: 'flex' }}>{line}</div>)}
        </div>
      </div>
      <div style={{ display: 'flex', flexGrow: 1, flexDirection: physical ? 'row' : 'column', alignItems: physical ? 'stretch' : 'center', padding: physical ? '26px 40px' : '24px 36px', gap: physical ? 25 : 17 }}>
        <div style={{ display: 'flex', flexDirection: 'column', width: metadataWidth, padding: '10px 14px', gap: 7, fontSize: 22 }}>
          <div style={{ display: 'flex', fontSize: 19, letterSpacing: 1, color: '#425c4e' }}>{ticket.serial}</div>
          <div style={{ display: 'flex', flexDirection: 'column', fontSize: 34, fontWeight: 700, marginBottom: 2, lineHeight: 1.07 }}>
            {customerLines.map((line, index) => <div key={index} style={{ display: 'flex' }}>{line}</div>)}
          </div>
          <div style={{ display: 'flex', fontSize: 19, color: '#2b5d42' }}>{ticket.source === 'complimentary' ? 'Complimentary pass' : 'Payment verified'}</div>
          {infoLines.map((line, index) => <div key={index} style={{ display: 'flex' }}>{line}</div>)}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', gap: 8, flexGrow: physical ? 1 : 0 }}>
          <img src={qr} width={qrSize} height={qrSize} alt="Entry QR" />
          <div style={{ display: 'flex', maxWidth: 365, textAlign: 'center', fontSize: 17 }}>{qrCallout}</div>
        </div>
      </div>
    </div>, { width, height },
  );
  return { bytes: new Uint8Array(await image.arrayBuffer()), height };
}

function extraLines(ticket: Ticket): Line[] {
  return [
    { text: 'Passes and entry information', heading: true },
    ...ticket.items.flatMap((item) => wrapped(item.quantity + ' × ' + item.name + ' · ' + item.quantity * item.guests_per_ticket + ' guests'
      + (item.inclusions.length ? ' · ' + item.inclusions.join(' · ') : ''), 52).map((text) => ({ text }))),
    ...((ticket.event.address && wrapped(ticket.event.address, 52).map((text) => ({ text }))) || []),
    { text: 'Present your entry QR at the venue.' },
    ...(ticket.terms ? [{ text: 'Event terms', heading: true }, ...wrapped(ticket.terms, 52).map((text) => ({ text }))] : []),
  ];
}

async function renderDetails(serial: string, rows: Line[]) {
  const width = 840;
  const height = 124 + rows.length * 34;
  const image = new ImageResponse(
    <div style={{ backgroundColor: paper, color: ink, display: 'flex', flexDirection: 'column', padding: '32px 48px', width, height }}>
      <div style={{ display: 'flex', color: '#4a6456', fontSize: 21, fontWeight: 700, marginBottom: 18 }}>{serial}</div>
      {rows.map((row, index) => <div key={index} style={{
        display: 'flex', minHeight: 34, fontSize: row.heading ? 26 : 22, fontWeight: row.heading ? 700 : 400,
      }}>{row.text || ' '}</div>)}
    </div>, { width, height },
  );
  return { bytes: new Uint8Array(await image.arrayBuffer()), height };
}

export async function renderTicket(ticket: Ticket, format: Format, art: TicketArtwork = {}) {
  const physical = format === 'print';
  const cover = await renderCover(ticket, physical, art);
  const lines = extraLines(ticket);
  const details: Awaited<ReturnType<typeof renderDetails>>[] = [];
  for (let index = 0; index < lines.length; index += 30) {
    details.push(await renderDetails(ticket.serial, lines.slice(index, index + 30)));
  }
  if (format === 'png') {
    let top = cover.height;
    const parts = details.map(({ bytes, height }) => {
      const current = top;
      top += height;
      return { input: Buffer.from(bytes), left: 0, top: current };
    });
    return new Uint8Array(await sharp({
      create: { width: 840, height: top, channels: 3, background: paper },
    }).composite([{ input: Buffer.from(cover.bytes), left: 0, top: 0 }, ...parts]).png().toBuffer());
  }
  const pdf = await PDFDocument.create();
  pdf.setTitle(ticket.serial + ' | ' + ticket.organisation.name);
  const first = await pdf.embedPng(cover.bytes);
  const firstPage = pdf.addPage(physical ? [841.89, 595.28] : [595.28, 841.89]);
  const firstBox = first.scaleToFit(firstPage.getWidth() - 44, firstPage.getHeight() - 44);
  firstPage.drawImage(first, { ...firstBox, x: (firstPage.getWidth() - firstBox.width) / 2, y: (firstPage.getHeight() - firstBox.height) / 2 });
  for (const detail of details) {
    const page = pdf.addPage([595.28, 841.89]);
    const image = await pdf.embedPng(detail.bytes);
    const fitted = image.scaleToFit(page.getWidth() - 44, page.getHeight() - 44);
    page.drawImage(image, { ...fitted, x: (page.getWidth() - fitted.width) / 2, y: page.getHeight() - fitted.height - 22 });
  }
  return pdf.save();
}
