'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '@/components/auth/auth-provider';
import { Alert, Button, Card, Field, Input } from '@/components/ui';
import { isApiError, toUserMessage } from '@/lib/api-error';

export function LoginForm() {
  const { login, status } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = searchParams.get('next') ?? '/dashboard';

  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  // Someone who is already signed in has no business on this page.
  useEffect(() => {
    if (status === 'authenticated') router.replace(next);
  }, [status, router, next]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setFieldErrors({});

    try {
      await login(form.email, form.password);
      router.replace(next);
      router.refresh();
    } catch (loginError) {
      if (isApiError(loginError)) setFieldErrors(loginError.fieldErrors);
      setError(toUserMessage(loginError));
      setSubmitting(false);
    }
  }

  return (
    <Card className="p-8">
      <h1 className="text-2xl font-semibold tracking-tight text-ink-900">Welcome back</h1>
      <p className="mt-1 text-sm text-ink-500">Sign in to manage your listings and inquiries.</p>

      <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
        {error && <Alert tone="danger">{error}</Alert>}

        <Field label="Email" htmlFor="email" error={fieldErrors.email} required>
          <Input
            id="email"
            type="email"
            value={form.email}
            invalid={Boolean(fieldErrors.email)}
            onChange={(event) => setForm({ ...form, email: event.target.value })}
            autoComplete="email"
            autoFocus
            required
          />
        </Field>

        <Field label="Password" htmlFor="password" error={fieldErrors.password} required>
          <Input
            id="password"
            type="password"
            value={form.password}
            invalid={Boolean(fieldErrors.password)}
            onChange={(event) => setForm({ ...form, password: event.target.value })}
            autoComplete="current-password"
            required
          />
        </Field>

        <Button type="submit" fullWidth size="lg" loading={submitting}>
          Sign in
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-ink-500">
        New to EstateHub?{' '}
        <Link href="/register" className="font-medium text-brand-600 hover:underline">
          Create an account
        </Link>
      </p>

      <div className="mt-6 rounded-lg bg-ink-50 p-3 text-center text-xs text-ink-500">
        Demo account — <span className="font-medium">demo@estatehub.dev</span> /{' '}
        <span className="font-medium">Password123</span>
      </div>
    </Card>
  );
}
