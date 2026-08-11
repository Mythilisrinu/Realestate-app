import type { PoolClient } from 'pg';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { SqlBuilder } from '../../shared/sql.js';
import { decodeCursor, encodeCursor, type CursorPayload } from '../../shared/cursor.js';
import type {
  PropertyDetailRow,
  PropertyImage,
  PropertySummaryRow,
  PropertyStatus,
} from './property.types.js';
import type { CreatePropertyInput, SortOption, UpdatePropertyInput } from './property.schema.js';

/**
 * ── Read-path design ────────────────────────────────────────────────────────
 *
 * Every list query is built from the same three pieces so the plans stay
 * predictable at 50k+ rows:
 *
 *   SUMMARY_SELECT  — a fixed narrow projection (no description, no owner PII)
 *   SUMMARY_FROM    — properties ⋈ cities, plus two lookups that cannot fan out:
 *                     a LEFT JOIN to localities and a LATERAL LIMIT 1 to
 *                     property_images. The lateral is what keeps "one cover
 *                     image per card" from becoming an N+1 or a GROUP BY over
 *                     the whole result set — it is an index-only seek on
 *                     property_images (property_id, position).
 *   SqlBuilder      — parameterised, optional filters with no string splicing
 *
 * Ordering always ends in `id`, which turns each sort into a total order and
 * makes keyset pagination exact (see shared/cursor.ts).
 */

const SUMMARY_SELECT = `
    p.id,
    p.slug,
    p.title,
    p.listing_type,
    p.property_type,
    p.price,
    p.bedrooms,
    p.bathrooms,
    p.area_sqft,
    p.furnishing,
    p.is_verified,
    p.published_at,
    p.created_at,
    c.id   AS city_id,
    c.name AS city_name,
    c.slug AS city_slug,
    l.id   AS locality_id,
    l.name AS locality_name,
    img.url           AS cover_url,
    img.thumbnail_url AS cover_thumbnail_url,
    img.alt_text      AS cover_alt`;

const SUMMARY_FROM = `
  FROM properties p
  JOIN cities c ON c.id = p.city_id
  LEFT JOIN localities l ON l.id = p.locality_id
  LEFT JOIN LATERAL (
    SELECT url, thumbnail_url, alt_text
      FROM property_images
     WHERE property_id = p.id
     ORDER BY position
     LIMIT 1
  ) img ON true`;

export interface SearchFilters {
  q?: string | undefined;
  citySlug?: string | undefined;
  localityId?: number | undefined;
  listingType?: string | undefined;
  propertyType?: string[] | undefined;
  furnishing?: string[] | undefined;
  amenities?: string[] | undefined;
  minPrice?: number | undefined;
  maxPrice?: number | undefined;
  bedrooms?: number | undefined;
  minBathrooms?: number | undefined;
  minArea?: number | undefined;
  maxArea?: number | undefined;
  verifiedOnly?: boolean | undefined;
  sort: SortOption;
  limit: number;
  cursor?: string | undefined;
}

/** Rank expression, repeated verbatim in SELECT, WHERE and ORDER BY. */
function rankExpression(queryPlaceholder: string): string {
  return `ts_rank_cd(p.search_vector, websearch_to_tsquery('english', ${queryPlaceholder}))`;
}

/** See the call sites: single value → equality, several → ANY. */
function applyEnumFilter(
  builder: SqlBuilder,
  column: string,
  pgType: string,
  values: string[] | undefined,
): void {
  if (!values?.length) return;

  if (values.length === 1) {
    builder.where(([p]) => `${column} = ${p}::${pgType}`, values[0]);
    return;
  }
  builder.where(([p]) => `${column} = ANY(${p}::${pgType}[])`, values);
}

