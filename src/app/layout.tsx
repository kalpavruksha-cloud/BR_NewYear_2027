import type { Metadata } from 'next';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/playfair-display';
import '@fontsource-variable/playfair-display/wght-italic.css';
import { restaurantLogo } from '@/lib/domain';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Brindavan Resto | Events & Reservations', template: '%s | Brindavan Resto' },
  description: 'Explore events, reserve tickets and manage your booking at Brindavan Resto.',
  icons: { icon: restaurantLogo },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en-IN"><body>{children}</body></html>;
}
