import type { MetadataRoute } from 'next';
import { PUBLIC_PAGES, siteUrl } from '@/lib/site';

export default function sitemap(): MetadataRoute.Sitemap {
  const site = siteUrl();
  return site ? PUBLIC_PAGES.map((path) => ({ url: `${site}${path === '/' ? '' : path}` })) : [];
}
