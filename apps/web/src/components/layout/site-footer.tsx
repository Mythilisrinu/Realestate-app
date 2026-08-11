import Link from 'next/link';
import { serverApi } from '@/lib/api-server';

/**
 * Server component: the popular-cities links are real internal links generated
 * from live data, which is worth more for crawl depth than a static list.
 * Failure here must never break the page, so it degrades to the static columns.
 */
export async function SiteFooter() {
  const cities = await serverApi.getCities().catch(() => []);
  const topCities = cities.filter((city) => city.listingCount > 0).slice(0, 8);

  return (
    <footer className="mt-20 border-t border-ink-100 bg-white">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-4 lg:px-8">
        <div>
          <div className="flex items-center gap-2 font-semibold text-ink-900">
            <span className="grid size-8 place-items-center rounded-lg bg-brand-600 text-sm font-bold text-white">
              EH
            </span>
            EstateHub
          </div>
          <p className="mt-3 max-w-xs text-sm text-ink-500">
            Verified property listings across India — buy, rent and connect with owners directly,
            without brokerage.
          </p>
        </div>

        <nav aria-label="Explore">
          <h2 className="text-sm font-semibold text-ink-900">Explore</h2>
          <ul className="mt-3 space-y-2 text-sm text-ink-500">
            <li>
              <Link href="/properties?listingType=SALE" className="hover:text-brand-600">
                Properties for sale
              </Link>
            </li>
            <li>
              <Link href="/properties?listingType=RENT" className="hover:text-brand-600">
                Properties for rent
              </Link>
            </li>
            <li>
              <Link href="/dashboard/listings/new" className="hover:text-brand-600">
                Post a property
              </Link>
            </li>
          </ul>
        </nav>

        <nav aria-label="Popular cities" className="md:col-span-2">
          <h2 className="text-sm font-semibold text-ink-900">Popular cities</h2>
          <ul className="mt-3 grid grid-cols-2 gap-2 text-sm text-ink-500 sm:grid-cols-3">
            {topCities.map((city) => (
              <li key={city.slug}>
                <Link href={`/properties?city=${city.slug}`} className="hover:text-brand-600">
                  {city.name}
                  <span className="ml-1 text-xs text-ink-400">
                    ({city.listingCount.toLocaleString('en-IN')})
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>

      <div className="border-t border-ink-100 px-4 py-6 text-center text-xs text-ink-400">
        © {new Date().getFullYear()} EstateHub. Built as a full-stack engineering assignment.
      </div>
    </footer>
  );
}
