'use client';

export default function StaffError({ reset }: { reset: () => void }) {
  return <div className="card stack"><h1 className="admin-heading">Staff records unavailable</h1>
    <p className="muted">Try again in a moment.</p><button className="button w-fit" onClick={reset}>Try again</button></div>;
}