function applyFilters(builder: SqlBuilder, filters: SearchFilters): { rankExpr: string | null } {
  // Partial indexes are defined on this predicate, so it must appear literally.
  builder.where(() => `p.status = 'PUBLISHED'`);

  let rankExpr: string | null = null;

  if (filters.q) {
    // websearch_to_tsquery accepts user input verbatim ("3 bhk -ground floor")
    // without throwing on unbalanced quotes, unlike to_tsquery.
    const placeholder = builder.bind(filters.q);
    rankExpr = rankExpression(placeholder);
    builder.where(() => `p.search_vector @@ websearch_to_tsquery('english', ${placeholder})`);
  }

  if (filters.citySlug) {
    // Subquery rather than a join predicate: the planner resolves it to a single
    // integer first, so the partial composite indexes on city_id stay usable.
    builder.where(
      ([p]) => `p.city_id = (SELECT id FROM cities WHERE slug = ${p})`,
      filters.citySlug,
    );
  }
  if (filters.localityId != null) {
    builder.where(([p]) => `p.locality_id = ${p}`, filters.localityId);
  }
  if (filters.listingType) {
    builder.where(([p]) => `p.listing_type = ${p}::listing_type`, filters.listingType);
  }
  // A one-element `= ANY(array)` is *not* equivalent to `= value` to the
  // planner: ANY is treated as a set of scan ranges, which costs the ordered
  // index scan its equality prefix. Measured on the seeded 60k-row database,
  // collapsing the single-value case takes the city+type+budget query from
  // 0.94 ms to 0.03 ms. Multi-select still uses ANY, which is correct there.
  applyEnumFilter(builder, 'p.property_type', 'property_type', filters.propertyType);
  applyEnumFilter(builder, 'p.furnishing', 'furnishing', filters.furnishing);
  if (filters.amenities?.length) {
    // `@>` (contains) is GIN-indexable; ALL semantics, i.e. every requested
    // amenity must be present.
    builder.where(([p]) => `p.amenities @> ${p}::text[]`, filters.amenities);
  }
  if (filters.minPrice != null) {
    builder.where(([p]) => `p.price >= ${p}`, filters.minPrice);
  }
  if (filters.maxPrice != null) {
    builder.where(([p]) => `p.price <= ${p}`, filters.maxPrice);
  }
  if (filters.bedrooms != null) {
    // "3 BHK" in this domain means "3 or more" — matching how 99acres/NoBroker
    // behave, and it keeps the filter a range scan on the bedrooms index.
    builder.where(([p]) => `p.bedrooms >= ${p}`, filters.bedrooms);
  }
  if (filters.minBathrooms != null) {
    builder.where(([p]) => `p.bathrooms >= ${p}`, filters.minBathrooms);
  }
  if (filters.minArea != null) {
    builder.where(([p]) => `p.area_sqft >= ${p}`, filters.minArea);
  }
  if (filters.maxArea != null) {
    builder.where(([p]) => `p.area_sqft <= ${p}`, filters.maxArea);
  }
  if (filters.verifiedOnly) {
    builder.where(() => `p.is_verified = true`);
  }

  return { rankExpr };
}

interface OrderPlan {
  orderBy: string;
  /** Adds the keyset predicate for `cursor`, if any. */
  seek: (builder: SqlBuilder, cursor: CursorPayload) => void;
  toCursor: (row: PropertySummaryRow & { rank?: number }) => CursorPayload;
}

function orderPlanFor(sort: SortOption, rankExpr: string | null): OrderPlan {
  switch (sort) {
    case 'price_asc':
      return {
        orderBy: 'p.price ASC, p.id ASC',
        seek: (builder, cursor) =>
          builder.where(
            ([price, id]) => `(p.price, p.id) > (${price}::numeric, ${id}::uuid)`,
            cursor.value,
            cursor.id,
          ),
        toCursor: (row) => ({ sort, value: row.price, id: row.id }),
      };

    case 'price_desc':
      return {
        orderBy: 'p.price DESC, p.id DESC',
        seek: (builder, cursor) =>
          builder.where(
            ([price, id]) => `(p.price, p.id) < (${price}::numeric, ${id}::uuid)`,
            cursor.value,
            cursor.id,
          ),
        toCursor: (row) => ({ sort, value: row.price, id: row.id }),
      };

    case 'relevance': {
      // Without a text query there is nothing to rank, so relevance degrades to
      // recency rather than producing an arbitrary order.
      if (!rankExpr) return orderPlanFor('newest', null);
      return {
        orderBy: `${rankExpr} DESC, p.id DESC`,
        // ts_rank_cd is a pure function of the row and the bound query, so the
        // same tuple comparison that works for price works here too.
        seek: (builder, cursor) =>
          builder.where(
            ([rank, id]) => `(${rankExpr}, p.id) < (${rank}::real, ${id}::uuid)`,
            cursor.value,
            cursor.id,
          ),
        toCursor: (row) => ({ sort, value: row.rank ?? 0, id: row.id }),
      };
    }

    case 'newest':
    default:
      return {
        orderBy: 'p.published_at DESC, p.id DESC',
        seek: (builder, cursor) =>
          builder.where(
            ([publishedAt, id]) =>
              `(p.published_at, p.id) < (${publishedAt}::timestamptz, ${id}::uuid)`,
            cursor.value,
            cursor.id,
          ),
        toCursor: (row) => ({
          sort: 'newest',
          value: row.published_at ? row.published_at.toISOString() : null,
          id: row.id,
        }),
      };
  }
}

