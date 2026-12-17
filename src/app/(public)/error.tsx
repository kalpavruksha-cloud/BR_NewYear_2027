'use client';

export default function PublicError({ reset }: { reset: () => void }) {
  return <div className="wrap section stack"><h1 className="section-title">This page is temporarily unavailable</h1>
    <p className="muted">Try again in a moment.</p><button className="button w-fit" onClick={reset}>Try again</button></div>;
}
