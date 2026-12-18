'use client';

import { MessageCircle } from 'lucide-react';
import { CopyButton } from '@/components/ui';
import { bookingWhatsAppHref } from '@/lib/domain';

export function ShareWithGuest({ path, bookingMobile, message, type }: {
  path: string; bookingMobile: string; message: string; type: 'reservation' | 'ticket';
}) {
  const canSend = /^[6-9]\d{9}$/.test(bookingMobile);
  function openWhatsApp() {
    const url = new URL(path, window.location.origin);
    window.open(bookingWhatsAppHref(bookingMobile, message + '\n' + url.href), '_blank', 'noopener,noreferrer');
  }

  return <div className="stack gap-2">
    {canSend && <p className="tiny muted">WhatsApp to +91 {bookingMobile}</p>}
    <div className="inline">
      {canSend && <button type="button" className="button" onClick={openWhatsApp}><MessageCircle size={18} /> Send on WhatsApp</button>}
      <CopyButton value={path} text={type === 'reservation' ? 'Copy private link' : 'Copy ticket link'} />
    </div>
  </div>;
}