/**
 * `relevance` without a text query has nothing to rank, so it collapses to
 * `newest`. Resolving that once, here, keeps the ORDER BY, the keyset predicate
 * and the emitted cursor from ever disagreeing about which ordering is in play.
 */
function effectiveSort(filters: Pick<SearchFilters, 'sort' | 'q'>): SortOption {
  return filters.sort === 'relevance' && !filters.q ? 'newest' : filters.sort;
}

/** Hard ceiling on the capped-count probe; beyond this the UI shows "10,000+". */
export const COUNT_CAP = 10_000;

/**
 * Ceiling on how many text matches get ranked for a relevance sort.
 *
 * Ranking is the one operation here that cannot be answered from an index:
 * `ts_rank_cd` has to be evaluated per matching row, and ORDER BY rank then
 * sorts the whole match set — no index provides that order, so a LIMIT cannot
 * stop it early. For a selective term that is irrelevant (a few hundred rows).
 * For a term matching most of the catalogue it degrades into a full scan plus a
 * 51k-row sort: measured at 58 ms in isolation, and ~1.4 s at p50 under 20
 * concurrent clients, because every request burns CPU that the others need.
 *
 * Capping the candidate pool bounds that work to a constant. The trade-off is
 * explicit: below the cap, ranking is exact over every match; above it, we rank
 * an arbitrary slice. That is an acceptable place to lose precision, because a
 * term matching 5,000+ of 51,000 listings carries almost no ranking signal —
 * the useful next step for that user is a filter, not page 40 of "everything".
 * The same reasoning is why Elasticsearch ships `max_result_window` at 10,000.
 */
const RELEVANCE_CANDIDATE_CAP = 5_000;

/**
 * Two-phase relevance query.
 *
 * Phase 1 (`candidates`) narrows to at most RELEVANCE_CANDIDATE_CAP matching
 * ids. `LIMIT` inside a CTE with no ORDER BY is stoppable, so Postgres halts the
 * scan the moment it has enough rows — which is what turns an unbounded cost
 * into a constant one.
 *
 * Phase 2 ranks and sorts only that pool, then joins out to the display columns
 * (cities, locality, cover image) for the ~25 rows that actually survive the
 * final LIMIT — so the LATERAL image lookup runs 25 times, not 5,000.
 */
function relevanceSql(builder: SqlBuilder, rankExpr: string, limitPlaceholder: string): string {
  return `
  WITH candidates AS (
    SELECT p.id, ${rankExpr} AS rank
      FROM properties p
      ${builder.whereClause()}
      LIMIT ${RELEVANCE_CANDIDATE_CAP}
  )
  SELECT ${SUMMARY_SELECT}, m.rank
    FROM candidates m
    JOIN properties p ON p.id = m.id
    JOIN cities c ON c.id = p.city_id
    LEFT JOIN localities l ON l.id = p.locality_id
    LEFT JOIN LATERAL (
      SELECT url, thumbnail_url, alt_text
        FROM property_images
       WHERE property_id = p.id
       ORDER BY position
       LIMIT 1
    ) img ON true
   ORDER BY m.rank DESC, p.id DESC
   LIMIT ${limitPlaceholder}`;
}

