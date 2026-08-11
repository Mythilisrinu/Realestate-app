'use client';

import { useRouter, usePathname } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { Spinner } from '@/components/ui';
import { useAuth } from './auth-provider';

/**
 * Client-side gate for the owner dashboard.
 *
 * This is a UX affordance, not a security boundary — the API independently
 * authorises every request, and no protected data reaches the browser without
 * a valid access token. Its job is to redirect promptly instead of rendering an
 * empty dashboard that then fails with a wall of 401s.
 */
export function RequireAuth({ children }: { children: ReactNode }): ReactNode {
  const { status } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === 'anonymous') {
      // `next` preserves the intended destination across the login round-trip.
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [status, router, pathname]);

  if (status !== 'authenticated') {
    return (
      <div
        className="flex min-h-[50vh] items-center justify-center"
        role="status"
        aria-live="polite"
      >
        <Spinner className="size-8 text-brand-600" />
        <span className="sr-only">Checking your session…</span>
      </div>
    );
  }

  return <>{children}</>;
}
