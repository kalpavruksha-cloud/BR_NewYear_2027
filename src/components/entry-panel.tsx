'use client';

import { Camera, CameraOff, LogOut, ScanLine, Search, UsersRound } from 'lucide-react';
import { useEffect, useRef, useState, useTransition } from 'react';
import type { IScannerControls } from '@zxing/browser';
import { checkIn, checkOut, lookupEntry } from '@/app/actions/entry';
import { entryCode } from '@/lib/entry';
import { dateTime, type Entry } from '@/lib/domain';
import { Area, Field } from './ui';

export function EntryPanel({ canCorrect, initial = '', initialEntry, initialError = '', showLookup = true }: {
  canCorrect: boolean; initial?: string; initialEntry?: Entry; initialError?: string; showLookup?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const controls = useRef<IScannerControls | null>(null);
  const scanGeneration = useRef(0);
  const retry = useRef<{ key: string; signature: string } | null>(null);
  const [camera, setCamera] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [entry, setEntry] = useState<Entry | null>(initialEntry ?? null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(initialError);
  const [pending, start] = useTransition();
  const allAdmitted = entry?.reason === 'All guests have been admitted';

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

  function submit(direction: 'entry' | 'exit', guests: number, reason?: string) {
    if (!entry) return;
    const id = entry.id;
    const signature = JSON.stringify([id, direction, guests, reason]);
    if (retry.current?.signature !== signature) retry.current = { key: crypto.randomUUID(), signature };
    const key = retry.current.key;
    setError('');
    setMessage('');
    start(async () => {
      try {
        const result = direction === 'exit' ? await checkOut(id, guests, key) : await checkIn(id, guests, key, reason);
        if (result.error) setError(result.error);
        if (result.entry) {
          retry.current = null;
          setEntry(result.entry);
          setMessage(reason === undefined
            ? guests + (guests === 1 ? ' guest ' : ' guests ') + (direction === 'exit' ? 'exited.' : 'admitted.')
            : 'Attendance correction recorded.');
        }
      } catch { setError('The guest count could not be confirmed. Retry the same action or look up the ticket again.'); }
    });
  }

  return <div className="stack">
    {showLookup && <div className="grid-2">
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
    </div>}
    {error && <p role="alert" className="notice error">{error}</p>}
    {message && <p role="status" className="notice success">{message}</p>}
    {entry && <article className={'card entry-result stack ' + (allAdmitted ? 'valid' : entry.result)}>
      <div className="split"><div><h2 className="feature-title">{entry.customer}</h2><p>{entry.serial} · {entry.event}</p></div>
        <span className={'tag ' + (entry.result === 'valid' || allAdmitted ? 'good' : entry.result === 'partial' ? 'warn' : 'bad')}>
          {allAdmitted ? 'All guests admitted' : entry.result === 'valid' ? 'Valid ticket' : entry.result === 'partial' ? 'Partially used' : 'Entry unavailable'}</span></div>
      <p>{entry.categories}</p>
      {entry.reason && !allAdmitted && <p className="tiny">{entry.reason}</p>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">{([
        ['No. of guests', entry.permitted], ['Entered', entry.admitted], ['Remaining', entry.remaining],
        ['Inside', entry.inside], ['Exited', entry.departed],
      ] as const).map(([label, value]) =>
        <div className="card p-3!" key={label}><span className="tiny muted">{label}</span><p className="text-2xl font-extrabold">{value}</p></div>)}</div>
      {(entry.result !== 'invalid' || entry.inside > 0) && <div className="grid-2">
        {entry.result !== 'invalid' && <form className="form-group stack" key={entry.id + '-entry-' + entry.admitted} onSubmit={(event) => {
          event.preventDefault();
          submit('entry', Number(new FormData(event.currentTarget).get('guests')));
        }}>
          <Field title="Guests entering now" name="guests" type="number" min={1} max={entry.remaining} defaultValue={1} required />
          <button className="button w-fit" disabled={pending}><UsersRound size={17} aria-hidden /> Confirm admission</button>
        </form>}
        {entry.inside > 0 && <form className="form-group stack" key={entry.id + '-exit-' + entry.departed} onSubmit={(event) => {
          event.preventDefault();
          submit('exit', Number(new FormData(event.currentTarget).get('guests')));
        }}>
          <Field title="Guests leaving now" name="guests" type="number" min={1} max={entry.inside} defaultValue={1} required />
          <button className="button secondary w-fit" disabled={pending}><LogOut size={17} aria-hidden /> Confirm exit</button>
        </form>}
      </div>}
      {!!entry.history.length && <details className="form-group"><summary className="font-bold">Entry and exit history</summary><ul className="stack mt-3">
        {entry.history.map((row, i) => <li className="tiny wrap-text" key={i}>
          {row.direction === 'exit' ? 'Exit' : row.reason ? 'Correction' : 'Entry'} {row.guests} · {row.staff} · {dateTime(row.time)}{row.reason && ' · ' + row.reason}</li>)}
      </ul></details>}
      {canCorrect && <details className="form-group"><summary className="font-bold">Correct attendance</summary>
        <form className="stack mt-3" onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          submit('entry', Number(fields.get('change')), String(fields.get('reason') ?? ''));
        }}>
          <Field title="Adjust guest count" name="change" type="number" min={-entry.inside} max={entry.remaining} required
            hint="Enter a negative number to remove guests from the check-in count." />
          <Area title="Reason" name="reason" required maxLength={2000} />
          <button className="button secondary w-fit" disabled={pending}>Record correction</button>
        </form>
      </details>}
    </article>}
  </div>;
}
