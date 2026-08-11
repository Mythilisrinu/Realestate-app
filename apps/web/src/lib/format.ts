/**
 * Indian real-estate price formatting.
 *
 * Prices in this market are read in lakhs and crores, not millions — "₹1.2 Cr"
 * is instantly legible where "₹12,000,000" is not. The Intl formatter handles
 * the digit grouping; the lakh/crore bucketing is the part Intl does not do.
 */

const compactFormatter = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

export function formatPrice(value: number, listingType?: 'SALE' | 'RENT'): string {
  if (!Number.isFinite(value)) return '—';

  // Rent is quoted in plain rupees per month; nobody says "0.35 lakh rent".
  if (listingType === 'RENT') {
    return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(value)}/mo`;
  }

  if (value >= 10_000_000) return `₹${compactFormatter.format(value / 10_000_000)} Cr`;
  if (value >= 100_000) return `₹${compactFormatter.format(value / 100_000)} L`;
  return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(value)}`;
}

export function formatArea(sqft: number): string {
  return `${new Intl.NumberFormat('en-IN').format(sqft)} sq.ft.`;
}

export function formatPricePerSqft(price: number, areaSqft: number): string {
  if (!areaSqft) return '—';
  return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(
    Math.round(price / areaSqft),
  )}/sq.ft.`;
}

export function formatCount(value: number, capped = false): string {
  return `${new Intl.NumberFormat('en-IN').format(value)}${capped ? '+' : ''}`;
}

export function formatRelativeDate(iso: string | null): string {
  if (!iso) return 'Not published';

  const then = new Date(iso).getTime();
  const days = Math.floor((Date.now() - then) / 86_400_000);

  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days} days ago`;
  if (days < 365) return `${Math.floor(days / 30)} months ago`;
  return `${Math.floor(days / 365)} years ago`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** `SEMI_FURNISHED` → `Semi furnished`. */
export function humanise(value: string): string {
  const lower = value.toLowerCase().replace(/_/g, ' ');
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function formatBedrooms(bedrooms: number, propertyType: string): string {
  if (propertyType === 'PLOT') return 'Plot';
  if (bedrooms === 0) return 'Studio';
  return `${bedrooms} BHK`;
}