export const propertyRepository = {
  /**
   * Keyset-paginated search. Returns `limit + 1` rows so the caller can detect
   * a next page without a second query.
   */
  async search(filters: SearchFilters): Promise<Array<PropertySummaryRow & { rank?: number }>> {
    const builder = new SqlBuilder();
    const { rankExpr } = applyFilters(builder, filters);
    const sort = effectiveSort(filters);
    const plan = orderPlanFor(sort, rankExpr);

    if (filters.cursor) {
      plan.seek(builder, decodeCursor(filters.cursor, sort));
    }

    const limitPlaceholder = builder.bind(filters.limit + 1);

    // Relevance takes the bounded two-phase form; every other sort is a single
    // index range scan and needs no such protection.
    const sql =
      sort === 'relevance' && rankExpr
        ? relevanceSql(builder, rankExpr, limitPlaceholder)
        : `
  SELECT ${SUMMARY_SELECT}${rankExpr ? `,\n    ${rankExpr} AS rank` : ''}
  ${SUMMARY_FROM}
  ${builder.whereClause()}
  ORDER BY ${plan.orderBy}
  LIMIT ${limitPlaceholder}`;

    const { rows } = await query<PropertySummaryRow & { rank?: number }>(sql, builder.params());
    return rows;
  },

  /** Cursor factory matching the ordering `search` actually used. */
  summaryCursor(filters: SearchFilters) {
    const sort = effectiveSort(filters);
    return orderPlanFor(sort, filters.q ? 'rank' : null).toCursor;
  },

  /**
   * Capped count.
   *
   * An exact `COUNT(*)` over a wide filter is an unbounded scan and gets slower
   * as the catalogue grows — the one query in this module that would not stay
   * flat at 500k rows. Stopping at COUNT_CAP bounds the work to a fixed number
   * of index tuples, and the UI renders "10,000+" past the cap. Users never
   * paginate that deep; they refine filters instead.
   */
  async countCapped(filters: SearchFilters): Promise<{ total: number; capped: boolean }> {
    const builder = new SqlBuilder();
    applyFilters(builder, filters);
    const capPlaceholder = builder.bind(COUNT_CAP);

    const sql = `
  SELECT count(*)::int AS total
    FROM (
      SELECT 1
        FROM properties p
        ${builder.whereClause()}
        LIMIT ${capPlaceholder}
    ) capped`;

    const row = await queryOne<{ total: number }>(sql, builder.params());
    const total = row?.total ?? 0;
    return { total, capped: total >= COUNT_CAP };
  },

  async findBySlug(slug: string): Promise<PropertyDetailRow | null> {
    return queryOne<PropertyDetailRow>(
      `SELECT ${SUMMARY_SELECT},
              p.description, p.status, p.owner_id, p.deposit, p.maintenance_monthly,
              p.is_negotiable, p.balconies, p.carpet_area_sqft, p.floor_number,
              p.total_floors, p.age_years, p.available_from, p.amenities,
              p.address_line, p.pincode, p.latitude, p.longitude,
              p.views_count, p.leads_count, p.updated_at,
              owner.full_name  AS owner_full_name,
              owner.phone      AS owner_phone,
              owner.created_at AS owner_created_at
       ${SUMMARY_FROM}
       JOIN users owner ON owner.id = p.owner_id
       WHERE p.slug = $1`,
      [slug],
    );
  },

  async findById(id: string): Promise<PropertyDetailRow | null> {
    return queryOne<PropertyDetailRow>(
      `SELECT ${SUMMARY_SELECT},
              p.description, p.status, p.owner_id, p.deposit, p.maintenance_monthly,
              p.is_negotiable, p.balconies, p.carpet_area_sqft, p.floor_number,
              p.total_floors, p.age_years, p.available_from, p.amenities,
              p.address_line, p.pincode, p.latitude, p.longitude,
              p.views_count, p.leads_count, p.updated_at,
              owner.full_name  AS owner_full_name,
              owner.phone      AS owner_phone,
              owner.created_at AS owner_created_at
       ${SUMMARY_FROM}
       JOIN users owner ON owner.id = p.owner_id
       WHERE p.id = $1`,
      [id],
    );
  },

  /** Ownership check without hydrating the whole row. */
  async findOwnership(
    id: string,
  ): Promise<{ id: string; owner_id: string; status: PropertyStatus } | null> {
    return queryOne(`SELECT id, owner_id, status FROM properties WHERE id = $1`, [id]);
  },

  async listByOwner(input: {
    ownerId: string;
    status?: string | undefined;
    limit: number;
    cursor?: string | undefined;
  }): Promise<Array<PropertySummaryRow & { status: PropertyStatus }>> {
    const builder = new SqlBuilder();
    builder.where(([p]) => `p.owner_id = ${p}`, input.ownerId);
    if (input.status) {
      builder.where(([p]) => `p.status = ${p}::property_status`, input.status);
    }
    if (input.cursor) {
      const cursor = decodeCursor(input.cursor, 'owner_recent');
      builder.where(
        ([createdAt, id]) => `(p.created_at, p.id) < (${createdAt}::timestamptz, ${id}::uuid)`,
        cursor.value,
        cursor.id,
      );
    }
    const limitPlaceholder = builder.bind(input.limit + 1);

    const { rows } = await query<PropertySummaryRow & { status: PropertyStatus }>(
      `SELECT ${SUMMARY_SELECT}, p.status
       ${SUMMARY_FROM}
       ${builder.whereClause()}
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT ${limitPlaceholder}`,
      builder.params(),
    );
    return rows;
  },

  ownerCursor(row: PropertySummaryRow): CursorPayload {
    return { sort: 'owner_recent', value: row.created_at.toISOString(), id: row.id };
  },

  /**
   * ── Similar properties ────────────────────────────────────────────────────
   *
   * Two-phase by design.
   *
   * Phase 1 (candidate generation) is a pure index seek: same city, same
   * listing type, bedrooms within ±1 and price within ±40%. Those predicates
   * map exactly onto `properties_city_bedrooms_price_idx`, so the planner reads
   * a few hundred tuples instead of scanning 50k rows and scoring every one.
   *
   * Phase 2 (ranking) applies a weighted similarity score to that small
   * candidate set. Scoring in SQL rather than in Node avoids shipping hundreds
   * of rows over the wire only to discard all but six.
   *
   * The weights encode what a buyer actually treats as "similar": location
   * first, then size/config, then price proximity.
   */
  async findSimilar(input: {
    id: string;
    cityId: number;
    localityId: number | null;
    listingType: string;
    propertyType: string;
    bedrooms: number;
    price: number;
    areaSqft: number;
    amenities: string[];
    limit: number;
  }): Promise<Array<PropertySummaryRow & { similarity_score: number }>> {
    const { rows } = await query<PropertySummaryRow & { similarity_score: number }>(
      `
      WITH candidates AS (
        SELECT p.id
          FROM properties p
         WHERE p.status = 'PUBLISHED'
           AND p.city_id = $2
           AND p.listing_type = $3::listing_type
           AND p.id <> $1
           AND p.bedrooms BETWEEN $4::int - 1 AND $4::int + 1
           AND p.price BETWEEN $5::numeric * 0.6 AND $5::numeric * 1.4
         LIMIT 400
      ),
      -- Widening pass: sparse cities would otherwise return an empty carousel.
      -- Only evaluated when the tight pass came up short.
      widened AS (
        SELECT p.id
          FROM properties p
         WHERE p.status = 'PUBLISHED'
           AND p.city_id = $2
           AND p.id <> $1
           AND (SELECT count(*) FROM candidates) < $7::int
         LIMIT 400
      ),
      pool AS (
        SELECT id FROM candidates
        UNION
        SELECT id FROM widened
      )
      SELECT ${SUMMARY_SELECT},
             round(
               -- Location: the strongest signal a buyer uses.
                 (CASE WHEN p.locality_id IS NOT DISTINCT FROM $8::int THEN 30 ELSE 12 END)
               -- Same asset class.
               + (CASE WHEN p.property_type = $9::property_type THEN 22 ELSE 0 END)
               -- Configuration: exact BHK match, decaying with distance.
               + GREATEST(0, 18 - 9 * abs(p.bedrooms - $4::int))
               -- Price proximity, normalised against the reference price.
               + GREATEST(0, 20 * (1 - abs(p.price - $5::numeric) / NULLIF($5::numeric, 0)))
               -- Size proximity.
               + GREATEST(0, 10 * (1 - abs(p.area_sqft - $6::int)::numeric / NULLIF($6::int, 0)))
               -- Shared amenities, capped so a long list cannot dominate.
               + LEAST(6, cardinality(ARRAY(SELECT unnest(p.amenities) INTERSECT SELECT unnest($10::text[]))) * 1.5)
               -- Small nudge towards listings we have verified.
               + (CASE WHEN p.is_verified THEN 4 ELSE 0 END)
             , 2) AS similarity_score
      ${SUMMARY_FROM}
      WHERE p.id IN (SELECT id FROM pool)
      ORDER BY similarity_score DESC, p.published_at DESC NULLS LAST, p.id DESC
      LIMIT $7::int`,
      [
        input.id,
        input.cityId,
        input.listingType,
        input.bedrooms,
        input.price,
        input.areaSqft,
        input.limit,
        input.localityId,
        input.propertyType,
        input.amenities,
      ],
    );
    return rows;
  },

  /** Trigram-backed autocomplete over city, locality and listing titles. */
  async suggest(term: string, limit: number) {
    const { rows } = await query<{ kind: string; label: string; value: string; hits: number }>(
      `
      (
        SELECT 'city' AS kind, c.name AS label, c.slug AS value,
               coalesce(s.total_listings, 0)::int AS hits
          FROM cities c
          LEFT JOIN city_listing_stats s ON s.city_id = c.id
         WHERE c.name ILIKE $1 || '%' OR c.name % $1
         ORDER BY hits DESC
         LIMIT $2
      )
      UNION ALL
      (
        SELECT 'locality' AS kind, l.name || ', ' || c.name AS label,
               l.id::text AS value, 0 AS hits
          FROM localities l
          JOIN cities c ON c.id = l.city_id
         WHERE l.name ILIKE $1 || '%'
         LIMIT $2
      )`,
      [term, limit],
    );
    return rows;
  },

  // ─── Writes ───────────────────────────────────────────────────────────────

  async create(
    ownerId: string,
    input: CreatePropertyInput,
    slugSeed: string,
  ): Promise<PropertyDetailRow> {
    return withTransaction(async (client) => {
      // The slug embeds the generated id, so it is minted in two steps inside
      // one transaction: insert with a placeholder, then set the final slug.
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO properties (
           owner_id, slug, title, description, listing_type, property_type, status,
           furnishing, price, deposit, maintenance_monthly, is_negotiable,
           bedrooms, bathrooms, balconies, area_sqft, carpet_area_sqft,
           floor_number, total_floors, age_years, available_from, amenities,
           city_id, locality_id, address_line, pincode, latitude, longitude,
           published_at
         ) VALUES (
           $1, gen_random_uuid()::text, $2, $3, $4::listing_type, $5::property_type,
           $6::property_status, $7::furnishing, $8, $9, $10, $11,
           $12, $13, $14, $15, $16,
           $17, $18, $19, $20, $21::text[],
           $22, $23, $24, $25, $26, $27,
           CASE WHEN $6::property_status = 'PUBLISHED' THEN now() ELSE NULL END
         )
         RETURNING id`,
        [
          ownerId,
          input.title,
          input.description,
          input.listingType,
          input.propertyType,
          input.status,
          input.furnishing,
          input.price,
          input.deposit ?? null,
          input.maintenanceMonthly ?? null,
          input.isNegotiable,
          input.bedrooms,
          input.bathrooms,
          input.balconies,
          input.areaSqft,
          input.carpetAreaSqft ?? null,
          input.floorNumber ?? null,
          input.totalFloors ?? null,
          input.ageYears ?? null,
          input.availableFrom ?? null,
          input.amenities,
          input.cityId,
          input.localityId ?? null,
          input.addressLine ?? null,
          input.pincode ?? null,
          input.latitude ?? null,
          input.longitude ?? null,
        ],
      );

      const id = inserted.rows[0]!.id;
      await client.query('UPDATE properties SET slug = $2 WHERE id = $1', [
        id,
        `${slugSeed}-${id.replace(/-/g, '').slice(0, 8)}`,
      ]);

      return id;
    }).then(async (id) => {
      const record = await this.findById(id);
      return record as PropertyDetailRow;
    });
  },

  /**
   * Partial update expressed as a single statement.
   *
   * Each column uses `COALESCE($n, column)` guarded by an explicit "was this key
   * present?" boolean, which is the only way to distinguish "not supplied" from
   * "explicitly set to null" without generating dynamic SQL per request (and
   * losing plan reuse along with it).
   */
  async update(id: string, input: UpdatePropertyInput): Promise<PropertyDetailRow | null> {
    const has = (key: keyof UpdatePropertyInput): boolean =>
      Object.prototype.hasOwnProperty.call(input, key);

    await query(
      `UPDATE properties SET
         title               = COALESCE($2,  title),
         description         = COALESCE($3,  description),
         listing_type        = COALESCE($4::listing_type, listing_type),
         property_type       = COALESCE($5::property_type, property_type),
         furnishing          = COALESCE($6::furnishing, furnishing),
         price               = COALESCE($7,  price),
         is_negotiable       = COALESCE($8,  is_negotiable),
         bedrooms            = COALESCE($9,  bedrooms),
         bathrooms           = COALESCE($10, bathrooms),
         balconies           = COALESCE($11, balconies),
         area_sqft           = COALESCE($12, area_sqft),
         city_id             = COALESCE($13, city_id),
         status              = COALESCE($14::property_status, status),
         amenities           = COALESCE($15::text[], amenities),
         deposit             = CASE WHEN $16::boolean THEN $17 ELSE deposit END,
         maintenance_monthly = CASE WHEN $18::boolean THEN $19 ELSE maintenance_monthly END,
         carpet_area_sqft    = CASE WHEN $20::boolean THEN $21 ELSE carpet_area_sqft END,
         floor_number        = CASE WHEN $22::boolean THEN $23 ELSE floor_number END,
         total_floors        = CASE WHEN $24::boolean THEN $25 ELSE total_floors END,
         age_years           = CASE WHEN $26::boolean THEN $27 ELSE age_years END,
         available_from      = CASE WHEN $28::boolean THEN $29 ELSE available_from END,
         locality_id         = CASE WHEN $30::boolean THEN $31 ELSE locality_id END,
         address_line        = CASE WHEN $32::boolean THEN $33 ELSE address_line END,
         pincode             = CASE WHEN $34::boolean THEN $35 ELSE pincode END,
         latitude            = CASE WHEN $36::boolean THEN $37 ELSE latitude END,
         longitude           = CASE WHEN $38::boolean THEN $39 ELSE longitude END,
         -- Stamp published_at the first time a listing goes live, and never clear
         -- it afterwards: it is the sort key for the default feed.
         published_at        = CASE
                                 WHEN $14::property_status = 'PUBLISHED' AND published_at IS NULL
                                   THEN now()
                                 ELSE published_at
                               END
       WHERE id = $1`,
      [
        id,
        input.title ?? null,
        input.description ?? null,
        input.listingType ?? null,
        input.propertyType ?? null,
        input.furnishing ?? null,
        input.price ?? null,
        input.isNegotiable ?? null,
        input.bedrooms ?? null,
        input.bathrooms ?? null,
        input.balconies ?? null,
        input.areaSqft ?? null,
        input.cityId ?? null,
        input.status ?? null,
        input.amenities ?? null,
        has('deposit'),
        input.deposit ?? null,
        has('maintenanceMonthly'),
        input.maintenanceMonthly ?? null,
        has('carpetAreaSqft'),
        input.carpetAreaSqft ?? null,
        has('floorNumber'),
        input.floorNumber ?? null,
        has('totalFloors'),
        input.totalFloors ?? null,
        has('ageYears'),
        input.ageYears ?? null,
        has('availableFrom'),
        input.availableFrom ?? null,
        has('localityId'),
        input.localityId ?? null,
        has('addressLine'),
        input.addressLine ?? null,
        has('pincode'),
        input.pincode ?? null,
        has('latitude'),
        input.latitude ?? null,
        has('longitude'),
        input.longitude ?? null,
      ],
    );

    return this.findById(id);
  },

  async updateSlug(id: string, slug: string): Promise<void> {
    await query('UPDATE properties SET slug = $2 WHERE id = $1', [id, slug]);
  },

  /**
   * Soft delete.
   *
   * Leads reference properties with ON DELETE CASCADE, so a hard delete would
   * silently destroy the owner's inquiry history — and any listing that ever
   * received a lead is a record we are not free to discard. Archiving removes
   * it from every public read path (all of which filter on PUBLISHED) while
   * keeping the audit trail intact.
   */
  async archive(id: string): Promise<boolean> {
    const result = await query(
      `UPDATE properties SET status = 'ARCHIVED' WHERE id = $1 AND status <> 'ARCHIVED'`,
      [id],
    );
    return (result.rowCount ?? 0) > 0;
  },

  /** Fire-and-forget counter bump; never blocks the detail response. */
  async incrementViews(id: string): Promise<void> {
    await query('UPDATE properties SET views_count = views_count + 1 WHERE id = $1', [id]);
  },

  // ─── Images ───────────────────────────────────────────────────────────────

  async listImages(propertyId: string): Promise<PropertyImage[]> {
    const { rows } = await query<{
      id: string;
      url: string;
      thumbnail_url: string;
      alt_text: string | null;
      width: number;
      height: number;
      position: number;
    }>(
      `SELECT id, url, thumbnail_url, alt_text, width, height, position
         FROM property_images
        WHERE property_id = $1
        ORDER BY position`,
      [propertyId],
    );

    return rows.map((row) => ({
      id: row.id,
      url: row.url,
      thumbnailUrl: row.thumbnail_url,
      altText: row.alt_text,
      width: row.width,
      height: row.height,
      position: row.position,
    }));
  },

  async countImages(propertyId: string): Promise<number> {
    const row = await queryOne<{ count: number }>(
      'SELECT count(*)::int AS count FROM property_images WHERE property_id = $1',
      [propertyId],
    );
    return row?.count ?? 0;
  },

  async insertImages(
    propertyId: string,
    images: Array<{
      storageKey: string;
      url: string;
      thumbnailUrl: string;
      altText: string | null;
      width: number;
      height: number;
      sizeBytes: number;
    }>,
  ): Promise<PropertyImage[]> {
    return withTransaction(async (client) => {
      // Lock the row so two concurrent uploads cannot claim the same position
      // and trip the unique index.
      await client.query('SELECT id FROM properties WHERE id = $1 FOR UPDATE', [propertyId]);

      const next = await client.query<{ next_position: number }>(
        `SELECT coalesce(max(position) + 1, 0) AS next_position
           FROM property_images WHERE property_id = $1`,
        [propertyId],
      );
      let position = next.rows[0]?.next_position ?? 0;

      const inserted: PropertyImage[] = [];
      for (const image of images) {
        const row = await client.query<{
          id: string;
          url: string;
          thumbnail_url: string;
          alt_text: string | null;
          width: number;
          height: number;
          position: number;
        }>(
          `INSERT INTO property_images
             (property_id, storage_key, url, thumbnail_url, alt_text, width, height, size_bytes, position)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id, url, thumbnail_url, alt_text, width, height, position`,
          [
            propertyId,
            image.storageKey,
            image.url,
            image.thumbnailUrl,
            image.altText,
            image.width,
            image.height,
            image.sizeBytes,
            position++,
          ],
        );
        const created = row.rows[0]!;
        inserted.push({
          id: created.id,
          url: created.url,
          thumbnailUrl: created.thumbnail_url,
          altText: created.alt_text,
          width: created.width,
          height: created.height,
          position: created.position,
        });
      }
      return inserted;
    });
  },

  async deleteImage(propertyId: string, imageId: string): Promise<string | null> {
    const row = await queryOne<{ storage_key: string }>(
      'DELETE FROM property_images WHERE property_id = $1 AND id = $2 RETURNING storage_key',
      [propertyId, imageId],
    );
    return row?.storage_key ?? null;
  },

  /** Rewrites gallery order atomically; the caller supplies the full id list. */
  async reorderImages(propertyId: string, imageIds: string[]): Promise<void> {
    await withTransaction(async (client: PoolClient) => {
      // Park positions in a range that cannot collide with the target values,
      // because the (property_id, position) unique index is checked per row.
      await client.query(
        'UPDATE property_images SET position = position + 1000 WHERE property_id = $1',
        [propertyId],
      );
      await client.query(
        `UPDATE property_images AS pi
            SET position = ordered.ord - 1
           FROM (SELECT id, row_number() OVER () AS ord FROM unnest($2::uuid[]) AS id) AS ordered
          WHERE pi.id = ordered.id AND pi.property_id = $1`,
        [propertyId, imageIds],
      );
    });
  },

  async listCities() {
    const { rows } = await query<{
      city_id: number;
      city_name: string;
      city_slug: string;
      state: string;
      total_listings: number;
    }>(
      `SELECT city_id, city_name, city_slug, state, total_listings
         FROM city_listing_stats
        ORDER BY total_listings DESC, city_name ASC`,
    );
    return rows;
  },

  /** Slugs for the Next.js sitemap; capped because sitemaps are paginated. */
  async listPublishedSlugs(limit: number, offset: number) {
    const { rows } = await query<{ slug: string; updated_at: Date }>(
      `SELECT slug, updated_at
         FROM properties
        WHERE status = 'PUBLISHED'
        ORDER BY published_at DESC, id DESC
        LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    return rows;
  },
};

export { encodeCursor };
export type { CursorPayload };
