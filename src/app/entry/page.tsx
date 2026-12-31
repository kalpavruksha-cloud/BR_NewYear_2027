import Link from 'next/link';
import { lookupEntry } from '@/app/actions/entry';
import { requireStaff, roleName } from '@/lib/auth';
import { first, isAdmin } from '@/lib/domain';
import { StaffFrame } from '@/components/staff-frame';
import { EntryPanel } from '@/components/entry-panel';
import { EntryGuestList } from '@/components/entry-guest-list';
import { Heading, searchUrl } from '@/components/admin/common';

export const metadata = { title: 'Entry verification', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function EntryPage({ searchParams }: PageProps<'/entry'>) {
  const { profile } = await requireStaff('entry_scan');
  const search = await searchParams;
  const ticket = first(search.ticket).slice(0, 80);
  const view = first(search.view);
  const showGuests = view === 'guests' || (!view && !ticket && profile.role === 'entry_staff');
  const filters = { event: search.event, q: search.q, page: search.page };
  const lookup = ticket ? await lookupEntry(ticket) : undefined;
  return <StaffFrame staff={profile} roleLabel={roleName[profile.role]}>
    <Heading title={showGuests && !ticket ? 'Guest list' : 'Entry and exit'} />
    <nav className="guest-list-views" aria-label="Entry tools">
      <Link href={searchUrl('/entry', filters, { view: 'guests' })} aria-current={showGuests ? 'page' : undefined} prefetch={false}>Guest list</Link>
      <Link href={searchUrl('/entry', filters, { view: 'scan' })} aria-current={!showGuests ? 'page' : undefined}>Scan ticket</Link>
    </nav>
    {showGuests && !ticket ? <EntryGuestList search={filters} />
      : <EntryPanel key={ticket} canCorrect={isAdmin(profile.role)} initial={ticket} initialEntry={lookup?.entry}
        initialError={lookup?.error} showLookup={!showGuests} />}
  </StaffFrame>;
}
