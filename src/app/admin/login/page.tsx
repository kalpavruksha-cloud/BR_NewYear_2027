import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft, Smartphone } from 'lucide-react';
import { getStaff, staffHome } from '@/lib/auth';
import { authConfigured } from '@/lib/supabase';
import { LoginForm } from '@/components/staff-forms';
import { RestaurantLogo } from '@/components/restaurant-logo';
import { ThemeSwitch } from '@/components/theme-switch';
import { imageFallback } from '@/lib/domain';

export const metadata = { title: 'Staff sign in', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function StaffLogin() {
  const staff = await getStaff();
  if (staff) redirect(staffHome(staff.role));
  return <main className="min-h-screen grid md:grid-cols-2">
    <section className="on-dark bg-[#0b281f] flex flex-col justify-end min-h-40 md:min-h-52 px-8 py-6 md:p-14 bg-cover bg-center"
      style={{ backgroundImage: 'linear-gradient(0deg,#091e16e8,#132e2160),url(' + imageFallback + ')' }}>
      <RestaurantLogo className="staff-login-logo" alt="Brindavan Resto" />
    </section>
    <section className="self-center mx-auto w-full max-w-xl px-7 py-8 md:py-12 stack">
      <div className="split"><Link href="/" className="text-link tiny"><ArrowLeft size={16} /> Public site</Link>
        <div className="inline"><Link href="/install" className="text-link tiny"><Smartphone size={16} /> Install app</Link><ThemeSwitch iconOnly /></div>
      </div>
      <h1 className="page-title">Staff sign in</h1><p className="muted">Sign in with the staff account assigned to you.</p>
      <LoginForm configured={authConfigured()} />
    </section>
  </main>;
}
