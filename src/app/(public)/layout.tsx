import type { CSSProperties } from 'react';
import { getCatalog } from '@/lib/public-data';
import { PublicFooter, PublicHeader } from '@/components/public';

export const dynamic = 'force-dynamic';

export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const { organisation } = await getCatalog();
  return <div style={{ '--pine': organisation.primary_color, '--gold': organisation.accent_color } as CSSProperties}>
    <a className="skip button" href="#main">Skip to content</a>
    <PublicHeader organisation={organisation} />
    <main id="main">{children}</main>
    <PublicFooter organisation={organisation} />
  </div>;
}
