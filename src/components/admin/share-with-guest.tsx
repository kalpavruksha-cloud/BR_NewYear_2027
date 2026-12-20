import { Download, MessageCircle } from 'lucide-react';
import { ShareTicketPdf } from '@/components/ticket-share';
import { CopyButton } from '@/components/ui';
import { bookingWhatsAppHref, guestLink, ticketWhatsAppMessage } from '@/lib/domain';

const actions = {
  payment: { send: 'Send payment link on WhatsApp', copy: 'Copy payment link' },
  reservation: { send: 'Send booking link on WhatsApp', copy: 'Copy private link' },
  ticket: { send: 'Send ticket and PDF link', copy: 'Copy ticket link' },
};

export function ShareWithGuest({ path, bookingMobile, message, type, pdf }: {
  path: string; bookingMobile: string; message: string; type: keyof typeof actions;
  pdf?: { path: string; serial: string };
}) {
  const canSend = /^[6-9]\d{9}$/.test(bookingMobile);
  const url = guestLink(path);
  const text = pdf ? ticketWhatsAppMessage(message, path, pdf.path) : message + '\n' + url;

  return <div className="stack gap-2">
    {canSend && <p className="tiny muted">WhatsApp to +91 {bookingMobile}</p>}
    <div className="inline">
      {canSend && <a className="button" href={bookingWhatsAppHref(bookingMobile, text)} target="_blank" rel="noopener noreferrer">
        <MessageCircle size={18} /> {actions[type].send}</a>}
      <CopyButton value={url} text={actions[type].copy} />
      {pdf && <>
        <a className="button secondary" href={guestLink(pdf.path)}><Download size={16} /> Download PDF</a>
        <ShareTicketPdf path={pdf.path} serial={pdf.serial} />
      </>}
    </div>
  </div>;
}
