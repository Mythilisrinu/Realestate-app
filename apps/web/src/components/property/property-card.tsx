import Image from 'next/image';
import Link from 'next/link';
import { Badge } from '@/components/ui';
import {
  formatArea,
  formatBedrooms,
  formatPrice,
  formatRelativeDate,
  humanise,
} from '@/lib/format';
import type { PropertySummary } from '@/lib/types';

/**
 * The single listing card, reused by search results, the similar-properties
 * carousel and the owner dashboard.
 *
 * It is a server component with no client JavaScript: the whole card is one
 * `<Link>`, so navigation, middle-click, "open in new tab" and keyboard focus
 * all work natively.
 */
export function PropertyCard({
  property,
  priority = false,
  badge,
}: {
  property: PropertySummary;
  /**
   * Set on the first row of results so `next/image` preloads them — those are
   * the images that determine Largest Contentful Paint.
   */
  priority?: boolean;
  badge?: React.ReactNode;
}) {
  const location = property.locality
    ? `${property.locality.name}, ${property.city.name}`
    : property.city.name;

  return (
    <article className="group h-full overflow-hidden rounded-card border border-ink-100 bg-white shadow-card transition-shadow hover:shadow-card-hover">
      <Link href={`/properties/${property.slug}`} className="flex h-full flex-col">
        <div className="relative aspect-[4/3] overflow-hidden bg-ink-100">
          {property.coverImage ? (
            <Image
              src={property.coverImage.url}
              alt={property.coverImage.altText ?? `${property.title} — ${location}`}
              fill
              // Tells the browser the rendered width per breakpoint so it can
              // pick the smallest adequate source instead of the largest.
              sizes="(min-width: 1280px) 24rem, (min-width: 768px) 33vw, 100vw"
              className="object-cover transition-transform duration-300 group-hover:scale-105"
              priority={priority}
            />
          ) : (
            <div className="grid size-full place-items-center text-sm text-ink-400">
              No photo available
            </div>
          )}

          <div className="absolute left-3 top-3 flex gap-1.5">
            <Badge tone="brand">{property.listingType === 'SALE' ? 'For sale' : 'For rent'}</Badge>
            {property.isVerified && <Badge tone="success">Verified</Badge>}
          </div>
          {badge && <div className="absolute right-3 top-3">{badge}</div>}
        </div>

        <div className="flex flex-1 flex-col p-4">
          <p className="text-lg font-semibold text-ink-900">
            {formatPrice(property.price, property.listingType)}
          </p>

          <h3 className="mt-1 line-clamp-2 text-sm font-medium text-ink-700 group-hover:text-brand-600">
            {property.title}
          </h3>

          <p className="mt-1 truncate text-sm text-ink-500">{location}</p>

          <dl className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-600">
            <div className="flex gap-1">
              <dt className="sr-only">Configuration</dt>
              <dd className="font-medium">
                {formatBedrooms(property.bedrooms, property.propertyType)}
              </dd>
            </div>
            {property.bathrooms > 0 && (
              <div className="flex gap-1 before:text-ink-300 before:content-['·']">
                <dt className="sr-only">Bathrooms</dt>
                <dd>{property.bathrooms} bath</dd>
              </div>
            )}
            <div className="flex gap-1 before:text-ink-300 before:content-['·']">
              <dt className="sr-only">Area</dt>
              <dd>{formatArea(property.areaSqft)}</dd>
            </div>
          </dl>

          <div className="mt-auto flex items-center justify-between pt-3 text-xs text-ink-400">
            <span>{humanise(property.propertyType)}</span>
            <time dateTime={property.publishedAt ?? property.createdAt}>
              {formatRelativeDate(property.publishedAt)}
            </time>
          </div>
        </div>
      </Link>
    </article>
  );
}

export function PropertyCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-card border border-ink-100 bg-white shadow-card">
      <div className="skeleton aspect-[4/3] rounded-none" />
      <div className="space-y-3 p-4">
        <div className="skeleton h-6 w-28" />
        <div className="skeleton h-4 w-full" />
        <div className="skeleton h-4 w-2/3" />
        <div className="skeleton h-3 w-40" />
      </div>
    </div>
  );
}
