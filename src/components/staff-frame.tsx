'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';
import {
  Activity, BarChart3, BookOpen, CalendarDays, ClipboardList, DoorOpen, Gift, House, LayoutDashboard, LogOut,
  Menu, Plus, ScanLine, Settings, Smartphone, Tags, Ticket, UserRound, UsersRound, Wallet,
} from 'lucide-react';
import { signOut } from '@/app/actions/auth';
import type { Role, Staff } from '@/lib/domain';
import { RestaurantLogo } from './restaurant-logo';
import { ThemeSwitch } from './theme-switch';

const items: { href: string; name: string; icon: typeof Ticket; roles: Role[] }[] = [
  { href: '/admin/bookings', name: 'Guest list', icon: ClipboardList, roles: ['event_manager'] },
  { href: '/admin/bookings/new', name: 'New booking', icon: Plus, roles: ['booking_staff'] },
  { href: '/admin/guide', name: 'Booking guide', icon: BookOpen, roles: ['booking_staff'] },
  { href: '/admin/dashboard', name: 'Dashboard', icon: LayoutDashboard, roles: ['event_manager'] },
  { href: '/admin/events', name: 'Events', icon: CalendarDays, roles: ['event_manager'] },
  { href: '/admin/payments', name: 'Payment verification', icon: Wallet, roles: ['payment_verifier'] },
  { href: '/admin/ticket-categories', name: 'Ticket categories', icon: Tags, roles: ['event_manager'] },
  { href: '/admin/tickets', name: 'Ticket management', icon: Ticket, roles: ['event_manager'] },
  { href: '/admin/customers', name: 'Customer records', icon: UsersRound, roles: [] },
  { href: '/admin/complimentary', name: 'Complimentary passes', icon: Gift, roles: [] },
  { href: '/entry', name: 'Entry management', icon: ScanLine, roles: ['entry_staff'] },
  { href: '/admin/staff', name: 'Staff management', icon: UserRound, roles: [] },
  { href: '/admin/reports', name: 'Reports', icon: BarChart3, roles: ['event_manager'] },
  { href: '/admin/settings', name: 'Event settings', icon: Settings, roles: [] },
  { href: '/admin/payment-settings', name: 'Payment settings', icon: Wallet, roles: [] },
  { href: '/admin/activity-logs', name: 'Activity logs', icon: Activity, roles: [] },
];

const mobileQuery = '(max-width: 760px)';
const quickLinks = ['/admin/bookings/new', '/admin/bookings', '/admin/payments', '/admin/guide', '/admin/events'];
function watchWidth(change: () => void) {
  const media = window.matchMedia(mobileQuery);
  media.addEventListener('change', change);
  return () => media.removeEventListener('change', change);
}

export function StaffFrame({ staff, roleLabel, children }: { staff: Staff; roleLabel: string; children: React.ReactNode }) {
  const mobile = useSyncExternalStore(watchWidth, () => window.matchMedia(mobileQuery).matches, () => false);
  const [preference, setPreference] = useState<boolean | null>(null);
  const collapsed = preference ?? mobile;
  const path = usePathname();
  const visibleItems = items.filter((item) => staff.role === 'super_admin' || item.roles.includes(staff.role));
  const shortcuts = quickLinks.map((href) => visibleItems.find((item) => item.href === href)).filter((item) => item !== undefined).slice(0, 3);
  const selected = items.find(({ href }) => href === path)?.href ??
    items.filter(({ href }) => path.startsWith(href + '/')).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return <div className={'admin-shell' + (collapsed ? ' collapsed' : '')}>
    <a href="#staff-content" className="skip button">Skip to content</a>
    <aside className="admin-side">
      <Link href="/" className="brand" aria-label="Brindavan Resto home"><RestaurantLogo /></Link>
      <button type="button" onClick={() => setPreference(!collapsed)} aria-expanded={!collapsed} aria-controls="staff-navigation" aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}>
        <Menu size={18} /><span>Navigation</span><span className="collapsed-label">Show navigation</span>
      </button>
      <nav id="staff-navigation" aria-label="Staff modules">
        {visibleItems.map(({ href, name, icon: Icon }) =>
          <Link key={href} href={href} prefetch={quickLinks.includes(href) ? undefined : false}
            aria-current={selected === href ? 'page' : undefined} title={name} aria-label={name}><Icon size={17} /><span>{name}</span></Link>)}
        <form action={signOut}><button type="submit" title="Logout" aria-label="Logout"><LogOut size={17} /><span>Logout</span></button></form>
      </nav>
    </aside>
    <div className="staff-content">
      <header className="admin-top">
        <span><strong>{staff.display_name}</strong><span className="tiny muted ml-2">{roleLabel}</span></span>
        <div className="inline tiny"><Link className="text-link" href="/admin/account"><UserRound size={14} /> Change password</Link>
          <Link className="text-link" href="/"><House size={14} /> Public site</Link>
          <Link className="text-link" href="/install"><Smartphone size={14} /> Install app</Link>
          {staff.role === 'entry_staff' && <Link className="text-link" href="/entry"><DoorOpen size={14} /> Entry</Link>}
          <ThemeSwitch />
        </div>
      </header>
      <main className="admin-page stack" id="staff-content">{children}</main>
      {shortcuts.length > 1 && <nav className="staff-shortcuts" aria-label="Quick staff navigation">
        {shortcuts.map(({ href, name, icon: Icon }) =>
          <Link href={href} key={href} aria-label={name} aria-current={selected === href ? 'page' : undefined}>
            <Icon size={19} aria-hidden />
            <span>{href === '/admin/payments' ? 'Payments' : name}</span>
          </Link>)}
      </nav>}
    </div>
  </div>;
}
