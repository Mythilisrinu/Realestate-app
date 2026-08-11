import { describe, expect, it } from 'vitest';
import { buildPage, decodeCursor, encodeCursor } from './cursor.js';
import { AppError } from './errors.js';

describe('cursor', () => {
  it('round-trips a payload through the opaque token', () => {
    const payload = { sort: 'price_asc', value: 4_500_000, id: 'a1b2' };
    expect(decodeCursor(encodeCursor(payload), 'price_asc')).toEqual(payload);
  });

  it('preserves a null sort value (an unpublished row has no published_at)', () => {
    const payload = { sort: 'newest', value: null, id: 'x' };
    expect(decodeCursor(encodeCursor(payload), 'newest')).toEqual(payload);
  });

  it('rejects a cursor minted for a different ordering', () => {
    const cursor = encodeCursor({ sort: 'newest', value: '2026-01-01', id: 'x' });
    // Reusing a cursor across sorts would silently skip or duplicate rows.
    expect(() => decodeCursor(cursor, 'price_asc')).toThrow(AppError);
  });

  it('rejects malformed and tampered tokens', () => {
    expect(() => decodeCursor('not-base64!!', 'newest')).toThrow(AppError);
    expect(() => decodeCursor(Buffer.from('{}').toString('base64url'), 'newest')).toThrow(AppError);
  });

  describe('buildPage', () => {
    const rows = Array.from({ length: 6 }, (_, index) => ({
      id: `id-${index}`,
      price: index * 100,
    }));
    const toCursor = (row: { id: string; price: number }) => ({
      sort: 'price_asc',
      value: row.price,
      id: row.id,
    });

    it('trims the probe row and emits a cursor when more pages exist', () => {
      // The repository fetches limit + 1 rows; the extra one is the signal.
      const page = buildPage(rows, 5, toCursor);

      expect(page.items).toHaveLength(5);
      expect(page.pageInfo.hasNextPage).toBe(true);
      expect(decodeCursor(page.pageInfo.nextCursor!, 'price_asc').id).toBe('id-4');
    });

    it('reports the end of the list when no probe row came back', () => {
      const page = buildPage(rows.slice(0, 3), 5, toCursor);

      expect(page.items).toHaveLength(3);
      expect(page.pageInfo.hasNextPage).toBe(false);
      expect(page.pageInfo.nextCursor).toBeNull();
    });

    it('handles an empty result set', () => {
      const page = buildPage([], 5, toCursor);
      expect(page.items).toEqual([]);
      expect(page.pageInfo.nextCursor).toBeNull();
    });
  });
});
