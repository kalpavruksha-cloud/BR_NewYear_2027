import { requireStaff, roleName } from '@/lib/auth';
import { StaffFrame } from '@/components/staff-frame';

export const metadata = { title: 'Staff portal', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const { profile } = await requireStaff();
  return <StaffFrame staff={profile} roleLabel={roleName[profile.role]}>{children}</StaffFrame>;
}
