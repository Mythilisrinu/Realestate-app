import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MobileFilters, PropertyFilters } from '@/components/property/property-filters';
import { PropertyResults, PropertyResultsSkeleton } from '@/components/property/property-results';
import { SearchBar } from '@/components/property/search-bar';
import { Alert } from '@/components/ui';
import { buildSearchQuery, serverApi } from '@/lib/api-server';
import type {
  ListingType,
  Paged,
  PropertySummary,
  SearchParamsInput,
  SortOption,
} from '@/lib/types';

type RawSearchParams = Record<string, string | string[] | undefined>;

/**
 * Search results.
 *
 * Rendered on the server for every distinct filter combination, so a shared or
 * crawled URL returns fully-formed HTML rather than an empty shell — which is
 * the difference between these pages being indexable and not.
 */
export const dynamic = 'force-dynamic';

function readParams(params: RawSearchParams): SearchParamsInput {
  const single = (key: string): string | undefined => {
    const value = params[key];
    return Array.isArray(value) ? value[0] : value;
  };
  const list = (key: string): string[] | undefined => {
    const value = single(key);
    return value ? value.split(',').filter(Boolean) : undefined;
  };
  const number = (key: string): number | undefined => {
    const value = single(key);
    if (value === undefined || value === '') return undefined;
    const parsed = Number(value);
    // A junk value in the URL must not produce `NaN` in the API query string.
    return Number.isFinite(parsed) ? parsed : undefined;
  };

  return {
    q: single('q'),
    city: single('city'),
    listingType: single('listingType') as ListingType | undefined,
    propertyType: list('propertyType'),
    furnishing: list('furnishing'),
    amenities: list('amenities'),
    minPrice: number('minPrice'),
    maxPrice: number('maxPrice'),
    bedrooms: number('bedrooms'),
    minBathrooms: number('minBathrooms'),
    minArea: number('minArea'),
    maxArea: number('maxArea'),
    verifiedOnly: single('verifiedOnly') === 'true' ? true : undefined,
    sort: (single('sort') as SortOption | undefined) ?? 'newest',
    limit: 24,
    withTotal: true,
  };
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}): Promise<Metadata> {
  const params = await searchParams;
  const input = readParams(params);

  const cities = await serverApi.getCities().catch(() => []);
  const cityName = cities.find((city) => city.slug === input.city)?.name;

  const segments = [
    input.bedrooms ? `${input.bedrooms}+ BHK` : null,
    'Properties',
    input.listingType === 'RENT' ? 'for rent' : input.listingType === 'SALE' ? 'for sale' : null,
    cityName ? `in ${cityName}` : 'across India',
  ].filter(Boolean);

  const title = segments.join(' ');

  return {
    title,
    description: `Browse ${title.toLowerCase()} on EstateHub. Filter by budget, configuration, furnishing and amenities, and contact owners directly.`,
    // Filtered permutations are near-duplicate content; pointing them at the
    // canonical city view stops them competing with each other in the index.
    alternates: { canonical: input.city ? `/properties?city=${input.city}` : '/properties' },
    robots: {
      // A page of results is worth indexing; page 4 of a niche amenity filter
      // is crawl budget spent on nothing.
      index: !input.amenities?.length && !input.minPrice && !input.maxPrice,
      follow: true,
    },
  };
}

export default async function PropertiesPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const params = await searchParams;
  const input = readParams(params);
  const cities = await serverApi.getCities().catch(() => []);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-8 max-w-3xl">
        <SearchBar defaultValue={input.q ?? ''} />
      </div>

      <div className="lg:grid lg:grid-cols-[17rem_1fr] lg:gap-10">
        <div className="mb-6 flex items-center justify-between lg:hidden">
          <h1 className="text-xl font-semibold text-ink-900">Properties</h1>
          <MobileFilters cities={cities} />
        </div>

        <div className="hidden lg:block">
          <PropertyFilters cities={cities} />
        </div>

        <div>
          {/* Keyed on the query so a filter change remounts the results and
              shows the skeleton, rather than silently swapping content. */}
          <Suspense key={buildSearchQuery(input)} fallback={<PropertyResultsSkeleton />}>
            <Results input={input} />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

async function Results({ input }: { input: SearchParamsInput }) {
  const query = buildSearchQuery(input);

  // The fetch is wrapped, not the JSX: a failed search must not take down the
  // whole page — the filters stay usable and the user can retry.
  let page: Paged<PropertySummary> | null = null;
  try {
    page = await serverApi.searchProperties(input);
  } catch {
    page = null;
  }

  if (!page) {
    return (
      <Alert tone="danger" title="Could not load properties">
        The listing service is temporarily unavailable. Please refresh in a moment.
      </Alert>
    );
  }

  return (
    <PropertyResults
      // Remounts on every filter change, discarding pages appended under the
      // previous query — see property-results.tsx.
      key={query}
      initialItems={page.items}
      initialPageInfo={page.pageInfo}
      total={page.total}
      query={query}
    />
  );
}
