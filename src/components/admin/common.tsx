import { Search as SearchIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { first, bookingStates, guestListStatus, label, paymentStates, sources, type EventSummary, type Search } from '@/lib/domain';
import { Field, Select } from '@/components/ui';

export function Heading({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="split items-end">
    <div><h1 className="admin-heading">{title}</h1>{children && <p className="admin-subtitle">{children}</p>}</div>{action}
  </div>;
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="card muted">{children}</div>;
}
export function Saved({ search }: { search: Search }) {
  return first(search.saved) === '1' ? <p className="notice success" role="status">Changes saved.</p> : null;
}

const options = (values: readonly string[]): (readonly [string, string])[] =>
  [['', 'All'], ...values.map((value) => [value, label(value)] as const)];
export function Filters({ events, search, booking = false, report = false, categories = [] }: {
  events: Pick<EventSummary,'id' | 'name'>[]; search: Search; booking?: boolean; report?: boolean; categories?: { id: string; name: string }[];
}) {
  const v = (key: string) => first(search[key]);
  const event = <Select title="Event" name="event" value={v('event')} options={[['', 'All events'], ...events.map((e) => [e.id, e.name] as const)]} />;
  const otherFilters = <>
    <Field title="From (IST)" type="date" name="from" defaultValue={v('from')} />
    <Field title="Through (IST)" type="date" name="to" defaultValue={v('to')} />
    {!report && <Select title="Payment status" name="payment" value={v('payment')} options={options(paymentStates)} />}
    {!report && <Select title="Booking source" name="source" value={v('source')} options={options(sources)} />}
  </>;
  if (booking) return <form className="card stack" method="get">
    {v('removed') === '1' && <input type="hidden" name="removed" value="1" />}
    <div className="filters guest-search">
      <Field title="Find a guest" placeholder="Name, mobile, booking reference or ticket" type="search" name="q" defaultValue={v('q')} maxLength={100} />
      {event}<button className="button secondary"><SearchIcon size={17} /> Search</button>
    </div>
    <details className="staff-optional">
      <summary>More filters</summary>
      <div className="filters mt-3">
        <Select title="Ticket category" name="category" value={v('category')} options={[['', 'All categories'], ...categories.map((c) => [c.id, c.name] as const)]} />
        <Select title="Booking status" name="status" value={v('status')} options={[['', 'All'], ...bookingStates.map((value) => [value, guestListStatus(value)] as const)]} />
        {otherFilters}
      </div>
    </details>
  </form>;
  return <form className="card filters" method="get">
    {event}{otherFilters}
    <button className="button secondary">Apply filters</button>
  </form>;
}

export function errorIf(error: unknown) {
  if (error) {
    console.error('Unable to load staff information', (error as { code?: string }).code);
    throw new Error('Unable to load staff records.');
  }
}

export function holdExpired(expiresAt: string | undefined) {
  return Boolean(expiresAt && Date.parse(expiresAt) <= Date.now());
}

export function searchUrl(path: string, search: Search, changes: Record<string, string>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) if (first(value)) query.set(key, first(value));
  for (const [key, value] of Object.entries(changes)) if (value) query.set(key, value); else query.delete(key);
  return path + (query.size ? '?' + query.toString() : '');
}
