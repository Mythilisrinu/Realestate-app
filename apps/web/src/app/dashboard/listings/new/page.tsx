import { PropertyForm } from '@/components/property/property-form';
import { serverApi } from '@/lib/api-server';

export default async function NewListingPage() {
  // Cities come from the cached server client, so the form does not need a
  // client-side round-trip before it can render its city dropdown.
  const cities = await serverApi.getCities().catch(() => []);

  return (
    <div className="mx-auto max-w-4xl">
      <header className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight text-ink-900">Post a property</h1>
        <p className="mt-1 text-sm text-ink-500">
          Complete listings with photos receive noticeably more inquiries.
        </p>
      </header>

      <PropertyForm cities={cities} />
    </div>
  );
}
