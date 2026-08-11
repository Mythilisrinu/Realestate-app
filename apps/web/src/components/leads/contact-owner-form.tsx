'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useAuth } from '@/components/auth/auth-provider';
import { Alert, Button, Card, Field, Input, Textarea } from '@/components/ui';
import { api } from '@/lib/api-client';
import { isApiError, toUserMessage } from '@/lib/api-error';

type SubmitState = 'idle' | 'submitting' | 'sent' | 'duplicate';

/**
 * Inquiry form on the property detail page.
 *
 * It mirrors the API's protections client-side so the user gets fast feedback,
 * while treating the server as the authority:
 *   - the honeypot `website` field is rendered but hidden from humans,
 *   - a 409 DUPLICATE_INQUIRY renders as a reassuring state rather than an
 *     error ("the owner already has your details"), because from the user's
 *     point of view nothing went wrong,
 *   - 429 surfaces the server's own message, which explains the actual limit.
 */
export function ContactOwnerForm({
  propertyId,
  ownerName,
}: {
  propertyId: string;
  ownerName: string;
}) {
  const { user, status } = useAuth();
  const [state, setState] = useState<SubmitState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState({ name: '', email: '', phone: '', message: '', website: '' });
  const [prefilledFor, setPrefilledFor] = useState<string | null>(null);

  /**
   * Prefill from the session once it resolves — one less form to fill in.
   *
   * Adjusted during render rather than in an effect: React re-runs this render
   * pass before touching the DOM, so the inputs are never painted empty and
   * then refilled. An effect would cause exactly that flash, plus a second
   * render. (This is React's documented "adjust state when props change"
   * pattern; the guard is what stops it from looping.)
   */
  if (user && prefilledFor !== user.id) {
    setPrefilledFor(user.id);
    setForm((current) => ({
      ...current,
      name: current.name || user.fullName,
      email: current.email || user.email,
      phone: current.phone || (user.phone ?? ''),
    }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setState('submitting');
    setError(null);
    setFieldErrors({});

    try {
      await api.createLead({ propertyId, ...form });
      setState('sent');
    } catch (submitError) {
      if (isApiError(submitError) && submitError.code === 'DUPLICATE_INQUIRY') {
        setState('duplicate');
        return;
      }
      setState('idle');
      if (isApiError(submitError)) setFieldErrors(submitError.fieldErrors);
      setError(toUserMessage(submitError));
    }
  }

  if (status === 'loading') {
    return (
      <Card className="p-5">
        <div className="skeleton h-5 w-40" />
        <div className="skeleton mt-4 h-10 w-full" />
        <div className="skeleton mt-3 h-10 w-full" />
        <div className="skeleton mt-3 h-24 w-full" />
      </Card>
    );
  }

  if (!user) {
    return (
      <Card className="p-5">
        <h2 className="text-base font-semibold text-ink-900">Contact {ownerName}</h2>
        <p className="mt-2 text-sm text-ink-500">
          Sign in to send an inquiry. Requiring an account is how we keep owners&apos; inboxes free
          of automated spam.
        </p>
        <Link href="/login" className="mt-4 block">
          <Button fullWidth>Sign in to contact</Button>
        </Link>
        <p className="mt-3 text-center text-xs text-ink-400">
          New here?{' '}
          <Link href="/register" className="font-medium text-brand-600 hover:underline">
            Create a free account
          </Link>
        </p>
      </Card>
    );
  }

  if (state === 'sent' || state === 'duplicate') {
    return (
      <Card className="p-5">
        <Alert tone="success" title={state === 'sent' ? 'Inquiry sent' : 'Already sent'}>
          {state === 'sent'
            ? `${ownerName} has received your details and will get in touch shortly.`
            : `You have already contacted ${ownerName} about this property. They have your details.`}
        </Alert>
        <Link href="/dashboard/leads?role=sent" className="mt-4 block">
          <Button variant="secondary" fullWidth>
            View my inquiries
          </Button>
        </Link>
      </Card>
    );
  }

  return (
    <Card className="p-5">
      <h2 className="text-base font-semibold text-ink-900">Contact {ownerName}</h2>
      <p className="mt-1 text-sm text-ink-500">
        Your contact details are shared only with this owner.
      </p>

      <form onSubmit={handleSubmit} className="mt-4 space-y-4" noValidate>
        {error && <Alert tone="danger">{error}</Alert>}

        <Field label="Your name" htmlFor="lead-name" error={fieldErrors.name} required>
          <Input
            id="lead-name"
            value={form.name}
            invalid={Boolean(fieldErrors.name)}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
            autoComplete="name"
            required
          />
        </Field>

        <Field label="Email" htmlFor="lead-email" error={fieldErrors.email} required>
          <Input
            id="lead-email"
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
          htmlFor="lead-phone"
          error={fieldErrors.phone}
          hint="Digits only, optionally with a country code."
          required
        >
          <Input
            id="lead-phone"
            type="tel"
            value={form.phone}
            invalid={Boolean(fieldErrors.phone)}
            onChange={(event) => setForm({ ...form, phone: event.target.value })}
            autoComplete="tel"
            placeholder="+919876543210"
            required
          />
        </Field>

        <Field
          label="Message"
          htmlFor="lead-message"
          error={fieldErrors.message}
          hint={`${form.message.length}/2000 characters`}
          required
        >
          <Textarea
            id="lead-message"
            value={form.message}
            invalid={Boolean(fieldErrors.message)}
            onChange={(event) => setForm({ ...form, message: event.target.value })}
            maxLength={2000}
            placeholder="I'd like to schedule a visit this weekend. Is the property still available?"
            required
          />
        </Field>

        {/* Honeypot: hidden from users, irresistible to naive bots. It is
            `aria-hidden` and `tabIndex={-1}` so assistive tech and keyboard
            users never reach it either. */}
        <div className="hidden" aria-hidden="true">
          <label htmlFor="lead-website">Website</label>
          <input
            id="lead-website"
            name="website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={form.website}
            onChange={(event) => setForm({ ...form, website: event.target.value })}
          />
        </div>

        <Button type="submit" fullWidth loading={state === 'submitting'}>
          {state === 'submitting' ? 'Sending…' : 'Send inquiry'}
        </Button>
      </form>
    </Card>
  );
}
