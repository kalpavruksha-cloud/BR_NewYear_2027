export const roles = ['super_admin', 'admin', 'event_manager', 'booking_staff', 'payment_verifier', 'entry_staff'] as const;
export type Role = typeof roles[number];
export const isAdmin = (role: Role) => role === 'super_admin' || role === 'admin';
export const bookingRoles: readonly Role[] = ['event_manager', 'booking_staff'];
export const canOperateBookings = (role: Role) => isAdmin(role) || bookingRoles.includes(role);
export const eventStates = ['draft', 'published', 'booking_open', 'booking_closed', 'sold_out', 'completed', 'cancelled'] as const;
export const bookingStates = ['payment_pending', 'under_verification', 'confirmed', 'payment_rejected', 'expired', 'cancelled'] as const;
export const paymentStates = ['payment_pending', 'under_verification', 'verified', 'rejected', 'refunded'] as const;
export const sources = ['online', 'counter', 'complimentary'] as const;
export type Source = typeof sources[number];
export type Search = Record<string, string | string[] | undefined>;
export type Result = { error?: string; success?: string };
export type Staff = { user_id: string; display_name: string; role: Role; active: boolean };
export type Organisation = {
  name: string; group_name: string; logo_path: string | null; primary_color: string; accent_color: string;
  contact_phone: string | null; alternate_phone: string | null; address: string | null;
  maps_url: string | null; social_links: Record<string, string>; footer_text: string | null;
};
export type EventSummary = {
  id: string; slug: string; name: string; description: string | null; banner_path: string | null;
  starts_at: string | null; ends_at: string | null; venue: string | null; status: typeof eventStates[number];
};
export type Event = EventSummary & {
  reference_prefix: string; logo_path: string | null; gallery_paths: string[]; entry_opens_at: string | null;
  address: string | null; maps_url: string | null; contact_phone: string | null; capacity: number | null;
  booking_opens_at: string | null; booking_closes_at: string | null; terms: string | null; cancellation_policy: string | null;
  refund_policy: string | null; children_policy: string | null; parking_info: string | null;
  require_guest_breakdown: boolean; allow_corrections: boolean; release_on_cancel: boolean; archived_at?: string | null;
};
export type Section = { kind: 'highlight' | 'entertainment' | 'schedule' | 'faq'; title: string; description: string | null; label: string | null; display_order: number };
export type MenuItem = { name: string; description: string | null; display_order: number };
export type MenuGroup = MenuItem & { items: MenuItem[] };
export type Category = {
  id: string; event_id: string; name: string; description: string | null; inclusions: string[]; image_path: string | null;
  price_paise: number; offer_paise: number | null; offer_starts_at: string | null; offer_ends_at: string | null;
  guests_per_ticket: number; adults_per_ticket: number; children_per_ticket: number; inventory_limit: number | null;
  max_per_booking: number; active: boolean; display_order: number; available: number; current_paise: number;
};
export type EventView = {
  event: Event; terms_version: string | null; sections: Section[]; menu: MenuGroup[]; categories: Category[];
  available_guests: number; accepting: boolean; online_enabled: boolean; read_at: string;
  staff_reservations?: { ready: boolean; hold_minutes: number };
};
export type Line = Pick<Category, 'name' | 'description' | 'inclusions' | 'guests_per_ticket' | 'adults_per_ticket' | 'children_per_ticket'> &
 { category_id: string; quantity: number; unit_paise: number; regular_paise: number };
