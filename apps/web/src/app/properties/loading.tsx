import { PropertyResultsSkeleton } from '@/components/property/property-results';

/**
 * Route-level loading UI. Next streams this instantly on navigation, so the
 * user sees the page frame and skeleton cards rather than a stalled browser.
 */
export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="skeleton mb-8 h-16 max-w-3xl rounded-xl" />
      <div className="lg:grid lg:grid-cols-[17rem_1fr] lg:gap-10">
        <div className="hidden space-y-4 lg:block">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="skeleton h-24 w-full" />
          ))}
        </div>
        <PropertyResultsSkeleton />
      </div>
    </div>
  );
}
