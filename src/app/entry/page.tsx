import { requireStaff, roleName } from '@/lib/auth';
import { first } from '@/lib/domain';
import { StaffFrame } from '@/components/staff-frame';
import { EntryPanel } from '@/components/entry-panel';
import { Heading } from '@/components/admin/common';

export const metadata = { title: 'Entry verification', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function EntryPage({ searchParams }: PageProps<'/entry'>) {
  const { profile } = await requireStaff('entry_scan');
  const initial = first((await searchParams).ticket).slice(0, 80);
  return <StaffFrame staff={profile} roleLabel={roleName[profile.role]}>
    <Heading title="Entry verification">Scan a ticket or enter its serial, then confirm how many guests are entering.</Heading>
    <EntryPanel canCorrect={profile.role === 'super_admin'} initial={initial} />
  </StaffFrame>;
}
