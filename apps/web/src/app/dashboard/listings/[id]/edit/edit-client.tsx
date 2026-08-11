'use client';

import { useEffect, useState } from 'react';
import { PropertyForm } from '@/components/property/property-form';
import { Alert, Skeleton } from '@/components/ui';
import { api } from '@/lib/api-client';
import { toUserMessage } from '@/lib/api-error';
import type { City, PropertyDetail } from '@/lib/types';

export function EditListingClient({ propertyId, cities }: { propertyId: string; cities: City[] }) {
  const [property, setProperty] = useState<PropertyDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    api
      .getMyProperty(propertyId)
      .then((result) => {
        if (!cancelled) setProperty(result);
      })
      .catch((loadError: unknown) => {
        if (!cancelled) setError(toUserMessage(loadError));
      });

    return () => {
      cancelled = true;
    };
  }, [propertyId]);

  if (error) {
    return (
      <Alert tone="danger" title="Could not load this listing">
        {error}
      </Alert>
    );
  }

  if (!property) {
    return (
      <div className="space-y-6" aria-busy="true">
        <Skeleton className="h-64 w-full rounded-card" />
        <Skeleton className="h-48 w-full rounded-card" />
        <Skeleton className="h-64 w-full rounded-card" />
      </div>
    );
  }

  return <PropertyForm cities={cities} existing={property} />;
}
