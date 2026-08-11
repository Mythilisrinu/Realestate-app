import type { MetadataRoute } from 'next';
import { serverApi } from '@/lib/api-server';
import { SITE_URL } from '@/lib/constants';

/**
 * Dynamic sitemap.
 *
 * Regenerated hourly rather than per request — a crawler hitting a 50,000-row
 * query on every fetch would be a self-inflicted denial of service.
 *
 * Scaling note: the sitemap protocol caps a single file at 50,000 URLs, and the
 * API's `/properties/sitemap` endpoint is already offset-paginated for exactly
 * that reason. Past that ceiling this becomes `generateSitemaps()` emitting a
 * sitemap index; the data layer needs no change.
 */
export const revalidate = 3600;

const MAX_URLS = 45_000;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticEntries: MetadataRoute.Sitemap = [
    { url: SITE_URL, lastModified: new Date(), changeFrequency: 'daily', priority: 1 },
    {
      url: `${SITE_URL}/properties`,
      lastModified: new Date(),
      changeFrequency: 'hourly',
      priority: 0.9,
    },
    {
      url: `${SITE_URL}/properties?listingType=SALE`,
      changeFrequency: 'daily',
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/properties?listingType=RENT`,
      changeFrequency: 'daily',
      priority: 0.8,
    },
  ];

  const [cities, listings] = await Promise.all([
    serverApi.getCities().catch(() => []),
    collectListings(),
  ]);

  // City landing pages are the strongest mid-funnel entry points.
  const cityEntries: MetadataRoute.Sitemap = cities
    .filter((city) => city.listingCount > 0)
    .map((city) => ({
      url: `${SITE_URL}/properties?city=${city.slug}`,
      changeFrequency: 'daily' as const,
      priority: 0.7,
    }));

  const listingEntries: MetadataRoute.Sitemap = listings.map((entry) => ({
    url: `${SITE_URL}/properties/${entry.slug}`,
    lastModified: new Date(entry.updatedAt),
    changeFrequency: 'weekly' as const,
    priority: 0.6,
  }));

  return [...staticEntries, ...cityEntries, ...listingEntries];
}

async function collectListings(): Promise<Array<{ slug: string; updatedAt: string }>> {
  const pageSize = 5000;
  const collected: Array<{ slug: string; updatedAt: string }> = [];

  for (let offset = 0; offset < MAX_URLS; offset += pageSize) {
    const batch = await serverApi.getSitemapEntries(pageSize, offset).catch(() => []);
    collected.push(...batch);
    if (batch.length < pageSize) break;
  }

  return collected;
}
