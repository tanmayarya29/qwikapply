import type { MetadataRoute } from 'next';
import { SEARCH_PAGES, siteUrl } from '@/lib/site';

export default function sitemap(): MetadataRoute.Sitemap {
  const site = siteUrl();
  return site ? SEARCH_PAGES.map((path) => ({ url: `${site}${path === '/' ? '' : path}` })) : [];
}
