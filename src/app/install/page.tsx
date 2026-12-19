import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Smartphone } from 'lucide-react';
import { InstallAppButton } from '@/components/phone-app';
import { ThemeSwitch } from '@/components/theme-switch';

export const metadata = {
  title: 'Install on your phone',
  description: 'Add Brindavan Resto to your phone’s home screen and sign in with your staff account.',
};

export default function InstallPage() {
  return <main className="wrap section-compact stack max-w-4xl">
    <header className="phone-install-hero on-dark">
      <Image className="phone-install-icon" src="/app-icons/icon-192.png" width={96} height={96} alt="" unoptimized />
      <div className="stack gap-2">
        <h1 className="section-title">Install Brindavan Resto</h1>
        <p className="muted">Open the staff portal from your phone’s home screen.</p>
      </div>
    </header>
    <div className="inline">
      <InstallAppButton />
      <Link className="button secondary" href="/admin">Open staff portal <ArrowRight size={16} /></Link>
      <ThemeSwitch />
    </div>
    <div className="grid-2">
      <section className="card stack" aria-labelledby="install-android">
        <h2 className="feature-title inline" id="install-android"><Smartphone size={20} /> Android</h2>
        <ol className="list-decimal pl-5 space-y-2">
          <li>Open this page in Chrome.</li>
          <li>Tap the three-dot menu, then <strong>Install and create shortcut</strong> or <strong>Install app</strong>.</li>
          <li>Tap <strong>Install</strong> to confirm.</li>
        </ol>
      </section>
      <section className="card stack" aria-labelledby="install-iphone">
        <h2 className="feature-title inline" id="install-iphone"><Smartphone size={20} /> iPhone</h2>
        <ol className="list-decimal pl-5 space-y-2">
          <li>Open this page in Safari.</li>
          <li>Tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.</li>
          <li>Turn on <strong>Open as Web App</strong> if shown, then tap <strong>Add</strong>.</li>
        </ol>
      </section>
    </div>
    <p className="tiny muted">Open Brindavan Resto from your home screen and sign in with your staff account. Bookings need an internet connection.</p>
  </main>;
}
