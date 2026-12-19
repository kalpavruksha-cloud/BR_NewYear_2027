import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  outputFileTracingIncludes: { '/api/tickets/\\[token\\]/download': ['./public/evening-at-brindavan.webp', './public/brindavan.png'] },
  experimental: { serverActions: { bodySizeLimit: '4mb' } },
  async headers() {
    const privateResponse = [
      { key: 'Cache-Control', value: 'private, no-store' },
      { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
    ];
    return [{ source: '/:path*', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
      { key: 'Content-Security-Policy', value: "base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'" },
    ] }, { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
    ...['/booking-status', '/payment/:path*', '/ticket/:path*', '/api/:path*', '/admin/:path*', '/entry']
      .map((source) => ({ source, headers: privateResponse }))];
  },
};

export default config;
