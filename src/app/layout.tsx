import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/playfair-display';
import '@fontsource-variable/playfair-display/wght-italic.css';
import { PhoneAppProvider } from '@/components/phone-app';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Brindavan Resto | Events & Reservations', template: '%s | Brindavan Resto' },
  description: 'Explore events, reserve tickets and manage your booking at Brindavan Resto.',
  icons: {
    icon: '/app-icons/icon-192.png',
    apple: { url: '/app-icons/apple-touch.png', sizes: '180x180', type: 'image/png' },
  },
  appleWebApp: { capable: true, title: 'Brindavan Resto', statusBarStyle: 'default' },
};

export const viewport: Viewport = { themeColor: '#103326', colorScheme: 'dark' };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en-IN">
    <body><PhoneAppProvider>{children}</PhoneAppProvider></body>
  </html>;
}
