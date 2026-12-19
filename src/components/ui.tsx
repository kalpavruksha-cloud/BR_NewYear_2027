'use client';

import { useState, type ChangeEventHandler, type InputHTMLAttributes, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { Check, Copy, LoaderCircle } from 'lucide-react';
import { label, type Result } from '@/lib/domain';

export function ResultMessage({ value }: { value: Result }) {
  if (value.error) return <p role="alert" className="notice error">{value.error}</p>;
  if (value.success) return <p role="status" className="notice success">{value.success}</p>;
  return null;
}

export function Submit({ children, className = 'button' }: { children: ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" disabled={pending} className={className}>{pending && <LoaderCircle size={16} className="animate-spin" />} {pending ? 'Saving…' : children}</button>;
}

export function Field({ title, hint, ...input }: InputHTMLAttributes<HTMLInputElement> & { title: string; hint?: string }) {
  return <label className="field"><span>{title}</span><input {...input} className="control" />{hint && <small className="muted">{hint}</small>}</label>;
}

export function Area({ title, name, defaultValue, required, maxLength = 10000 }: {
  title: string; name: string; defaultValue?: string | null; required?: boolean; maxLength?: number;
}) {
  return <label className="field"><span>{title}</span><textarea className="control" name={name} defaultValue={defaultValue ?? ''} required={required} maxLength={maxLength} /></label>;
}

export function Select({ title, name, value, options, required, onChange }: {
  title: string; name: string; value?: string; options: (readonly [string, string])[]; required?: boolean; onChange?: ChangeEventHandler<HTMLSelectElement>;
}) {
  return <label className="field"><span>{title}</span><select className="control" name={name} defaultValue={value} required={required} onChange={onChange}>
    {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
  </select></label>;
}

export function Toggle({ name, children, on, required }: { name: string; children: ReactNode; on?: boolean; required?: boolean }) {
  return <label className="check"><input type="checkbox" defaultChecked={on} name={name} required={required} /><span>{children}</span></label>;
}

export function Status({ value, text }: { value: string; text?: string }) {
  const state = ['verified', 'confirmed', 'booking_open', 'valid', 'fully_checked_in', 'published', 'active'].includes(value) ? 'good'
    : ['cancelled', 'rejected', 'payment_rejected', 'expired', 'invalid', 'inactive', 'sold_out'].includes(value) ? 'bad'
      : ['under_verification', 'payment_pending', 'partial', 'partially_checked_in', 'draft'].includes(value) ? 'warn' : '';
  return <span className={'tag ' + state}>{text ?? label(value)}</span>;
}

export function CopyButton({ value, text = 'Copy link' }: { value: string; text?: string }) {
  const [message, setMessage] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(value.startsWith('/') ? new URL(value, window.location.origin).href : value);
      setMessage('Copied');
    } catch {
      setMessage('Copy unavailable');
    }
  }
  return <button type="button" className="button secondary" onClick={copy} aria-live="polite">
    {message === 'Copied' ? <Check size={16} /> : <Copy size={16} />}{message || text}
  </button>;
}
