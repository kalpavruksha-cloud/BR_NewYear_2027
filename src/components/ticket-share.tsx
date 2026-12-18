'use client';

import { FileUp, LoaderCircle, Share2 } from 'lucide-react';
import { useState } from 'react';
import { ticketWhatsAppMessage } from '@/lib/domain';
import { CopyButton } from './ui';

export function ShareTicketPdf({ path, serial }: { path: string; serial: string }) {
  const [pdf, setPdf] = useState<File | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [feedback, setFeedback] = useState('');
  async function share() {
    if (!navigator.share || !navigator.canShare) {
      setFeedback('Download the PDF to attach it in WhatsApp.');
      return;
    }
    setFeedback('');
    setPreparing(true);
    try {
      let file = pdf;
      if (!file) {
        const response = await fetch(path);
        if (!response.ok || !response.headers.get('content-type')?.startsWith('application/pdf')) {
          setFeedback('Could not open the PDF. Try Download PDF.');
          return;
        }
        file = new File([await response.blob()], serial + '.pdf', { type: 'application/pdf' });
        setPdf(file);
      }
      if (!navigator.canShare({ files: [file] })) {
        setFeedback('Download the PDF to attach it in WhatsApp.');
        return;
      }
      await navigator.share({ title: 'Brindavan Resto ticket ' + serial, files: [file] });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotAllowedError' && !pdf) {
        setFeedback('Tap Share PDF file again to open the share menu.');
      } else if (!(error instanceof DOMException) || error.name !== 'AbortError') {
        setFeedback('Download the PDF to attach it in WhatsApp.');
      }
    } finally {
      setPreparing(false);
    }
  }
  return <>
    <button type="button" className="button secondary" disabled={preparing} onClick={share}>
      {preparing ? <LoaderCircle size={16} className="animate-spin" /> : <FileUp size={16} />}
      {preparing ? 'Preparing PDF…' : 'Share PDF file'}
    </button>
    {feedback && <p className="tiny muted basis-full" role="status">{feedback}</p>}
  </>;
}

export function TicketShare({ path, pdfPath, serial }: { path: string; pdfPath: string; serial: string }) {
  const [feedback, setFeedback] = useState('');
  const ticketUrl = () => new URL(path, window.location.origin).href;
  function shareOnWhatsApp() {
    const message = ticketWhatsAppMessage('Brindavan Resto ticket ' + serial, path, pdfPath, window.location.origin);
    window.location.href = 'https://wa.me/?' + new URLSearchParams({ text: message });
  }
  async function share() {
    try {
      if (navigator.share) await navigator.share({ title: 'Brindavan Resto ticket ' + serial, url: ticketUrl() });
      else shareOnWhatsApp();
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'AbortError') setFeedback('Sharing unavailable. Copy the ticket link to share it.');
    }
  }
  return <><CopyButton value={path} text="Copy ticket link" />
    <button type="button" className="button secondary" onClick={share}><Share2 size={16} /> Share ticket</button>
    <button type="button" className="button secondary" onClick={shareOnWhatsApp}>Share on WhatsApp</button>
    <ShareTicketPdf path={pdfPath} serial={serial} />
    {feedback && <p role="status" className="notice">{feedback}</p>}</>;
}
