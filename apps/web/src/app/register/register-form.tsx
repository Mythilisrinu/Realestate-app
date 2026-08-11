'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '@/components/auth/auth-provider';
import { Alert, Button, Card, Field, Input } from '@/components/ui';
import { isApiError, toUserMessage } from '@/lib/api-error';

/**
 * Password rules are mirrored from the API's Zod schema and shown as a live
 * checklist. Telling someone what is missing while they type beats rejecting
 * their submission and making them guess which rule they broke.
 */
const RULES = [
  { label: 'At least 10 characters', test: (value: string) => value.length >= 10 },
  { label: 'One lowercase letter', test: (value: string) => /[a-z]/.test(value) },
  { label: 'One uppercase letter', test: (value: string) => /[A-Z]/.test(value) },
  { label: 'One number', test: (value: string) => /[0-9]/.test(value) },
];

export function RegisterForm() {
  const { register } = useAuth();
  const router = useRouter();

  const [form, setForm] = useState({ fullName: '', email: '', phone: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const ruleState = useMemo(
    () => RULES.map((rule) => ({ ...rule, passed: rule.test(form.password) })),
    [form.password],
  );
  const passwordValid = ruleState.every((rule) => rule.passed);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setFieldErrors({});

    try {
      await register({
        fullName: form.fullName,
        email: form.email,
        password: form.password,
        ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
      });
      router.replace('/dashboard');
      router.refresh();
    } catch (registerError) {
      if (isApiError(registerError)) setFieldErrors(registerError.fieldErrors);
      setError(toUserMessage(registerError));
      setSubmitting(false);
    }
  }

  return (
    <Card className="p-8">
      <h1 className="text-2xl font-semibold tracking-tight text-ink-900">Create your account</h1>
      <p className="mt-1 text-sm text-ink-500">
        List properties, track inquiries and contact owners.
      </p>
      <form onSubmit={handleSubmit} className="mt-4 space-y-4" noValidate>
        {error && <Alert tone="danger">{error}</Alert>}

        <Field label="Full name" htmlFor="fullName" error={fieldErrors.fullName} required>
          <Input
            id="fullName"
            value={form.fullName}
            invalid={Boolean(fieldErrors.fullName)}
            onChange={(event) => setForm({ ...form, fullName: event.target.value })}
            autoComplete="name"
            autoFocus
            required
          />
        </Field>

        <Field label="Email" htmlFor="email" error={fieldErrors.email} required>
          <Input
            id="email"
            type="email"
            value={form.email}
            invalid={Boolean(fieldErrors.email)}
            onChange={(event) => setForm({ ...form, email: event.target.value })}
            autoComplete="email"
            required
          />
        </Field>

        <Field
          label="Phone"
          htmlFor="phone"
          error={fieldErrors.phone}
          hint="Optional — buyers reach you through the platform either way."
        >
          <Input
            id="phone"
            type="tel"
            value={form.phone}
            invalid={Boolean(fieldErrors.phone)}
            onChange={(event) => setForm({ ...form, phone: event.target.value })}
            autoComplete="tel"
            placeholder="+919876543210"
          />
        </Field>

        <Field label="Password" htmlFor="password" error={fieldErrors.password} required>
          <Input
            id="password"
            type="password"
            value={form.password}
            invalid={Boolean(fieldErrors.password)}
            onChange={(event) => setForm({ ...form, password: event.target.value })}
            autoComplete="new-password"
            required
          />
        </Field>

        <ul className="grid grid-cols-2 gap-1.5 text-xs">
          {ruleState.map((rule) => (
            <li key={rule.label} className={rule.passed ? 'text-emerald-600' : 'text-ink-400'}>
              <span aria-hidden="true">{rule.passed ? '✓' : '○'}</span> {rule.label}
            </li>
          ))}
        </ul>

        <Button type="submit" fullWidth size="lg" loading={submitting} disabled={!passwordValid}>
          Create account
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-ink-500">
        Already have an account?{' '}
        <Link href="/login" className="font-medium text-brand-600 hover:underline">
          Sign in
        </Link>
      </p>
    </Card>
  );
}
