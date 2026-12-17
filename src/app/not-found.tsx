import Link from 'next/link';

export default function NotFound() {
  return <div className="wrap section stack"><h1 className="section-title">Page unavailable</h1>
    <p className="muted">Check the link or open the event calendar.</p><Link className="button w-fit" href="/events">View events</Link></div>;
}
