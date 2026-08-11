import Link from 'next/link';
import { Button } from '@/components/ui';

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center px-4 text-center">
      <p className="text-6xl font-bold text-brand-200">404</p>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight text-ink-900">Page not found</h1>
      <p className="mt-2 text-sm text-ink-500">
        The listing you are looking for may have been removed or is no longer published.
      </p>
      <div className="mt-6 flex gap-3">
        <Link href="/properties">
          <Button>Browse properties</Button>
        </Link>
        <Link href="/">
          <Button variant="secondary">Go home</Button>
        </Link>
      </div>
    </div>
  );
}
