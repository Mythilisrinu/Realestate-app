import { serverApi } from '@/lib/api-server';
import { EditListingClient } from './edit-client';

export default async function EditListingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const cities = await serverApi.getCities().catch(() => []);

  return (
    <div className="mx-auto max-w-4xl">
      <header className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight text-ink-900">Edit listing</h1>
        <p className="mt-1 text-sm text-ink-500">Changes go live as soon as you save.</p>
      </header>

      {/* The listing itself is fetched client-side: it is owner-scoped data
          behind a bearer token, and the token deliberately never leaves the
          browser. Cities, being public, are already server-rendered above. */}
      <EditListingClient propertyId={id} cities={cities} />
    </div>
  );
}
