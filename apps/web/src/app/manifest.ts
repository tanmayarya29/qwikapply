import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'QwikApply',
    short_name: 'QwikApply',
    description: 'Follow the companies you like. QwikApply finds the right jobs and applies for you.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f8f8fb', // --background (light)
    theme_color: '#4338ca', // --primary (light)
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ],
  };
}
