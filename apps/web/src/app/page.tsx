import Link from 'next/link';
import { Suspense } from 'react';
import { PropertyCard, PropertyCardSkeleton } from '@/components/property/property-card';
import { SearchBar } from '@/components/property/search-bar';
import { Button, Card } from '@/components/ui';
import { serverApi } from '@/lib/api-server';
import { SITE_NAME } from '@/lib/constants';

/**
 * Home page.
 *
 * Statically rendered and revalidated hourly: the content is identical for
 * every visitor, so paying for a server render per request would be waste. The
 * two data-dependent sections stream in behind `<Suspense>`, so the hero and
 * search box paint immediately rather than waiting on the slowest query.
 */
export const revalidate = 3600;

export default function HomePage() {
  return (
    <>
      <section className="border-b border-ink-100 bg-gradient-to-b from-brand-50 to-white">
        <div className="mx-auto max-w-4xl px-4 py-16 text-center sm:px-6 sm:py-24">
          <h1 className="text-4xl font-bold tracking-tight text-ink-900 sm:text-5xl">
            Find a home you will actually want to live in
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-ink-600">
            Verified listings across 30 Indian cities. Talk to owners directly — no brokerage, no
            middlemen.
          </p>

          <div className="mx-auto mt-8 max-w-2xl">
            <SearchBar />
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-sm">
            <span className="text-ink-500">Popular:</span>
            {[
              { label: '2 BHK in Bengaluru', href: '/properties?city=bengaluru&bedrooms=2' },
              { label: 'Rentals in Pune', href: '/properties?city=pune&listingType=RENT' },
              { label: 'Villas in Goa', href: '/properties?city=goa&propertyType=VILLA' },
            ].map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="rounded-full border border-ink-200 bg-white px-3 py-1 text-ink-600 transition-colors hover:border-brand-300 hover:text-brand-600"
              >
                {link.label}
              </Link>
            ))}
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-7xl space-y-16 px-4 py-16 sm:px-6 lg:px-8">
        <Suspense fallback={<CitiesSkeleton />}>
          <PopularCities />
        </Suspense>

        <Suspense fallback={<FeaturedSkeleton />}>
          <FeaturedListings />
        </Suspense>

        <ValueProps />
      </div>
    </>
  );
}

async function PopularCities() {
  const cities = await serverApi.getCities().catch(() => []);
  const top = cities.filter((city) => city.listingCount > 0).slice(0, 8);

  if (top.length === 0) return null;

  return (
    <section aria-labelledby="cities-heading">
      <h2 id="cities-heading" className="text-2xl font-semibold tracking-tight text-ink-900">
        Explore by city
      </h2>
      <p className="mt-1 text-sm text-ink-500">
        Counts come from a materialised view, refreshed every few minutes.
      </p>

      <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {top.map((city) => (
          <li key={city.slug}>
            <Link
              href={`/properties?city=${city.slug}`}
              className="block rounded-card border border-ink-100 bg-white p-4 shadow-card transition-shadow hover:shadow-card-hover"
            >
              <p className="font-medium text-ink-900">{city.name}</p>
              <p className="text-xs text-ink-500">{city.state}</p>
              <p className="mt-2 text-sm font-medium text-brand-600">
                {city.listingCount.toLocaleString('en-IN')} listings
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function FeaturedListings() {
  const page = await serverApi
    .searchProperties({ sort: 'newest', limit: 6, verifiedOnly: true })
    .catch(() => ({ items: [], pageInfo: { nextCursor: null, hasNextPage: false, limit: 6 } }));

  if (page.items.length === 0) return null;

  return (
    <section aria-labelledby="featured-heading">
      <div className="flex items-end justify-between">
        <div>
          <h2 id="featured-heading" className="text-2xl font-semibold tracking-tight text-ink-900">
            Recently verified
          </h2>
          <p className="mt-1 text-sm text-ink-500">
            Listings our team has checked for authenticity.
          </p>
        </div>
        <Link href="/properties?verifiedOnly=true" className="hidden sm:block">
          <Button variant="secondary" size="sm">
            View all
          </Button>
        </Link>
      </div>

      <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {page.items.map((property, index) => (
          <PropertyCard key={property.id} property={property} priority={index < 3} />
        ))}
      </div>
    </section>
  );
}

function ValueProps() {
  const items = [
    {
      title: 'Direct to owner',
      body: 'Every inquiry goes straight to the person who owns the property. No call centres, no brokerage.',
    },
    {
      title: 'Built for scale',
      body: 'Keyset pagination and targeted indexes keep search fast whether the catalogue holds 500 listings or 500,000.',
    },
    {
      title: 'Spam-resistant',
      body: 'Inquiries are authenticated, rate-limited, quota-bounded and deduplicated at the database level.',
    },
  ];

  return (
    <section aria-labelledby="value-heading">
      <h2 id="value-heading" className="sr-only">
        Why {SITE_NAME}
      </h2>
      <div className="grid gap-5 sm:grid-cols-3">
        {items.map((item) => (
          <Card key={item.title} className="p-6">
            <h3 className="font-semibold text-ink-900">{item.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-ink-600">{item.body}</p>
          </Card>
        ))}
      </div>
    </section>
  );
}

function CitiesSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-busy="true">
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="skeleton h-28" />
      ))}
    </div>
  );
}

function FeaturedSkeleton() {
  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
      {Array.from({ length: 6 }, (_, index) => (
        <PropertyCardSkeleton key={index} />
      ))}
    </div>
  );
}
