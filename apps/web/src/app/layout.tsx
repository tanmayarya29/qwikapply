import type { Metadata, Viewport } from 'next';
import './globals.css';
import { siteUrl } from '@/lib/site';
import { Providers } from './providers';
import { ServiceWorkerRegister } from '@/components/app/pwa';
import { ThemeScript } from '@/components/app/theme-script';

const site = siteUrl();

export const metadata: Metadata = {
  metadataBase: site ? new URL(site) : undefined,
  robots: site ? undefined : { index: false },
  verification: { google: process.env.GOOGLE_SITE_VERIFICATION || undefined },
  twitter: { card: 'summary_large_image' },
  title: { default: 'QwikApply', template: '%s · QwikApply' },
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icon.svg', apple: '/icon-192.png' },
  description: 'Follow the companies you like. QwikApply finds the right jobs and applies for you, within limits you set.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f8f8fb' },
    { media: '(prefers-color-scheme: dark)', color: '#0e0e16' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body className="min-h-dvh antialiased">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-card focus:px-3 focus:py-2">
          Skip to content
        </a>
        <Providers>{children}</Providers>
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
