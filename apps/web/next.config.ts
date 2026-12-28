import { join } from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Only the release image asks for this (apps/web/Dockerfile): a server that carries just what it needs.
  ...(process.env.NEXT_OUTPUT === 'standalone' && { output: 'standalone' as const, outputFileTracingRoot: join(__dirname, '../..') }),
  headers: async () => [
    {
      source: '/(.*)',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      ],
    },
  ],
};

export default nextConfig;
