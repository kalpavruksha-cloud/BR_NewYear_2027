'use client';

import { useActionState } from 'react';
import { acceptStaffTerms } from '@/app/actions/booking';
import { ResultMessage, Submit } from '@/components/ui';

export function ReservationTerms({ reference, token, terms, version, expired }: {
  reference: string; token: string; terms: string; version: string; expired: boolean;
}) {
  const [state, dispatch] = useActionState(acceptStaffTerms.bind(null, reference, token), {});
  return <form action={dispatch} className="stack">
    {expired ? <p className="notice">This hold has ended. Continue here if you already paid.</p>
      : <p className="muted tiny">Your places are confirmed after Brindavan Resto verifies the payment.</p>}
    <details className="faq"><summary>Event terms and conditions</summary>
      <p className="muted tiny wrap-text">{terms}</p>
    </details>
    <input type="hidden" name="terms_version" value={version} />
    <label className="check"><input type="checkbox" name="terms" required />
      <span>I accept the event terms and conditions.</span>
    </label>
    <ResultMessage value={state} />
    <Submit>{expired ? 'Continue to submit payment proof' : 'Continue to UPI payment'}</Submit>
  </form>;
}
