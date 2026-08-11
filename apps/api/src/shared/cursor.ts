import { BadRequestError } from './errors.js';

/**
 * Keyset ("seek") pagination cursors.
 *
 * OFFSET pagination degrades linearly: `OFFSET 40000 LIMIT 20` makes Postgres
 * walk and discard 40,000 rows, so page 2,000 of a 50k-row catalogue is ~2,000x
 * more expensive than page 1. A keyset cursor instead encodes the sort key of
 * the last row seen and resumes with `WHERE (sort_key, id) < (...)`, which is a
 * single index seek — page 2,000 costs exactly what page 1 costs.
 *
 * The cursor is an opaque base64url token by design: it is an implementation
 * detail clients must not construct, and making it opaque leaves us free to
 * change the sort keys later without breaking anyone.
 */

export interface CursorPayload {
  /** Sort key this cursor was minted for; a cursor is invalid for other sorts. */
  sort: string;
  /** Primary sort value of the last row on the previous page. */
  value: string | number | null;
  /** Row id — the unique tiebreaker that makes the ordering total. */
  id: string;
}

export function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeCursor(raw: string, expectedSort: string): CursorPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw new BadRequestError('The provided cursor is malformed.');
  }

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    typeof (parsed as CursorPayload).sort !== 'string' ||
    typeof (parsed as CursorPayload).id !== 'string'
  ) {
    throw new BadRequestError('The provided cursor is malformed.');
  }

  const payload = parsed as CursorPayload;

  // Switching sort order mid-pagination would otherwise silently skip or repeat
  // rows; forcing the client back to page 1 is the honest behaviour.
  if (payload.sort !== expectedSort) {
    throw new BadRequestError(
      `This cursor belongs to the "${payload.sort}" ordering and cannot be used with "${expectedSort}".`,
    );
  }

  return payload;
}

export interface Page<T> {
  items: T[];
  pageInfo: {
    /** Cursor to pass as `cursor` for the next page; null when exhausted. */
    nextCursor: string | null;
    hasNextPage: boolean;
    limit: number;
  };
}

/**
 * Fetching `limit + 1` rows is how "is there a next page?" is answered without
 * a second COUNT query. The extra row is trimmed before serialisation.
 */
export function buildPage<T>(
  rows: T[],
  limit: number,
  toCursor: (row: T) => CursorPayload,
): Page<T> {
  const hasNextPage = rows.length > limit;
  const items = hasNextPage ? rows.slice(0, limit) : rows;
  const last = items.at(-1);

  return {
    items,
    pageInfo: {
      nextCursor: hasNextPage && last ? encodeCursor(toCursor(last)) : null,
      hasNextPage,
      limit,
    },
  };
}
