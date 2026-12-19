import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/admin',
    name: 'Brindavan Resto',
    short_name: 'Brindavan',
    description: 'Staff bookings, guest lists and entry at Brindavan Resto.',
    start_url: '/admin',
    scope: '/',
    display: 'standalone',
    background_color: '#f2f4ee',
    theme_color: '#103326',
    icons: [
      { src: '/app-icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/app-icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/app-icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
