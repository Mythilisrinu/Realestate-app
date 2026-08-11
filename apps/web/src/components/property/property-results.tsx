'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PropertyCard, PropertyCardSkeleton } from './property-card';
import { Alert, Button, EmptyState } from '@/components/ui';
import { api } from '@/lib/api-client';
import { toUserMessage } from '@/lib/api-error';
import { formatCount } from '@/lib/format';
import type { PageInfo, PropertySummary } from '@/lib/types';

/**
 * Results grid with cursor-driven "load more".
 *
 * The first page is rendered on the server and handed in as props, so the page
 * is complete and indexable on first paint; this component only appends
 * subsequent pages. Because the API uses keyset pagination, page 50 costs the
 * same as page 2 — which is exactly what makes infinite loading viable over a
 * 50,000-row catalogue where OFFSET would degrade with depth.
 *
 * The parent keys this component on the query string, so a filter change
 * remounts it with fresh props. That is why there is no effect syncing state
 * back from props — remounting *is* the reset, and it cannot get out of step.
 */
export function PropertyResults({
  initialItems,
  initialPageInfo,
  total,
  query,
}: {
  initialItems: PropertySummary[];
  initialPageInfo: PageInfo;
  total?: { value: number; capped: boolean } | undefined;
  query: string;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initialItems);
  const [pageInfo, setPageInfo] = useState(initialPageInfo);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadMore(): Promise<void> {
    if (!pageInfo.nextCursor || loading) return;

    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams(query);
      params.set('cursor', pageInfo.nextCursor);
      params.delete('withTotal'); // the count does not change between pages

      const page = await api.searchProperties(params.toString());
      setItems((current) => [...current, ...page.items]);
      setPageInfo(page.pageInfo);
    } catch (loadError) {
      setError(toUserMessage(loadError));
    } finally {
      setLoading(false);
    }
  }

  if (items.length === 0) {
    return (
      <EmptyState
        title="No properties match these filters"
        description="Try widening your budget, removing an amenity, or searching a nearby city."
        action={
          <Button variant="secondary" onClick={() => router.push('/properties')}>
            Clear filters
          </Button>
        }
      />
    );
  }

  return (
    <div>
      <p className="mb-4 text-sm text-ink-500" aria-live="polite">
        {total
          ? `${formatCount(total.value, total.capped)} properties found`
          : `Showing ${items.length} properties`}
      </p>

      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((property, index) => (
          <PropertyCard
            key={property.id}
            property={property}
            // Only the first row is LCP-relevant; preloading more would compete
            // for bandwidth with the images actually on screen.
            priority={index < 3}
          />
        ))}

        {loading &&
          Array.from({ length: 3 }, (_, index) => (
            <PropertyCardSkeleton key={`skeleton-${index}`} />
          ))}
      </div>

      {error && (
        <div className="mt-6">
          <Alert tone="danger" title="Could not load more results">
            {error}
          </Alert>
        </div>
      )}

      {pageInfo.hasNextPage && (
        <div className="mt-8 flex justify-center">
          <Button variant="secondary" size="lg" loading={loading} onClick={() => void loadMore()}>
            {loading ? 'Loading…' : 'Load more properties'}
          </Button>
        </div>
      )}

      {!pageInfo.hasNextPage && items.length > initialPageInfo.limit && (
        <p className="mt-8 text-center text-sm text-ink-400">
          You have reached the end of the list.
        </p>
      )}
    </div>
  );
}

export function PropertyResultsSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">
      {Array.from({ length: count }, (_, index) => (
        <PropertyCardSkeleton key={index} />
      ))}
    </div>
  );
}
