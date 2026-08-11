/**
 * URL-safe slugs for SEO-friendly property routes:
 *   /properties/3-bhk-apartment-in-indiranagar-bengaluru-9f2c1a
 *
 * The trailing short id keeps slugs globally unique without a retry loop, and
 * lets an owner re-title a listing without ever colliding with another row.
 */
export function slugify(input: string, maxLength = 80): string {
  const slug = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // strip diacritics
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/g, '');

  return slug || 'listing';
}

export function buildPropertySlug(parts: {
  title: string;
  localityName?: string | null;
  cityName: string;
  id: string;
}): string {
  const segments = [parts.title, parts.localityName ?? undefined, parts.cityName].filter(
    (segment): segment is string => Boolean(segment),
  );
  return `${slugify(segments.join(' in '), 90)}-${parts.id.replace(/-/g, '').slice(0, 8)}`;
}
