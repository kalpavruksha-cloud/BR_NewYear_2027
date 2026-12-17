'use client';

import { useActionState, useState } from 'react';
import { submitProof } from '@/app/actions/booking';
import { Field, ResultMessage, Submit } from './ui';

export function PaymentForm({ reference, token, maxBytes }: { reference: string; token: string; maxBytes: number }) {
  const [result, dispatch] = useActionState(submitProof.bind(null, reference, token), {});
  const [imageError, setImageError] = useState('');
  return <form action={(form) => {
    const image = form.get('screenshot');
    if (image instanceof File && image.size > maxBytes) {
      setImageError('Select a smaller screenshot within the upload limit.');
      return;
    }
    setImageError('');
    dispatch(form);
  }} className="card stack">
    <h2 className="feature-title">Submit payment details</h2>
    <Field title="UPI transaction reference (UTR)" name="utr" required minLength={6} maxLength={35} autoCapitalize="characters" />
    <Field title="Payment screenshot" name="screenshot" type="file" accept="image/jpeg,image/png,image/webp" required
      hint={'JPEG, PNG or WEBP · up to ' + (maxBytes / 1048576).toFixed(2).replace(/\.?0+$/, '') + ' MiB'} />
    <ResultMessage value={imageError ? { error: imageError } : result} />
    <Submit>Submit payment details</Submit>
  </form>;
}
