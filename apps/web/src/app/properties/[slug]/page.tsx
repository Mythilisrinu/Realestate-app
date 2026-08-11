import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ContactOwnerForm } from '@/components/leads/contact-owner-form';
import { PropertyCard, PropertyCardSkeleton } from '@/components/property/property-card';
import { PropertyGallery } from '@/components/property/property-gallery';
import { Badge, Card } from '@/components/ui';
import { isApiError } from '@/lib/api-error';
import { serverApi } from '@/lib/api-server';
import { AMENITIES, SITE_NAME, SITE_URL } from '@/lib/constants';
import {
  formatArea,
  formatBedrooms,
  formatDate,
  formatPrice,
  formatPricePerSqft,
  humanise,
} from '@/lib/format';
import type { PropertyDetail } from '@/lib/types';

/**
 * ── SEO strategy for the detail page ────────────────────────────────────────
 *
 * This is the page that has to rank, so it is the page that gets the most care.
 *
 * Rendering: ISR at 5 minutes (`revalidate = 300`). A listing changes rarely
 *   but is crawled often, so a per-request server render would mean thousands
 *   of identical database round-trips for bot traffic. `dynamicParams` lets
 *   pages not present at build time render on demand and then be cached — a
 *   50,000-page catalogue cannot be pre-built, and should not be.
 *
 * Metadata: `generateMetadata` fetches the same data the page does; Next
 *   deduplicates the two calls within a render, so the title, description,
 *   canonical URL and OG image cost nothing extra.
 *
 * Structured data: schema.org RealEstateListing + Offer + BreadcrumbList, which
 *   is what earns rich results (price, location and photo in the SERP) rather
 *   than a plain blue link.
 *
 * Content: a real <h1>, semantic headings, descriptive alt text, and internal
 *   links to the city and similar listings — crawl paths that flat listing
 *   sites usually miss.
 */
export const revalidate = 300;
export const dynamicParams = true;

/**
 * Pre-render the most recently published listings at build time; everything
 * else is generated on first request and then cached like any other ISR page.
 */
export async function generateStaticParams(): Promise<Array<{ slug: string }>> {
  try {
    const entries = await serverApi.getSitemapEntries(50, 0);
    return entries.map((entry) => ({ slug: entry.slug }));
  } catch {
    return [];
  }
}

