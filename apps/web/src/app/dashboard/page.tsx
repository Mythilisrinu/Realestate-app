'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PropertyCard, PropertyCardSkeleton } from '@/components/property/property-card';
import { Alert, Badge, Button, EmptyState, Select } from '@/components/ui';
import { api } from '@/lib/api-client';
import { toUserMessage } from '@/lib/api-error';
import type { OwnedPropertySummary, PageInfo, PropertyStatus } from '@/lib/types';

const STATUS_TONES: Record<PropertyStatus, 'brand' | 'neutral' | 'success' | 'warning' | 'danger'> =
  {
    PUBLISHED: 'success',
    DRAFT: 'warning',
    ARCHIVED: 'neutral',
    SOLD: 'brand',
    RENTED: 'brand',
  };

/**
 * Owner's listings.
 *
 * A client component: the data is per-user and mutable, so caching it at the
 * edge would be wrong, and the page needs optimistic delete plus incremental
 * loading. Everything it renders is already authorised server-side.
 */
export default function DashboardPage() {
  const [statusFilter, setStatusFilter] = useState('');

  return (
    <div>
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink-900">My listings</h1>
          <p className="mt-1 text-sm text-ink-500">Create, edit and retire your properties.</p>
        </div>

        <div className="flex items-center gap-3">
          <Select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            aria-label="Filter by status"
            className="w-44"
          >
            <option value="">All statuses</option>
            <option value="PUBLISHED">Published</option>
            <option value="DRAFT">Draft</option>
            <option value="SOLD">Sold</option>
            <option value="RENTED">Rented</option>
            <option value="ARCHIVED">Archived</option>
          </Select>
          <Link href="/dashboard/listings/new">
            <Button>Post property</Button>
          </Link>
        </div>
      </header>

      {/* Keyed on the filter, so changing it remounts the list in its natural
          loading state instead of an effect writing `loading = true` back into
          a component that is already rendered. */}
      <OwnedListings key={statusFilter} status={statusFilter} />
    </div>
  );
}

function OwnedListings({ status }: { status: string }) {
  const [items, setItems] = useState<OwnedPropertySummary[]>([]);
  const [pageInfo, setPageInfo] = useState<PageInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const page = await api.listMyProperties(status ? { status } : {});
        if (cancelled) return;
        setItems(page.items);
        setPageInfo(page.pageInfo);
      } catch (loadError) {
        if (!cancelled) setError(toUserMessage(loadError));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [status]);

  async function loadMore(): Promise<void> {
    if (!pageInfo?.nextCursor || loadingMore) return;

    setLoadingMore(true);
    try {
      const page = await api.listMyProperties({
        ...(status ? { status } : {}),
        cursor: pageInfo.nextCursor,
      });
      setItems((current) => [...current, ...page.items]);
      setPageInfo(page.pageInfo);
    } catch (loadError) {
      setError(toUserMessage(loadError));
    } finally {
      setLoadingMore(false);
    }
  }

  async function remove(property: OwnedPropertySummary): Promise<void> {
    if (
      !window.confirm(
        `Remove “${property.title}”? It will stop appearing in search, but its inquiry history is kept.`,
      )
    ) {
      return;
    }

    // Optimistic: the card disappears immediately, and comes back if the
    // request fails, so the UI never claims something that did not happen.
    const snapshot = items;
    setItems((current) => current.filter((entry) => entry.id !== property.id));

    try {
      await api.deleteProperty(property.id);
    } catch (deleteError) {
      setItems(snapshot);
      setError(toUserMessage(deleteError));
    }
  }

  if (loading) {
    return (
      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">
        {Array.from({ length: 3 }, (_, index) => (
          <PropertyCardSkeleton key={index} />
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <>
        {error && (
          <div className="mb-6">
            <Alert tone="danger">{error}</Alert>
          </div>
        )}
        <EmptyState
          title="No listings yet"
          description="Post your first property and it will be live for buyers within seconds."
          action={
            <Link href="/dashboard/listings/new">
              <Button>Post your first property</Button>
            </Link>
          }
        />
      </>
    );
  }

  return (
    <>
      {error && (
        <div className="mb-6">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((property) => (
          <div key={property.id} className="space-y-2">
            <PropertyCard
              property={property}
              badge={<Badge tone={STATUS_TONES[property.status]}>{property.status}</Badge>}
            />
            <div className="flex gap-2">
              <Link href={`/dashboard/listings/${property.id}/edit`} className="flex-1">
                <Button variant="secondary" size="sm" fullWidth>
                  Edit
                </Button>
              </Link>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void remove(property)}
                disabled={property.status === 'ARCHIVED'}
                className="text-danger-500"
              >
                Remove
              </Button>
            </div>
          </div>
        ))}
      </div>

      {pageInfo?.hasNextPage && (
        <div className="mt-8 flex justify-center">
          <Button variant="secondary" loading={loadingMore} onClick={() => void loadMore()}>
            Load more
          </Button>
        </div>
      )}
    </>
  );
}
