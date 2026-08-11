'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo, useState, useTransition } from 'react';
import { Badge, Button, Field, Input, Select, cn } from '@/components/ui';
import {
  AMENITIES,
  BEDROOM_OPTIONS,
  BUDGET_PRESETS,
  FURNISHINGS,
  LISTING_TYPES,
  PROPERTY_TYPES,
  SORT_OPTIONS,
} from '@/lib/constants';
import type { City, ListingType } from '@/lib/types';

/**
 * Filter panel.
 *
 * The URL is the single source of truth for filter state — not React state.
 * That is what makes a filtered view shareable, bookmarkable, restorable with
 * the back button, and server-renderable (the page reads the same
 * `searchParams` the API does). Local state exists only for the two free-text
 * price inputs, which must not fire a navigation on every keystroke.
 *
 * `useTransition` keeps the current results interactive while the server
 * re-renders, instead of blanking the grid on each filter change.
 */
export function PropertyFilters({ cities }: { cities: City[] }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  const listingType = (searchParams.get('listingType') as ListingType | null) ?? 'SALE';
  const [minPrice, setMinPrice] = useState(searchParams.get('minPrice') ?? '');
  const [maxPrice, setMaxPrice] = useState(searchParams.get('maxPrice') ?? '');

  const selected = useMemo(
    () => ({
      city: searchParams.get('city') ?? '',
      propertyType: (searchParams.get('propertyType') ?? '').split(',').filter(Boolean),
      furnishing: (searchParams.get('furnishing') ?? '').split(',').filter(Boolean),
      amenities: (searchParams.get('amenities') ?? '').split(',').filter(Boolean),
      bedrooms: searchParams.get('bedrooms') ?? '',
      sort: searchParams.get('sort') ?? 'newest',
      verifiedOnly: searchParams.get('verifiedOnly') === 'true',
    }),
    [searchParams],
  );

  /**
   * Any filter change resets pagination: a cursor from the previous result set
   * is meaningless against a different set of filters.
   */
  const apply = useCallback(
    (changes: Record<string, string | null>) => {
      const params = new URLSearchParams(searchParams.toString());

      for (const [key, value] of Object.entries(changes)) {
        if (value === null || value === '') params.delete(key);
        else params.set(key, value);
      }
      params.delete('cursor');

      startTransition(() => {
        router.push(`/properties?${params.toString()}`, { scroll: false });
      });
    },
    [router, searchParams],
  );

  const toggleInList = useCallback(
    (key: string, value: string) => {
      const current = (searchParams.get(key) ?? '').split(',').filter(Boolean);
      const next = current.includes(value)
        ? current.filter((entry) => entry !== value)
        : [...current, value];
      apply({ [key]: next.join(',') });
    },
    [apply, searchParams],
  );

  const activeCount =
    selected.propertyType.length +
    selected.furnishing.length +
    selected.amenities.length +
    (selected.city ? 1 : 0) +
    (selected.bedrooms ? 1 : 0) +
    (minPrice || maxPrice ? 1 : 0) +
    (selected.verifiedOnly ? 1 : 0);

  return (
    <aside
      className={cn('space-y-6', isPending && 'pointer-events-none opacity-60')}
      aria-label="Filters"
      aria-busy={isPending}
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-ink-900">
          Filters
          {activeCount > 0 && (
            <Badge tone="brand" className="ml-2">
              {activeCount}
            </Badge>
          )}
        </h2>
        {activeCount > 0 && (
          <button
            type="button"
            onClick={() => {
              setMinPrice('');
              setMaxPrice('');
              startTransition(() => router.push('/properties'));
            }}
            className="text-xs font-medium text-brand-600 hover:underline"
          >
            Clear all
          </button>
        )}
      </div>

      {/* Buy / Rent */}
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-ink-100 p-1">
        {LISTING_TYPES.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={listingType === option.value}
            onClick={() => apply({ listingType: option.value, minPrice: null, maxPrice: null })}
            className={cn(
              'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
              listingType === option.value
                ? 'bg-white text-ink-900 shadow-sm'
                : 'text-ink-500 hover:text-ink-800',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>

      <Field label="City" htmlFor="filter-city">
        <Select
          id="filter-city"
          value={selected.city}
          onChange={(event) => apply({ city: event.target.value })}
        >
          <option value="">All cities</option>
          {cities.map((city) => (
            <option key={city.slug} value={city.slug}>
              {city.name} ({city.listingCount.toLocaleString('en-IN')})
            </option>
          ))}
        </Select>
      </Field>

      <Field label="Sort by" htmlFor="filter-sort">
        <Select
          id="filter-sort"
          value={selected.sort}
          onChange={(event) => apply({ sort: event.target.value })}
        >
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </Field>

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-ink-700">Budget</legend>
        <div className="flex flex-wrap gap-1.5">
          {BUDGET_PRESETS[listingType].map((preset) => {
            const active =
              String(preset.min ?? '') === minPrice && String(preset.max ?? '') === maxPrice;
            return (
              <button
                key={preset.label}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setMinPrice(String(preset.min ?? ''));
                  setMaxPrice(String(preset.max ?? ''));
                  apply({
                    minPrice: preset.min ? String(preset.min) : null,
                    maxPrice: preset.max ? String(preset.max) : null,
                  });
                }}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                  active
                    ? 'border-brand-500 bg-brand-50 text-brand-700'
                    : 'border-ink-200 text-ink-600 hover:border-ink-300',
                )}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex items-center gap-2">
          <Input
            type="number"
            min={0}
            inputMode="numeric"
            aria-label="Minimum price"
            placeholder="Min ₹"
            value={minPrice}
            onChange={(event) => setMinPrice(event.target.value)}
            // Committing on blur rather than on change means one navigation per
            // edit instead of one per keystroke.
            onBlur={() => apply({ minPrice: minPrice || null })}
          />
          <span className="text-ink-400">–</span>
          <Input
            type="number"
            min={0}
            inputMode="numeric"
            aria-label="Maximum price"
            placeholder="Max ₹"
            value={maxPrice}
            onChange={(event) => setMaxPrice(event.target.value)}
            onBlur={() => apply({ maxPrice: maxPrice || null })}
          />
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-ink-700">Bedrooms</legend>
        <div className="flex flex-wrap gap-1.5">
          {BEDROOM_OPTIONS.map((count) => {
            const active = selected.bedrooms === String(count);
            return (
              <button
                key={count}
                type="button"
                aria-pressed={active}
                onClick={() => apply({ bedrooms: active ? null : String(count) })}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                  active
                    ? 'border-brand-500 bg-brand-50 text-brand-700'
                    : 'border-ink-200 text-ink-600 hover:border-ink-300',
                )}
              >
                {count}+ BHK
              </button>
            );
          })}
        </div>
      </fieldset>

      <CheckboxGroup
        legend="Property type"
        options={PROPERTY_TYPES}
        selected={selected.propertyType}
        onToggle={(value) => toggleInList('propertyType', value)}
      />

      <CheckboxGroup
        legend="Furnishing"
        options={FURNISHINGS}
        selected={selected.furnishing}
        onToggle={(value) => toggleInList('furnishing', value)}
      />

      <CheckboxGroup
        legend="Amenities"
        options={AMENITIES}
        selected={selected.amenities}
        onToggle={(value) => toggleInList('amenities', value)}
        collapsibleAfter={6}
      />

      <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-700">
        <input
          type="checkbox"
          className="size-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500"
          checked={selected.verifiedOnly}
          onChange={(event) => apply({ verifiedOnly: event.target.checked ? 'true' : null })}
        />
        Verified listings only
      </label>
    </aside>
  );
}

function CheckboxGroup({
  legend,
  options,
  selected,
  onToggle,
  collapsibleAfter,
}: {
  legend: string;
  options: Array<{ value: string; label: string }>;
  selected: string[];
  onToggle: (value: string) => void;
  collapsibleAfter?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const visible = collapsibleAfter && !expanded ? options.slice(0, collapsibleAfter) : options;

  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium text-ink-700">{legend}</legend>
      <div className="space-y-1.5">
        {visible.map((option) => (
          <label
            key={option.value}
            className="flex cursor-pointer items-center gap-2 text-sm text-ink-600"
          >
            <input
              type="checkbox"
              className="size-4 rounded border-ink-300 text-brand-600 focus:ring-brand-500"
              checked={selected.includes(option.value)}
              onChange={() => onToggle(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
      {collapsibleAfter && options.length > collapsibleAfter && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="mt-2 text-xs font-medium text-brand-600 hover:underline"
        >
          {expanded ? 'Show less' : `Show ${options.length - collapsibleAfter} more`}
        </button>
      )}
    </fieldset>
  );
}

/** Mobile entry point: the same panel inside a slide-over sheet. */
export function MobileFilters({ cities }: { cities: City[] }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="lg:hidden">
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        Filters
      </Button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Filters"
        >
          <button
            type="button"
            className="flex-1 bg-ink-900/40"
            aria-label="Close filters"
            onClick={() => setOpen(false)}
          />
          <div className="w-[85%] max-w-sm overflow-y-auto bg-white p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold">Filters</h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg p-2 text-ink-500 hover:bg-ink-100"
                aria-label="Close"
              >
                ✕
              </button>
            </div>
            <PropertyFilters cities={cities} />
            <Button fullWidth className="mt-6" onClick={() => setOpen(false)}>
              Show results
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
