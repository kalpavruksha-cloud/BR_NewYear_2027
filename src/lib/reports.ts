import { strToU8, zipSync } from 'fflate';

const bookingColumns = ['reference','event','customer','mobile','source','booking_status','payment_status','guests','amount_inr','ticket','booked_at','categories'];
const paymentColumns = ['reference','event','mode','transaction_reference','amount_inr','staff','verified_at'];
export const reports = {
  register: ['Complete booking register', true, bookingColumns],
  confirmed: ['Confirmed bookings', true, bookingColumns],
  pending: ['Pending payments', true, bookingColumns],
  rejected: ['Rejected payments', true, bookingColumns],
  daily: ['Daily ticket sales', false, ['date','event','bookings','tickets','guests']],
  revenue: ['Revenue collections', true, paymentColumns],
  cash: ['Cash collections', true, paymentColumns],
  upi: ['UPI collections', true, paymentColumns],
  categories: ['Ticket category performance', false, ['event','category','tickets','guests']],
  staff_sales: ['Staff-wise ticket sales', false, ['staff','event','bookings','tickets','guests']],
  complimentary: ['Complimentary passes', false, ['event','reference','ticket','guests','status','staff']],
  cancelled: ['Cancelled bookings', true, bookingColumns],
  refunds: ['Refunds', true, ['reference','event','refund_reference','amount_inr','reason','staff','refunded_at']],
  attendance: ['Event attendance', false, ['event','ticket','reference','guest_change','admitted_total','staff','reason','admitted_at']],
  remaining: ['Remaining guest entries', false, ['event','ticket','reference','permitted','admitted','remaining']],
  customers: ['Customer contact records', true, ['customer','mobile','whatsapp','email','bookings','latest_booking']],
} as const;

export type ReportId = keyof typeof reports;
export type Cell = string | number | boolean | null | undefined;
export type ReportRow = Record<string, Cell>;
export const reportTitle = (key: string) => key === 'amount_inr' ? 'Amount (INR)' : key.replaceAll('_', ' ').replace(/^./, (value) => value.toUpperCase());

function csvValue(value: Cell) {
  const text = String(value ?? '');
  const unsafe = typeof value === 'string' && (/^[\s\uFEFF]*[=+\-@]/u.test(text) || /^[\r\n\t]/.test(text));
  return '"' + (unsafe ? "'" : '') + text.replaceAll('"', '""') + '"';
}

export function csv(columns: readonly string[], rows: ReportRow[]) {
  return '\uFEFF' + [columns.map((key) => csvValue(reportTitle(key))).join(','),
    ...rows.map((row) => columns.map((key) => csvValue(row[key])).join(','))].join('\r\n') + '\r\n';
}

function xmlText(value: Cell) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function excel(columns: readonly string[], rows: ReportRow[]) {
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const rels = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const sheetRows = [columns.map(reportTitle), ...rows.map((row) => columns.map((key) => row[key]))].map((cells, index) =>
    '<row r="' + (index + 1) + '">' + cells.map((cell) => typeof cell === 'number' && Number.isFinite(cell)
      ? '<c t="n"><v>' + cell + '</v></c>'
      : '<c t="inlineStr"><is><t xml:space="preserve">' + xmlText(cell) + '</t></is></c>').join('') + '</row>',
  ).join('');
  return zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '</Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="' + rels + '"><Relationship Id="rId1" Type="' + rel + '/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8('<workbook xmlns="' + ns + '" xmlns:r="' + rel + '"><sheets><sheet name="Report" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships xmlns="' + rels + '"><Relationship Id="rId1" Type="' + rel + '/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet xmlns="' + ns + '"><sheetData>' + sheetRows + '</sheetData></worksheet>'),
  }, { level: 5 });
}