export type PaymentSettings = {
  qr_path: string | null; upi_id: string | null; display_name: string | null; instructions: string | null;
  online_enabled: boolean; reservation_minutes: number; review_hold_minutes: number;
  screenshot_limit_bytes: number; deep_link_enabled: boolean;
};
export type PublicBooking = {
  id: string; reference: string; name: string; guests: number; subtotal_paise: number; total_paise: number;
  status: typeof bookingStates[number]; payment_status: typeof paymentStates[number]; expires_at: string;
  message: string | null; needs_exception: boolean; items: Line[]; can_submit: boolean;
  event: Pick<Event,'name' | 'slug' | 'starts_at' | 'ends_at' | 'venue' | 'contact_phone' | 'banner_path' | 'logo_path'>;
  ticket_token: string | null; staff_reservation: boolean; terms_accepted: boolean;
  terms: string | null; terms_version: string | null;
  payment: { upi_id: string | null; display_name: string; instructions: string | null; qr_path: string | null; deep_link_enabled: boolean; screenshot_limit_bytes: number };
};
export type Ticket = {
  event: Event; organisation: Organisation; serial: string; reference: string; customer: string; guest_count: number;
  source: Source; created_at: string; entry_token: string; items: Line[]; valid: boolean; terms: string | null;
};
export type Entry = {
  id: string; serial: string; customer: string; event: string; permitted: number; admitted: number; remaining: number;
  departed: number; inside: number;
  payment: typeof paymentStates[number]; source: Source; result: 'valid' | 'partial' | 'invalid'; reason: string | null;
  categories: string; history: { time: string; guests: number; direction: 'entry' | 'exit'; reason: string | null; staff: string }[];
};

export const blankOrganisation: Organisation = {
  name: 'Brindavan Resto', group_name: 'Kalpavruksha Group', logo_path: null, primary_color: '#103a2d', accent_color: '#e3bd7a',
  contact_phone: null, alternate_phone: null, address: null, maps_url: null, social_links: {}, footer_text: null,
};

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 });
export const money = (paise: number) => inr.format(paise / 100);
const kolkata = 'Asia/Kolkata';
export const dateLabel = (date: string | null | undefined) => date
  ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: kolkata }).format(new Date(date)) : 'To be announced';
export const timeLabel = (date: string | null | undefined) => date
  ? new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: kolkata }).format(new Date(date)) : 'To be announced';
export const dateTime = (date: string | null | undefined) => date ? dateLabel(date) + ', ' + timeLabel(date) + ' IST' : 'To be announced';
export const label = (value: string) => value.replaceAll('_', ' ').replace(/(^|\s)\p{L}/gu, (initial) => initial.toUpperCase());
export const guestListStatus = (value: string) =>
  value === 'payment_pending' ? 'On hold' : value === 'under_verification' ? 'Payment to verify' : label(value);
export const reservationLink = (reference: string, token: string) => '/payment/' + encodeURIComponent(reference) + '?token=' + encodeURIComponent(token);
export const statusLink = (reference: string, token: string) => '/booking-status?' + new URLSearchParams({ reference, token });
export const guestLink = (path: string) => new URL(path, 'https://brindavanresto.kalpavrukshawealth.com').href;
export const bookingWhatsAppHref = (bookingMobile: string, text: string) =>
  'https://wa.me/91' + bookingMobile + '?' + new URLSearchParams({ text });
export const ticketHeadline = (event: Pick<Event, 'slug' | 'name'>) => event.slug === 'the-last-affair-2027'
  ? 'The Last Affair 2027-the new year’s eve celebration | Brindavan Resto'
  : event.name;
export const ticketDownloadPath = (token: string, format: 'pdf' | 'png' | 'print' = 'pdf') =>
  '/api/tickets/' + encodeURIComponent(token) + '/download?format=' + format;
export function ticketWhatsAppMessage(message: string, path: string, pdfPath: string) {
  return message + '\n\nView ticket\n' + guestLink(path)
    + '\n\nDownload ticket PDF\n' + guestLink(pdfPath);
}
export const isToken = (value: string) => /^[0-9a-f]{64}$/.test(value);
export const isReference = (value: string) => /^BR-[A-Z0-9]{2,16}-[0-9]{6,19}$/.test(value);
export const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export const first = (value: string | string[] | undefined) => typeof value === 'string' ? value : '';
export const imageFallback = '/evening-at-brindavan.webp';
export const restaurantLogo = '/brindavan.png';

export function httpsUrl(value: string | null | undefined) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    return undefined;
  }
}

export function localDateTime(date: string | null | undefined) {
  if (!date) return '';
  return new Date(new Date(date).getTime() + 330 * 60000).toISOString().slice(0, 16);
}