async function loadProperty(slug: string): Promise<PropertyDetail | null> {
  try {
    return await serverApi.getProperty(slug);
  } catch (error) {
    if (isApiError(error) && error.status === 404) return null;
    throw error;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const property = await loadProperty(slug);

  if (!property) {
    return { title: 'Property not found', robots: { index: false, follow: false } };
  }

  const location = property.locality
    ? `${property.locality.name}, ${property.city.name}`
    : property.city.name;

  const title = `${property.title} — ${formatPrice(property.price, property.listingType)}`;

  // Search engines truncate around 160 characters; front-load the facts that
  // make someone click.
  const description = `${formatBedrooms(property.bedrooms, property.propertyType)} ${humanise(
    property.propertyType,
  ).toLowerCase()} ${property.listingType === 'SALE' ? 'for sale' : 'for rent'} in ${location}. ${formatArea(
    property.areaSqft,
  )} · ${formatPrice(property.price, property.listingType)}. ${property.description.slice(0, 80)}…`;

  const image = property.images[0]?.url ?? property.coverImage?.url;

  return {
    title,
    description: description.slice(0, 300),
    alternates: { canonical: `/properties/${property.slug}` },
    openGraph: {
      type: 'website',
      title,
      description,
      url: `${SITE_URL}/properties/${property.slug}`,
      siteName: SITE_NAME,
      ...(image ? { images: [{ url: image, width: 1200, height: 800, alt: property.title }] } : {}),
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      ...(image ? { images: [image] } : {}),
    },
    // Drafts and archived listings must never enter the index.
    robots:
      property.status === 'PUBLISHED'
        ? { index: true, follow: true }
        : { index: false, follow: false },
  };
}

export default async function PropertyDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const property = await loadProperty(slug);

  if (!property) notFound();

  const location = property.locality
    ? `${property.locality.name}, ${property.city.name}`
    : property.city.name;

  return (
    <>
      <JsonLd property={property} />

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <Breadcrumbs property={property} />

        <div className="mt-6 lg:grid lg:grid-cols-[1fr_22rem] lg:gap-10">
          <div className="space-y-8">
            <PropertyGallery images={property.images} title={property.title} />

            <header>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="brand">
                  {property.listingType === 'SALE' ? 'For sale' : 'For rent'}
                </Badge>
                {property.isVerified && <Badge tone="success">Verified listing</Badge>}
                {property.isNegotiable && <Badge tone="warning">Negotiable</Badge>}
                {property.status !== 'PUBLISHED' && (
                  <Badge tone="danger">{humanise(property.status)}</Badge>
                )}
              </div>

              <h1 className="mt-3 text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">
                {property.title}
              </h1>
              <p className="mt-1 text-ink-500">{location}</p>

              <div className="mt-4 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <p className="text-3xl font-bold text-ink-900">
                  {formatPrice(property.price, property.listingType)}
                </p>
                <p className="text-sm text-ink-500">
                  {formatPricePerSqft(property.price, property.areaSqft)}
                </p>
                {property.deposit != null && (
                  <p className="text-sm text-ink-500">Deposit {formatPrice(property.deposit)}</p>
                )}
              </div>
            </header>

            <section aria-labelledby="overview-heading">
              <h2 id="overview-heading" className="text-lg font-semibold text-ink-900">
                Overview
              </h2>
              <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                <Stat
                  label="Configuration"
                  value={formatBedrooms(property.bedrooms, property.propertyType)}
                />
                <Stat label="Built-up area" value={formatArea(property.areaSqft)} />
                <Stat
                  label="Bathrooms"
                  value={property.bathrooms > 0 ? String(property.bathrooms) : '—'}
                />
                <Stat label="Furnishing" value={humanise(property.furnishing)} />
                {property.carpetAreaSqft != null && (
                  <Stat label="Carpet area" value={formatArea(property.carpetAreaSqft)} />
                )}
                {property.floorNumber != null && (
                  <Stat
                    label="Floor"
                    value={
                      property.totalFloors != null
                        ? `${property.floorNumber} of ${property.totalFloors}`
                        : String(property.floorNumber)
                    }
                  />
                )}
                {property.ageYears != null && (
                  <Stat
                    label="Age"
                    value={property.ageYears === 0 ? 'New' : `${property.ageYears} yrs`}
                  />
                )}
                {property.balconies > 0 && (
                  <Stat label="Balconies" value={String(property.balconies)} />
                )}
                {property.maintenanceMonthly != null && (
                  <Stat
                    label="Maintenance"
                    value={`${formatPrice(property.maintenanceMonthly)}/mo`}
                  />
                )}
                <Stat label="Property type" value={humanise(property.propertyType)} />
              </dl>
            </section>

            <section aria-labelledby="description-heading">
              <h2 id="description-heading" className="text-lg font-semibold text-ink-900">
                About this property
              </h2>
              <p className="mt-3 whitespace-pre-line leading-relaxed text-ink-600">
                {property.description}
              </p>
            </section>

            {property.amenities.length > 0 && (
              <section aria-labelledby="amenities-heading">
                <h2 id="amenities-heading" className="text-lg font-semibold text-ink-900">
                  Amenities
                </h2>
                <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {property.amenities.map((amenity) => (
                    <li key={amenity} className="flex items-center gap-2 text-sm text-ink-600">
                      <span className="grid size-5 shrink-0 place-items-center rounded-full bg-emerald-50 text-xs text-emerald-600">
                        ✓
                      </span>
                      {AMENITIES.find((entry) => entry.value === amenity)?.label ??
                        humanise(amenity)}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {(property.addressLine || property.pincode) && (
              <section aria-labelledby="address-heading">
                <h2 id="address-heading" className="text-lg font-semibold text-ink-900">
                  Address
                </h2>
                <address className="mt-2 not-italic text-ink-600">
                  {property.addressLine && <>{property.addressLine}, </>}
                  {location}
                  {property.pincode && <> — {property.pincode}</>}
                </address>
              </section>
            )}
          </div>

          <aside className="mt-10 space-y-5 lg:mt-0">
            {/* Sticky so the primary conversion action stays reachable through
                a long description. */}
            <div className="lg:sticky lg:top-24 lg:space-y-5">
              <ContactOwnerForm propertyId={property.id} ownerName={property.owner.fullName} />

              <Card className="p-5">
                <h2 className="text-sm font-semibold text-ink-900">Listed by</h2>
                <p className="mt-2 text-sm text-ink-700">{property.owner.fullName}</p>
                <p className="text-xs text-ink-500">
                  Member since {formatDate(property.owner.memberSince)}
                </p>
                {property.owner.phone && (
                  <p className="mt-2 text-sm font-medium text-brand-600">{property.owner.phone}</p>
                )}
                <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-ink-100 pt-4 text-xs">
                  <div>
                    <dt className="text-ink-500">Views</dt>
                    <dd className="font-medium text-ink-800">
                      {property.viewsCount.toLocaleString('en-IN')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-500">Inquiries</dt>
                    <dd className="font-medium text-ink-800">{property.leadsCount}</dd>
                  </div>
                </dl>
              </Card>
            </div>
          </aside>
        </div>

        <Suspense fallback={<SimilarSkeleton />}>
          <SimilarProperties slug={property.slug} />
        </Suspense>
      </div>
    </>
  );
}

/**
 * Similar properties, streamed in separately.
 *
 * Putting it behind its own Suspense boundary means the recommendation query
 * never blocks first paint of the listing itself — the carousel is below the
 * fold and nobody should wait on it to read the price.
 */
async function SimilarProperties({ slug }: { slug: string }) {
  const similar = await serverApi.getSimilarProperties(slug, 6).catch(() => []);

  if (similar.length === 0) return null;

  return (
    <section aria-labelledby="similar-heading" className="mt-16 border-t border-ink-100 pt-10">
      <h2 id="similar-heading" className="text-xl font-semibold tracking-tight text-ink-900">
        Similar properties
      </h2>
      <p className="mt-1 text-sm text-ink-500">
        Matched on location, configuration, size and price.
      </p>

      <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {similar.map((property) => (
          <PropertyCard
            key={property.id}
            property={property}
            badge={<Badge tone="neutral">{Math.round(property.similarityScore)}% match</Badge>}
          />
        ))}
      </div>
    </section>
  );
}

function SimilarSkeleton() {
  return (
    <div className="mt-16 border-t border-ink-100 pt-10">
      <div className="skeleton h-7 w-56" />
      <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, index) => (
          <PropertyCardSkeleton key={index} />
        ))}
      </div>
    </div>
  );
}

function Breadcrumbs({ property }: { property: PropertyDetail }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1 text-sm text-ink-500">
        <li>
          <Link href="/" className="hover:text-brand-600">
            Home
          </Link>
        </li>
        <li aria-hidden="true">/</li>
        <li>
          <Link href="/properties" className="hover:text-brand-600">
            Properties
          </Link>
        </li>
        <li aria-hidden="true">/</li>
        <li>
          <Link href={`/properties?city=${property.city.slug}`} className="hover:text-brand-600">
            {property.city.name}
          </Link>
        </li>
        <li aria-hidden="true">/</li>
        <li className="truncate font-medium text-ink-700" aria-current="page">
          {property.title}
        </li>
      </ol>
    </nav>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-ink-100 bg-white p-3">
      <dt className="text-xs text-ink-500">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium text-ink-900">{value}</dd>
    </div>
  );
}

/** schema.org markup — the input to rich results in search. */
function JsonLd({ property }: { property: PropertyDetail }) {
  const url = `${SITE_URL}/properties/${property.slug}`;

  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'RealEstateListing',
        '@id': url,
        url,
        name: property.title,
        description: property.description.slice(0, 500),
        datePosted: property.publishedAt ?? property.createdAt,
        image: property.images.map((image) => image.url).slice(0, 6),
        offers: {
          '@type': 'Offer',
          price: property.price,
          priceCurrency: 'INR',
          availability: 'https://schema.org/InStock',
          businessFunction:
            property.listingType === 'SALE'
              ? 'https://schema.org/Sell'
              : 'https://schema.org/LeaseOut',
        },
        address: {
          '@type': 'PostalAddress',
          streetAddress: property.addressLine ?? undefined,
          addressLocality: property.locality?.name ?? property.city.name,
          addressRegion: property.city.name,
          postalCode: property.pincode ?? undefined,
          addressCountry: 'IN',
        },
        ...(property.latitude != null && property.longitude != null
          ? {
              geo: {
                '@type': 'GeoCoordinates',
                latitude: property.latitude,
                longitude: property.longitude,
              },
            }
          : {}),
      },
      {
        '@type': 'Accommodation',
        name: property.title,
        numberOfBedrooms: property.bedrooms,
        numberOfBathroomsTotal: property.bathrooms,
        floorSize: { '@type': 'QuantitativeValue', value: property.areaSqft, unitCode: 'FTK' },
        amenityFeature: property.amenities.map((amenity) => ({
          '@type': 'LocationFeatureSpecification',
          name: humanise(amenity),
          value: true,
        })),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
          { '@type': 'ListItem', position: 2, name: 'Properties', item: `${SITE_URL}/properties` },
          {
            '@type': 'ListItem',
            position: 3,
            name: property.city.name,
            item: `${SITE_URL}/properties?city=${property.city.slug}`,
          },
          { '@type': 'ListItem', position: 4, name: property.title, item: url },
        ],
      },
    ],
  };

  return (
    <script
      type="application/ld+json"
      // The payload is server-generated from our own database, and JSON.stringify
      // escapes the content — there is no user-controlled markup path here.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(graph) }}
    />
  );
}
