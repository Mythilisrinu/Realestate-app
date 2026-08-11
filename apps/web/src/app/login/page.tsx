import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginForm } from './login-form';

export const metadata: Metadata = {
  title: 'Sign in',
  description: 'Sign in to manage your property listings and inquiries on EstateHub.',
  // Auth screens carry no content worth indexing and would only dilute the site.
  robots: { index: false, follow: false },
};

export default function LoginPage() {
  return (
    <div className="mx-auto flex min-h-[70vh] max-w-md flex-col justify-center px-4 py-12">
      {/* `useSearchParams` inside the form forces a Suspense boundary. */}
      <Suspense fallback={<div className="skeleton h-96 w-full rounded-card" />}>
        <LoginForm />
      </Suspense>
    </div>
  );
}
