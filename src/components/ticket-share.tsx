'use client';

import { Share2 } from 'lucide-react';
import { useState } from 'react';
import { CopyButton } from './ui';

export function TicketShare({ path, serial }: { path: string; serial: string }) {
  const [feedback, setFeedback] = useState('');
  const ticketUrl = () => new URL(path, window.location.origin).href;
  async function share() {
    try {
      if (navigator.share) await navigator.share({ title: 'Brindavan Resto ticket ' + serial, url: ticketUrl() });
      else window.location.href = 'https://wa.me/?text=' + encodeURIComponent('Brindavan Resto ticket ' + serial + ' ' + ticketUrl());
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'AbortError') setFeedback('Sharing unavailable. Copy the ticket link to share it.');
    }
  }
  return <><CopyButton value={path} text="Copy ticket link" />
    <button type="button" className="button secondary" onClick={share}><Share2 size={16} /> Share ticket</button>
    <button type="button" className="button secondary" onClick={() => {
      window.location.href = 'https://wa.me/?text=' + encodeURIComponent('Brindavan Resto ticket ' + serial + ' ' + ticketUrl());
    }}>Share on WhatsApp</button>
    {feedback && <p role="status" className="notice">{feedback}</p>}</>;
}
