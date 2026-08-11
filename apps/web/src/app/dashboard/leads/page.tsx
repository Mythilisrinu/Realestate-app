'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, EmptyState, Select, Skeleton, cn } from '@/components/ui';
import { api } from '@/lib/api-client';
import { toUserMessage } from '@/lib/api-error';
import { formatDate, formatPrice } from '@/lib/format';
import type { Lead, LeadStatus, LeadSummary, PageInfo } from '@/lib/types';

const STATUS_TONES: Record<LeadStatus, 'brand' | 'neutral' | 'success' | 'warning' | 'danger'> = {
  NEW: 'brand',
  CONTACTED: 'warning',
  CLOSED: 'success',
  SPAM: 'danger',
};

/**
 * Inquiry inbox.
 *
 * Two views over the same endpoint — `received` (leads on my listings) and
 * `sent` (leads I submitted) — which on the server hit two different indexes,
 * `leads_owner_inbox_idx` and `leads_sender_recent_idx`.
 */
export default function LeadsPage() {
  const [role, setRole] = useState<'received' | 'sent'>('received');
  const [statusFilter, setStatusFilter] = useState('');
  const [summary, setSummary] = useState<LeadSummary | null>(null);

  useEffect(() => {
    let cancelled = false;
    void api
      .leadSummary()
      .then((result) => {
        if (!cancelled) setSummary(result);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div>
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink-900">Inquiries</h1>
        <p className="mt-1 text-sm text-ink-500">
          Buyers who contacted you, and properties you enquired about.
        </p>
      </header>

      {summary && role === 'received' && (
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <SummaryTile label="Total" value={summary.total} />
          <SummaryTile label="New" value={summary.new} highlight />
          <SummaryTile label="Contacted" value={summary.contacted} />
          <SummaryTile label="Closed" value={summary.closed} />
        </div>
      )}

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg bg-ink-100 p-1">
          {(['received', 'sent'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={role === option}
              onClick={() => setRole(option)}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm font-medium capitalize transition-colors',
                role === option
                  ? 'bg-white text-ink-900 shadow-sm'
                  : 'text-ink-500 hover:text-ink-800',
              )}
            >
              {option}
            </button>
          ))}
        </div>

        <Select
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
          aria-label="Filter by status"
          className="w-44"
        >
          <option value="">All statuses</option>
          <option value="NEW">New</option>
          <option value="CONTACTED">Contacted</option>
          <option value="CLOSED">Closed</option>
          <option value="SPAM">Spam</option>
        </Select>
      </div>

      {/* Remount on filter change, so the list reloads from its own initial
          loading state rather than being reset through an effect. */}
      <LeadList
        key={`${role}:${statusFilter}`}
        role={role}
        status={statusFilter}
        onSummaryChange={setSummary}
      />
    </div>
  );
}

function LeadList({
  role,
  status,
  onSummaryChange,
}: {
  role: 'received' | 'sent';
  status: string;
  onSummaryChange: (summary: LeadSummary) => void;
}) {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [pageInfo, setPageInfo] = useState<PageInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const page = await api.listLeads({ role, ...(status ? { status } : {}) });
        if (cancelled) return;
        setLeads(page.items);
        setPageInfo(page.pageInfo);
      } catch (loadError) {
        if (!cancelled) setError(toUserMessage(loadError));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [role, status]);

  async function loadMore(): Promise<void> {
    if (!pageInfo?.nextCursor || loadingMore) return;

    setLoadingMore(true);
    try {
      const page = await api.listLeads({
        role,
        ...(status ? { status } : {}),
        cursor: pageInfo.nextCursor,
      });
      setLeads((current) => [...current, ...page.items]);
      setPageInfo(page.pageInfo);
    } catch (loadError) {
      setError(toUserMessage(loadError));
    } finally {
      setLoadingMore(false);
    }
  }

  async function changeStatus(lead: Lead, nextStatus: LeadStatus): Promise<void> {
    const snapshot = leads;
    setLeads((current) =>
      current.map((entry) => (entry.id === lead.id ? { ...entry, status: nextStatus } : entry)),
    );

    try {
      await api.updateLeadStatus(lead.id, nextStatus);
      onSummaryChange(await api.leadSummary());
    } catch (updateError) {
      setLeads(snapshot);
      setError(toUserMessage(updateError));
    }
  }

  if (loading) {
    return (
      <div className="space-y-3" aria-busy="true">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-32 w-full rounded-card" />
        ))}
      </div>
    );
  }

  if (leads.length === 0) {
    return (
      <EmptyState
        title={role === 'received' ? 'No inquiries yet' : 'You have not contacted any owners'}
        description={
          role === 'received'
            ? 'When someone enquires about one of your listings, it will appear here.'
            : 'Browse listings and reach out to owners — your inquiries will be tracked here.'
        }
        action={
          <Link href="/properties">
            <Button variant="secondary">Browse properties</Button>
          </Link>
        }
      />
    );
  }

  return (
    <>
      {error && (
        <div className="mb-6">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}

      <ul className="space-y-3">
        {leads.map((lead) => (
          <li key={lead.id}>
            <Card className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link
                    href={`/properties/${lead.property.slug}`}
                    className="text-sm font-medium text-brand-600 hover:underline"
                  >
                    {lead.property.title}
                  </Link>
                  <p className="text-xs text-ink-500">
                    {lead.property.cityName} · {formatPrice(lead.property.price)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={STATUS_TONES[lead.status]}>{lead.status}</Badge>
                  <time className="text-xs text-ink-400" dateTime={lead.createdAt}>
                    {formatDate(lead.createdAt)}
                  </time>
                </div>
              </div>

              <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-ink-700">
                {lead.message}
              </p>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 pt-3">
                <div className="text-sm">
                  <p className="font-medium text-ink-800">{lead.name}</p>
                  <p className="text-xs text-ink-500">
                    <a href={`mailto:${lead.email}`} className="hover:text-brand-600">
                      {lead.email}
                    </a>
                    {' · '}
                    <a href={`tel:${lead.phone}`} className="hover:text-brand-600">
                      {lead.phone}
                    </a>
                  </p>
                </div>

                {role === 'received' && (
                  <Select
                    value={lead.status}
                    onChange={(event) => void changeStatus(lead, event.target.value as LeadStatus)}
                    aria-label={`Update status for the inquiry from ${lead.name}`}
                    className="w-40"
                  >
                    <option value="NEW">New</option>
                    <option value="CONTACTED">Contacted</option>
                    <option value="CLOSED">Closed</option>
                    <option value="SPAM">Spam</option>
                  </Select>
                )}
              </div>
            </Card>
          </li>
        ))}
      </ul>

      {pageInfo?.hasNextPage && (
        <div className="mt-8 flex justify-center">
          <Button variant="secondary" loading={loadingMore} onClick={() => void loadMore()}>
            Load more
          </Button>
        </div>
      )}
    </>
  );
}

function SummaryTile({
  label,
  value,
  highlight,
}: {
  label: string;
  value: number;
  highlight?: boolean;
}) {
  return (
    <Card className={cn('p-4', highlight && value > 0 && 'border-brand-200 bg-brand-50')}>
      <p className="text-xs text-ink-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-ink-900">{value}</p>
    </Card>
  );
}
