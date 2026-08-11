'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Button } from '@/components/ui';

/**
 * Root error boundary.
 *
 * Catches anything thrown during rendering below the layout and offers a real
 * recovery path (`reset()` re-renders the segment) rather than a blank page.
 * The digest is the server-side correlation id — surfacing it is what lets
 * support tie a user's report to the actual stack trace in the logs.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();

  useEffect(() => {
    // Where a real deployment would forward to Sentry/Datadog.
    console.error('Unhandled application error', error);
  }, [error]);

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center px-4 text-center">
      <p className="text-5xl" aria-hidden="true">
        ⚠️
      </p>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight text-ink-900">
        Something went wrong
      </h1>
      <p className="mt-2 text-sm text-ink-500">
        We hit an unexpected error loading this page. Trying again usually resolves it.
      </p>

      {error.digest && (
        <p className="mt-4 rounded-md bg-ink-100 px-3 py-1.5 font-mono text-xs text-ink-500">
          Reference: {error.digest}
        </p>
      )}

      <div className="mt-6 flex gap-3">
        <Button onClick={reset}>Try again</Button>
        <Button variant="secondary" onClick={() => router.push('/')}>
          Go home
        </Button>
      </div>
    </div>
  );
}
