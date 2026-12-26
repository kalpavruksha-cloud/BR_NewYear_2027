import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { unzipSync, strFromU8 } from 'fflate';
import { RGBLuminanceSource, HybridBinarizer, BinaryBitmap, QRCodeReader } from '@zxing/library';
import { csv, excel } from '../src/lib/reports';
import { blankOrganisation, bookingWhatsAppHref, guestLink, reservationLink, statusLink, ticketDownloadPath, ticketHeadline, ticketWhatsAppMessage, type Ticket } from '../src/lib/domain';
import { entryCode, entryQrText } from '../src/lib/entry';
import { checkoutSchema, eventSaveIssue, eventSlugFromName, normaliseMobile, paise, queryFilters } from '../src/lib/validation';
import { renderTicket } from '../src/lib/ticket-render';

test('exact paise, Indian mobiles and inclusive IST report dates', () => {
  assert.equal(paise('1900.07'),190007);
  assert.throws(() => paise('20.009'));
  assert.equal(normaliseMobile('+91 (98765) 43210'),'9876543210');
  const range = queryFilters({ from: '2027-01-01', to: '2027-01-02' });
  assert.equal(range.from,'2026-12-31T18:30:00.000Z');
  assert.equal(range.to,'2027-01-02T18:30:00.000Z');
  assert.equal(checkoutSchema.safeParse({ name: 'Test customer', mobile:'0000000000' }).success,false);
});

test('exports preserve text without executing spreadsheet formulas', () => {
  const string = ' =HYPERLINK("test")';
  assert.ok(csv(['customer'], [{ customer:string }]).includes("' =HYPERLINK"));
  const sheet = strFromU8(unzipSync(excel(['customer','amount_inr'], [{ customer:string + '<&',amount_inr:99.09 }]))['xl/worksheets/sheet1.xml']);
  assert.match(sheet, /inlineStr/);
  assert.match(sheet, /&lt;&amp;/);
  assert.match(sheet, /<v>99\.09<\/v>/);
  assert.doesNotMatch(sheet, /<f>/);
});

test('event names produce valid URL slugs, including punctuation, accents and non-Latin names', () => {
  assert.equal(eventSlugFromName(" New Year’s Dinner & Dance 2027! "), 'new-years-dinner-dance-2027');
  assert.equal(eventSlugFromName('Café Brindavan'), 'cafe-brindavan');
  assert.equal(eventSlugFromName('ಹೊಸ ವರ್ಷ'), 'event');
  const longSlug = eventSlugFromName('A'.repeat(99) + ' dinner');
  assert.equal(longSlug, 'a'.repeat(99));
});

test('event save validation identifies the missing publication details and allows an incomplete draft', () => {
  const event = {
    description: null, venue: 'Fixture venue', capacity: 10, terms: 'Present your ticket at entry.',
    entry_opens_at: '2027-01-10T22:00:00+05:30', starts_at: '2027-01-10T22:00:00+05:30',
    ends_at: '2027-01-11T01:00:00+05:30', booking_opens_at: null, booking_closes_at: null,
  };
  assert.match(eventSaveIssue({ ...event, status: 'published' }) ?? '', /Enter Event description/);
  assert.equal(eventSaveIssue({ ...event, status: 'draft', venue: null, terms: null }), undefined);
  assert.equal(eventSaveIssue({ ...event, status: 'published', description: 'Test booking event.' }), undefined);
  assert.match(eventSaveIssue({ ...event, status: 'booking_open', description: 'Test booking event.' }) ?? '', /Bookings open, Bookings close/);
  assert.match(eventSaveIssue({ ...event, status: 'draft', ends_at: '2027-01-10T01:00:00+05:30' }) ?? '', /Event closes.*after Event starts/);
  assert.match(eventSaveIssue({ ...event, status: 'draft', entry_opens_at: '2027-01-11T00:00:00+05:30' }) ?? '', /Entry opens.*before Event starts/);
  assert.match(eventSaveIssue({ ...event, status: 'draft', booking_opens_at: event.starts_at, booking_closes_at: event.starts_at }) ?? '', /Bookings close.*after Bookings open/);
  assert.match(eventSaveIssue({ ...event, status: 'draft', booking_closes_at: '2027-01-11T02:00:00+05:30' }) ?? '', /Bookings close.*before Event closes/);
});

const guestOrigin = 'https://brindavanresto.kalpavrukshawealth.com';

