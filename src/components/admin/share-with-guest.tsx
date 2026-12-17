'use client';

import { MessageCircle } from 'lucide-react';
import { CopyButton } from '@/components/ui';

export function ShareWithGuest({ path, mobile, message, type }: {
  path: string; mobile: string; message: string; type: 'reservation' | 'ticket';
}) {
  function openWhatsApp() {
    const url = new URL(path, window.location.origin);
    const query = new URLSearchParams({ text: message + '\n' + url.href });
    window.open('https://wa.me/91' + mobile + '?' + query, '_blank', 'noopener,noreferrer');
  }

  return <div className="inline">
    {/^[6-9]\d{9}$/.test(mobile) &&
      <button type="button" className="button" onClick={openWhatsApp}><MessageCircle size={18} /> Share on WhatsApp</button>}
    <CopyButton value={path} text={type === 'reservation' ? 'Copy private link' : 'Copy ticket link'} />
  </div>;
}
