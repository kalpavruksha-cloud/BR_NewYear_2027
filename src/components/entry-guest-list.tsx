import Link from 'next/link';
import { ArrowUpRight, Search as SearchIcon, UsersRound } from 'lucide-react';
import { requireStaff } from '@/lib/auth';
import { first, isUuid, type Search } from '@/lib/domain';
import { queryFilters } from '@/lib/validation';
import { Empty, errorIf, searchUrl } from './admin/common';
import { Field, Select } from './ui';

type GuestList = {
  events: { id: string; name: string }[];
  total: number;
  rows: { name: string; serial: string; event: string; permitted: number; admitted: number; departed: number }[];
};

export async function EntryGuestList({ search }: { search: Search }) {
  const { db } = await requireStaff('entry_scan');
  const requestedEvent = first(search.event);
  const event = isUuid(requestedEvent) ? requestedEvent.toLowerCase() : '';
  const q = queryFilters(search).q ?? '';
  const page = Math.min(10000, Math.max(1, Number.parseInt(first(search.page), 10) || 1));
  const size = 25;
  const result = await db.rpc('entry_guest_list', { event_key: event || null, search_text: q, page_offset: (page - 1) * size });
  errorIf(result.error);
  const { events, total, rows } = result.data as GuestList;
  const listSearch = { view: 'guests', event, q, page: page > 1 ? String(page) : '' };
  return <>
    <form method="get" className="card filters guest-search">
      <input type="hidden" name="view" value="guests" />
      <Field type="search" name="q" title="Find a guest" placeholder="Name, mobile, or ticket serial" defaultValue={q} maxLength={100} />
      <Select name="event" title="Event" value={event} options={[['', 'All events'], ...events.map((row) => [row.id, row.name] as const)]} />
      <button className="button secondary" type="submit"><SearchIcon size={17} aria-hidden /> Search</button>
    </form>
    {rows.length ? <ul className="guest-list" aria-label="Guests with tickets">
      {rows.map((row) => <li key={row.serial}>
        <Link className="guest-list-row" prefetch={false} href={searchUrl('/entry', listSearch, { ticket: row.serial })}>
          <div className="guest-list-name"><strong>{row.name}</strong><span className="tiny muted">{row.event} · {row.serial}</span></div>
          <div className="guest-list-party">
            <strong className="inline"><UsersRound size={17} aria-hidden /> {row.permitted} {row.permitted === 1 ? 'guest' : 'guests'}</strong>
            <span className="tiny muted">{row.admitted} entered · {row.departed} exited</span>
          </div>
          <span className="guest-list-state tiny">{row.admitted - row.departed} inside</span>
          <ArrowUpRight size={19} aria-hidden className="guest-list-open" />
        </Link>
      </li>)}
    </ul> : <Empty>No guests with issued tickets match this search.</Empty>}
    {(page > 1 || page * size < total) && <nav className="inline" aria-label="Guest list pages">
      {page > 1 && <Link className="button secondary" href={searchUrl('/entry', listSearch, { page: String(page - 1) })}>Previous</Link>}
      {page * size < total && <Link className="button secondary" href={searchUrl('/entry', listSearch, { page: String(page + 1) })}>Next</Link>}
    </nav>}
  </>;
}