test('the booking WhatsApp message uses the restaurant domain and preserves the private link', () => {
  const reference = 'BR-NY27-000001';
  const token = '8e'.repeat(32);
  const payment = guestLink(reservationLink(reference, token));
  const message = 'Your booking is ready\n' + payment;
  const link = new URL(bookingWhatsAppHref(normaliseMobile('+91 98765 43210'), message));
  assert.equal(link.origin, 'https://wa.me');
  assert.equal(link.pathname, '/919876543210');
  assert.equal(link.searchParams.get('text'), message);
  assert.equal(payment, guestOrigin + '/payment/' + reference + '?token=' + token);
  assert.equal(guestLink(statusLink(reference, token)), guestOrigin + '/booking-status?reference=' + reference + '&token=' + token);
});

test('the WhatsApp ticket page and direct PDF links both use the restaurant domain', () => {
  const token = '8e'.repeat(32);
  const path = '/ticket/' + token;
  const pdf = ticketDownloadPath(token);
  const message = ticketWhatsAppMessage('Your tickets are ready.', path, pdf);
  const url = new URL(bookingWhatsAppHref('9876543210', message));
  assert.equal(url.pathname, '/919876543210');
  assert.equal(url.searchParams.get('text'), [
    'Your tickets are ready.', 'View ticket\n' + guestOrigin + path,
    'Download ticket PDF\n' + guestOrigin + '/api/tickets/' + token + '/download?format=pdf',
  ].join('\n\n'));
});

const ticket: Ticket = {
  valid:true, source:'online', serial:'T-BR-NY27-000001', reference:'BR-NY27-000001', customer:'Development Test Guest',
  guest_count:2, entry_token:'8e'.repeat(32), created_at:'2026-12-10T13:00:00Z', terms:'Development terms. Present this pass at entry.',
  organisation: blankOrganisation,
  event: {
    id:'event', name:'The Last Affair 2027 | Brindavan Resto', status:'published', slug:'the-last-affair-2027', description:null, banner_path:null, gallery_paths:[], logo_path:null,
    starts_at:'2026-12-31T13:30:00Z', ends_at:'2026-12-31T20:30:00Z', entry_opens_at:'2026-12-31T12:30:00Z',
    venue:'Development Venue', address:'Development address', maps_url:null, contact_phone:null, capacity:10, reference_prefix:'BR-NY27',
    booking_opens_at:null,booking_closes_at:null,terms:null,cancellation_policy:null,refund_policy:null,children_policy:null,parking_info:null,
    require_guest_breakdown:false,allow_corrections:true,release_on_cancel:false,
  },
  items:[{ category_id:'category', quantity:1, name:'Development pass', description:null, inclusions:[], guests_per_ticket:2,
    adults_per_ticket:2, children_per_ticket:0, regular_paise:100000, unit_paise:100000 }],
};

test('digital PNG and PDF render, physical PDF is landscape and the rendered QR contains only the entry token', { timeout: 90000 }, async () => {
  assert.equal(ticketHeadline(ticket.event), 'The Last Affair 2027-the new year’s eve celebration | Brindavan Resto');
  assert.equal(ticketHeadline({ slug: 'development', name: 'Development Celebration' }), 'Development Celebration');
  const banner = await readFile('public/evening-at-brindavan.webp');
  const logo = await readFile('public/brindavan.png');
  const png = await renderTicket(ticket,'png',{banner, logo});
  const image = sharp(png);
  const meta = await image.metadata();
  assert.equal(meta.format,'png');
  assert.equal(meta.width,840);
  assert.ok((meta.height ?? 0)>1120);
  const {data,info} = await image.greyscale().raw().toBuffer({resolveWithObject:true});
  const QRImage = new RGBLuminanceSource(new Uint8ClampedArray(data),info.width,info.height);
  const read = new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(QRImage))).getText();
  assert.equal(read,entryQrText(ticket.entry_token));
  assert.equal(entryCode(read),ticket.entry_token);
  assert.equal(entryCode('upi://pay?pa=test@example'),null);
  const [pdf, physical] = await Promise.all([
    renderTicket(ticket,'pdf',{banner, logo}).then((bytes) => PDFDocument.load(bytes)),
    renderTicket(ticket,'print',{banner, logo}).then((bytes) => PDFDocument.load(bytes)),
  ]);
  assert.ok(pdf.getPage(0).getHeight()>pdf.getPage(0).getWidth());
  assert.ok(physical.getPage(0).getWidth()>physical.getPage(0).getHeight());
  assert.ok(physical.getPageCount()>=2);
});
