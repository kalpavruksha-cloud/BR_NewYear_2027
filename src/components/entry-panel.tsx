'use client';

import { Camera, CameraOff, ScanLine, Search, UsersRound } from 'lucide-react';
import { useEffect, useRef, useState, useTransition } from 'react';
import type { IScannerControls } from '@zxing/browser';
import { lookupEntry, checkIn } from '@/app/actions/entry';
import { entryCode } from '@/lib/entry';
import { dateTime, type Entry } from '@/lib/domain';
import { Area, Field, Status } from './ui';

export function EntryPanel({ canCorrect, initial = '' }: { canCorrect: boolean; initial?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const controls = useRef<IScannerControls | null>(null);
  const scanGeneration = useRef(0);
  const retry = useRef<{ key: string; signature: string } | null>(null);
  const [camera, setCamera] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [entry, setEntry] = useState<Entry | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pending, start] = useTransition();

  useEffect(() => () => { scanGeneration.current += 1; controls.current?.stop(); }, []);

  function search(value: string) {
    setError('');
    setMessage('');
    setEntry(null);
    retry.current = null;
    start(async () => {
      try {
        const result = await lookupEntry(value);
        if (result.error) setError(result.error);
        if (result.entry) setEntry(result.entry);
      } catch { setError('Ticket could not be checked. Check your connection and try again.'); }
    });
  }

  function stop() {
    scanGeneration.current += 1;
    controls.current?.stop();
    controls.current = null;
    setCamera(false);
  }

  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('The camera requires HTTPS and browser permission. You can use manual ticket search.');
      return;
    }
    const generation = ++scanGeneration.current;
    setCameraError('');
    setCamera(true);
    try {
      const { BrowserQRCodeReader } = await import('@zxing/browser');
      if (!video.current || generation !== scanGeneration.current) return;
      const reader = new BrowserQRCodeReader();
      const active = await reader.decodeFromConstraints({ audio: false, video: { facingMode: { ideal: 'environment' } } }, video.current, (result, _, scanner) => {
        if (!result || generation !== scanGeneration.current) return;
        const code = entryCode(result.getText());
        if (!code) { setCameraError('Use the QR code on an entry ticket.'); return; }
        scanner.stop();
        setCameraError('');
        stop();
        search(code);
      });
      if (generation !== scanGeneration.current) active.stop();
      else controls.current = active;
    } catch {
      if (generation === scanGeneration.current) {
        stop();
        setCameraError('Could not open the camera. Check your browser permissions or use manual ticket search.');
      }
    }
  }

  function submit(guests: number, reason?: string) {
    if (!entry) return;
    const id = entry.id;
    const signature = JSON.stringify([id, guests, reason]);
    if (retry.current?.signature !== signature) retry.current = { key: crypto.randomUUID(), signature };
    const key = retry.current.key;
    setError('');
    setMessage('');
    start(async () => {
      try {
        const result = await checkIn(id, guests, key, reason);
        if (result.error) setError(result.error);
        if (result.entry) {
          retry.current = null;
          setEntry(result.entry);
          setMessage(reason === undefined ? guests + ' ' + (guests === 1 ? 'guest admitted.' : 'guests admitted.') : 'Attendance correction recorded.');
        }
      } catch { setError('Check-in could not be confirmed. Retry the same action or search for the ticket again.'); }
    });
  }

  return <div className="stack">
    <div className="grid-2">
      <section className="card stack">
        <h2 className="feature-title inline"><ScanLine size={22} /> Scan ticket</h2>
        <video ref={video} className={'entry-video' + (camera ? '' : ' hidden')} muted playsInline autoPlay aria-label="Ticket scanning camera" />
        {cameraError && <p className="notice" role="alert">{cameraError}</p>}
        {camera ? <button className="button secondary w-fit" type="button" onClick={stop}><CameraOff size={17} /> Stop camera</button>
          : <button className="button w-fit" type="button" disabled={pending} onClick={startCamera}><Camera size={17} /> Start camera</button>}
      </section>
      <form className="card stack" onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        if (camera) stop();
        search(String(form.get('serial') ?? ''));
      }}>
        <h2 className="feature-title inline"><Search size={21} /> Manual ticket search</h2>
        <Field title="Ticket serial" name="serial" required maxLength={80} placeholder="T-BR-…" defaultValue={initial} autoCapitalize="characters" />
        <button className="button secondary w-fit" disabled={pending}>{pending && !entry ? 'Checking…' : 'Find ticket'}</button>
      </form>
    </div>
    {error && <p role="alert" className="notice error">{error}</p>}
    {message && <p role="status" className="notice success">{message}</p>}
    {entry && <article className={'card entry-result stack ' + entry.result}>
      <div className="split"><div><h2 className="feature-title">{entry.customer}</h2><p>{entry.serial} · {entry.event}</p></div>
        <span className={'tag ' + (entry.result === 'valid' ? 'good' : entry.result === 'partial' ? 'warn' : 'bad')}>
          {entry.result === 'valid' ? 'Valid ticket' : entry.result === 'partial' ? 'Partially used' : 'Entry unavailable'}</span></div>
      <p>{entry.categories}</p><div className="inline"><Status value={entry.source === 'complimentary' ? 'complimentary' : entry.payment} />
        {entry.reason && <span className="tiny">{entry.reason}</span>}</div>
      <div className="grid-3">{([['Permitted', entry.permitted], ['Admitted', entry.admitted], ['Remaining', entry.remaining]] as const).map(([label, value]) =>
        <div className="card" key={label}><span className="tiny muted">{label}</span><p className="text-2xl font-extrabold">{value}</p></div>)}</div>
      {entry.result !== 'invalid' && <form className="inline items-end" key={entry.id + '-' + entry.admitted} onSubmit={(event) => {
        event.preventDefault();
        submit(Number(new FormData(event.currentTarget).get('guests')));
      }}>
        <Field title="Guests entering now" name="guests" type="number" min={1} max={entry.remaining} defaultValue={1} required />
        <button className="button" disabled={pending}><UsersRound size={17} /> {pending ? 'Recording…' : 'Confirm admission'}</button>
      </form>}
      {!!entry.history.length && <details className="form-group"><summary className="font-bold">Check-in history</summary><ul className="stack mt-3">
        {entry.history.map((row, i) => <li className="tiny wrap-text" key={i}>{row.guests > 0 ? '+' : ''}{row.guests} · {row.staff} · {dateTime(row.time)}{row.reason && ' · ' + row.reason}</li>)}
      </ul></details>}
      {canCorrect && <details className="form-group"><summary className="font-bold">Correct attendance</summary>
        <form className="stack mt-3" onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          submit(Number(fields.get('change')), String(fields.get('reason') ?? ''));
        }}>
          <Field title="Adjust guest count" name="change" type="number" min={-entry.admitted} max={entry.remaining} required
            hint="Enter a negative number to remove guests from the check-in count." />
          <Area title="Reason" name="reason" required maxLength={2000} />
          <button className="button secondary w-fit" disabled={pending}>Record correction</button>
        </form>
      </details>}
    </article>}
  </div>;
}
