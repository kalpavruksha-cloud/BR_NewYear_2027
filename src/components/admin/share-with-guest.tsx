'use client';

import { Download, MessageCircle } from 'lucide-react';
import { ShareTicketPdf } from '@/components/ticket-share';
import { CopyButton } from '@/components/ui';
import { bookingWhatsAppHref, ticketWhatsAppMessage } from '@/lib/domain';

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
  function openWhatsApp() {
    const origin = window.location.origin;
    const text = pdf ? ticketWhatsAppMessage(message, path, pdf.path, origin) : message + '\n' + new URL(path, origin).href;
    window.open(bookingWhatsAppHref(bookingMobile, text), '_blank', 'noopener,noreferrer');
  }

  return <div className="stack gap-2">
    {canSend && <p className="tiny muted">WhatsApp to +91 {bookingMobile}</p>}
    <div className="inline">
      {canSend && <button type="button" className="button" onClick={openWhatsApp}><MessageCircle size={18} /> {actions[type].send}</button>}
      <CopyButton value={path} text={actions[type].copy} />
      {pdf && <>
        <a className="button secondary" href={pdf.path}><Download size={16} /> Download PDF</a>
        <ShareTicketPdf path={pdf.path} serial={pdf.serial} />
      </>}
    </div>
  </div>;
}
