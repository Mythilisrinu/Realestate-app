import 'server-only';
import { ApiError } from './api-error';
import { apiInternalUrl } from './env';
import type {
  City,
  Paged,
  PropertyDetail,
  PropertySummary,
  SearchParamsInput,
  SimilarProperty,
} from './types';

/**
 * Server-side data access for React Server Components.
 *
 * Kept separate from the browser client for three reasons:
 *   1. it can talk to an internal hostname the browser cannot reach,
 *   2. it never touches tokens or `localStorage`, so it is trivially cacheable,
 *   3. `next: { revalidate }` here is what actually drives ISR — the caching
 *      story for SEO pages lives in this file.
 */

const BASE_URL = apiInternalUrl;

interface FetchOptions {
  /** Seconds; `0` opts out of caching for genuinely dynamic reads. */
  revalidate?: number;
  tags?: string[];
}

async function serverFetch<T>(path: string, options: FetchOptions = {}): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: { Accept: 'application/json' },
    next:
      options.revalidate === 0
        ? { revalidate: 0 }
        : { revalidate: options.revalidate ?? 60, tags: options.tags ?? [] },
  });

  const payload = (await response.json().catch(() => null)) as {
    success: boolean;
    data?: T;
    meta?: unknown;
    error?: { code: string; message: string; requestId?: string };
  } | null;

  if (!response.ok || !payload?.success) {
    throw new ApiError(
      response.status,
      payload?.error?.code ?? 'INTERNAL_ERROR',
      payload?.error?.message ?? `Request to ${path} failed with ${response.status}.`,
      [],
      payload?.error?.requestId,
    );
  }

  return payload.data as T;
}

async function serverFetchPaged<T>(path: string, options: FetchOptions = {}): Promise<Paged<T>> {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: { Accept: 'application/json' },
    next: options.revalidate === 0 ? { revalidate: 0 } : { revalidate: options.revalidate ?? 60 },
  });

  const payload = (await response.json().catch(() => null)) as {
    success: boolean;
    data?: T[];
    meta?: { pageInfo: Paged<T>['pageInfo']; total?: Paged<T>['total'] };
    error?: { code: string; message: string };
  } | null;

  if (!response.ok || !payload?.success) {
    throw new ApiError(
      response.status,
      payload?.error?.code ?? 'INTERNAL_ERROR',
      payload?.error?.message ?? `Request to ${path} failed with ${response.status}.`,
    );
  }

  return {
    items: payload.data ?? [],
    pageInfo: payload.meta?.pageInfo ?? { nextCursor: null, hasNextPage: false, limit: 0 },
    ...(payload.meta?.total ? { total: payload.meta.total } : {}),
  };
}

export function buildSearchQuery(input: SearchParamsInput): string {
  const params = new URLSearchParams();
  const append = (key: string, value: unknown) => {
    if (value === undefined || value === null || value === '') return;
    params.set(key, Array.isArray(value) ? value.join(',') : String(value));
  };

  append('q', input.q);
  append('city', input.city);
  append('listingType', input.listingType);
  append('propertyType', input.propertyType);
  append('furnishing', input.furnishing);
  append('amenities', input.amenities);
  append('minPrice', input.minPrice);
  append('maxPrice', input.maxPrice);
  append('bedrooms', input.bedrooms);
  append('minBathrooms', input.minBathrooms);
  append('minArea', input.minArea);
  append('maxArea', input.maxArea);
  append('verifiedOnly', input.verifiedOnly);
  append('sort', input.sort);
  append('limit', input.limit);
  append('cursor', input.cursor);
  append('withTotal', input.withTotal);

  return params.toString();
}

export const serverApi = {
  /**
   * Search results change as owners publish; 30 seconds is short enough to feel
   * live and long enough to absorb a burst of identical crawler requests.
   */
  searchProperties(input: SearchParamsInput): Promise<Paged<PropertySummary>> {
    return serverFetchPaged<PropertySummary>(`/properties?${buildSearchQuery(input)}`, {
      revalidate: 30,
    });
  },

  /**
   * Detail pages are the SEO surface, so they are rendered statically and
   * revalidated every 5 minutes (ISR). Crawlers and users get a cached HTML
   * document; the database is touched at most once per page per interval.
   */
  getProperty(slug: string): Promise<PropertyDetail> {
    return serverFetch<PropertyDetail>(`/properties/${encodeURIComponent(slug)}`, {
      revalidate: 300,
      tags: [`property:${slug}`],
    });
  },

  getSimilarProperties(slug: string, limit = 6): Promise<SimilarProperty[]> {
    return serverFetch<SimilarProperty[]>(
      `/properties/${encodeURIComponent(slug)}/similar?limit=${limit}`,
      { revalidate: 300 },
    );
  },

  /** Backed by a materialised view; safe to cache for a long while. */
  getCities(): Promise<City[]> {
    return serverFetch<City[]>('/properties/cities', { revalidate: 3600 });
  },

  getSitemapEntries(limit = 5000, offset = 0): Promise<Array<{ slug: string; updatedAt: string }>> {
    return serverFetch<Array<{ slug: string; updatedAt: string }>>(
      `/properties/sitemap?limit=${limit}&offset=${offset}`,
      { revalidate: 3600 },
    );
  },
};
