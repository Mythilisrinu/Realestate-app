'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Button, Input } from '@/components/ui';
import { api } from '@/lib/api-client';
import type { Suggestion } from '@/lib/types';

/**
 * Hero search with city/locality autocomplete.
 *
 * Two details that matter for a search box hitting a trigram index on every
 * keystroke:
 *   - a 250 ms debounce, so a typed word issues one request instead of six
 *   - an AbortController per request, so an in-flight response for "ban" can
 *     never overwrite the newer response for "bangalore" (the classic race that
 *     makes suggestion lists flicker between stale results)
 */
export function SearchBar({ defaultValue = '' }: { defaultValue?: string }) {
  const router = useRouter();
  const [term, setTerm] = useState(defaultValue);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLFormElement>(null);

  const query = term.trim();
  const eligible = query.length >= 2;

  // Derived, not synced: below the minimum length there is simply nothing to
  // show, so the empty case falls out of a render-time expression instead of
  // an effect that writes state back.
  const visibleSuggestions = eligible ? suggestions : [];

  useEffect(() => {
    if (!eligible) return;

    const controller = new AbortController();
    const timer = setTimeout(() => {
      api
        .suggest(query, controller.signal)
        .then((results) => {
          setSuggestions(results);
          setOpen(results.length > 0);
        })
        // An aborted request is expected, not an error worth surfacing.
        .catch(() => undefined);
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, eligible]);

  useEffect(() => {
    const onClickOutside = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  function submit(overrides: { city?: string; q?: string } = {}): void {
    const params = new URLSearchParams();
    if (overrides.city) params.set('city', overrides.city);
    else if (overrides.q ?? term.trim()) params.set('q', overrides.q ?? term.trim());

    setOpen(false);
    router.push(`/properties?${params.toString()}`);
  }

  return (
    <form
      ref={containerRef}
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="relative w-full"
    >
      <div className="flex gap-2 rounded-xl bg-white p-2 shadow-card">
        <Input
          type="search"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          onFocus={() => setOpen(visibleSuggestions.length > 0)}
          placeholder="Search by city, locality or keyword — e.g. “3 BHK Whitefield”"
          aria-label="Search properties"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls="search-suggestions"
          className="h-11 border-transparent shadow-none focus:ring-0"
        />
        <Button type="submit" size="lg" className="shrink-0">
          Search
        </Button>
      </div>

      {open && visibleSuggestions.length > 0 && (
        <ul
          id="search-suggestions"
          role="listbox"
          className="absolute z-30 mt-2 w-full overflow-hidden rounded-xl border border-ink-100 bg-white py-1 shadow-card-hover"
        >
          {visibleSuggestions.map((suggestion) => (
            <li key={`${suggestion.kind}-${suggestion.value}`}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                onClick={() =>
                  suggestion.kind === 'city'
                    ? submit({ city: suggestion.value })
                    : submit({ q: suggestion.label })
                }
                className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm hover:bg-ink-50"
              >
                <span className="text-ink-800">{suggestion.label}</span>
                <span className="text-xs capitalize text-ink-400">
                  {suggestion.kind}
                  {suggestion.hits > 0 && ` · ${suggestion.hits.toLocaleString('en-IN')}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
