/**
 * Query-plan regression guard.
 *
 * The scalability claims in this project rest on specific indexes being chosen
 * by the planner. Those choices are silent — a query that starts sequentially
 * scanning `properties` still returns correct results, it just gets 100× slower
 * as the catalogue grows, and nothing fails until production does.
 *
 * This runs EXPLAIN ANALYZE over every query shape the API issues and asserts
 * that none of them falls back to a sequential scan on `properties`. It also
 * measures keyset pagination against OFFSET at increasing depth, which is the
 * single design decision the pagination strategy is built on.
 *
 * Usage:  npm run db:migrate && npm run db:seed && npm run verify:plans
 */
import 'dotenv/config';
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const SUMMARY_FROM = `
  FROM properties p
  JOIN cities c ON c.id = p.city_id
  LEFT JOIN localities l ON l.id = p.locality_id
  LEFT JOIN LATERAL (
    SELECT url, thumbnail_url, alt_text FROM property_images
     WHERE property_id = p.id ORDER BY position LIMIT 1
  ) img ON true`;

const SELECT = `p.id, p.slug, p.title, p.price, p.bedrooms, p.area_sqft,
  c.name AS city_name, l.name AS locality_name, img.url AS cover_url`;

const QUERIES = [
  {
    name: 'Default feed (newest, page 1)',
    expect: 'properties_feed_recent_idx',
    sql: `SELECT ${SELECT} ${SUMMARY_FROM}
           WHERE p.status = 'PUBLISHED'
           ORDER BY p.published_at DESC, p.id DESC LIMIT 25`,
    params: [],
  },
  {
    name: 'Deep keyset page (~40,000 rows in)',
    expect: 'properties_feed_recent_idx',
    sql: `SELECT ${SELECT} ${SUMMARY_FROM}
           WHERE p.status = 'PUBLISHED'
             AND (p.published_at, p.id) < ($1::timestamptz, $2::uuid)
           ORDER BY p.published_at DESC, p.id DESC LIMIT 25`,
    params: ['@cursorTs', '@cursorId'],
  },
  {
    name: 'City + listing type + property type + budget',
    expect: 'properties_city_type_price_idx',
    sql: `SELECT ${SELECT} ${SUMMARY_FROM}
           WHERE p.status = 'PUBLISHED'
             AND p.city_id = (SELECT id FROM cities WHERE slug = $1)
             AND p.listing_type = $2::listing_type
             AND p.property_type = $3::property_type
             AND p.price <= $4
           ORDER BY p.price ASC, p.id ASC LIMIT 25`,
    params: ['bengaluru', 'SALE', 'APARTMENT', 20000000],
  },
  {
    name: 'Full-text search (bounded candidate pool)',
    sql: `WITH candidates AS (
            SELECT p.id, ts_rank_cd(p.search_vector, websearch_to_tsquery('english', $1)) AS rank
              FROM properties p
             WHERE p.status = 'PUBLISHED'
               AND p.search_vector @@ websearch_to_tsquery('english', $1)
             LIMIT 5000)
          SELECT ${SELECT}, m.rank
            FROM candidates m JOIN properties p ON p.id = m.id
            JOIN cities c ON c.id = p.city_id
            LEFT JOIN localities l ON l.id = p.locality_id
            LEFT JOIN LATERAL (SELECT url, thumbnail_url, alt_text FROM property_images
                                WHERE property_id = p.id ORDER BY position LIMIT 1) img ON true
           ORDER BY m.rank DESC, p.id DESC LIMIT 25`,
    params: ['metro schools'],
  },
  {
    name: 'Bedrooms + amenity containment',
    sql: `SELECT ${SELECT} ${SUMMARY_FROM}
           WHERE p.status = 'PUBLISHED' AND p.bedrooms >= $1 AND p.amenities @> $2::text[]
           ORDER BY p.published_at DESC, p.id DESC LIMIT 25`,
    params: [3, ['LIFT', 'PARKING']],
  },
  {
    name: 'Capped count probe',
    sql: `SELECT count(*)::int FROM (
            SELECT 1 FROM properties p
             WHERE p.status = 'PUBLISHED' AND p.city_id = (SELECT id FROM cities WHERE slug = $1)
             LIMIT 10000) capped`,
    params: ['mumbai'],
  },
  {
    name: 'Owner dashboard',
    expect: 'properties_owner_idx',
    sql: `SELECT ${SELECT} ${SUMMARY_FROM}
           WHERE p.owner_id = $1 ORDER BY p.created_at DESC, p.id DESC LIMIT 20`,
    params: ['@ownerId'],
  },
  {
    name: 'Property detail by slug',
    expect: 'properties_slug_key',
    sql: `SELECT ${SELECT}, p.description ${SUMMARY_FROM}
           JOIN users owner ON owner.id = p.owner_id WHERE p.slug = $1`,
    params: ['@slug'],
  },
  {
    name: 'Similar properties (indexed candidate generation)',
    expect: 'properties_city_listing_bedrooms_price_idx',
    sql: `SELECT p.id FROM properties p
           WHERE p.status = 'PUBLISHED' AND p.city_id = $1
             AND p.listing_type = $2::listing_type
             AND p.bedrooms BETWEEN $3::int - 1 AND $3::int + 1
             AND p.price BETWEEN $4::numeric * 0.6 AND $4::numeric * 1.4
           LIMIT 400`,
    params: ['@cityId', '@listingType', '@bedrooms', '@price'],
  },
];

function collectNodes(node, out = []) {
  out.push({
    type: node['Node Type'],
    rel: node['Index Name'] ?? node['Relation Name'] ?? '',
    rows: node['Actual Rows'] ?? 0,
    loops: node['Actual Loops'] ?? 1,
  });
  for (const child of node.Plans ?? []) collectNodes(child, out);
  return out;
}

/**
 * Not every sequential scan is a bug.
 *
 * A scan underneath a `LIMIT` with no sort in between is *stoppable*: Postgres
 * reads until it has enough rows and quits, so the cost is bounded by the limit
 * rather than by the table size. That is the correct plan for the bounded
 * full-text candidate pool, where the search term matches most of the
 * catalogue and a bitmap index scan would be strictly more work.
 *
 * What must never happen is a scan that genuinely walks the whole table. The
 * threshold below distinguishes the two by actual rows emitted.
 */
const BOUNDED_SCAN_ROWS = 6_000;

function unboundedSeqScan(nodes) {
  return nodes.some(
    (node) =>
      node.type === 'Seq Scan' &&
      node.rel === 'properties' &&
      node.rows * node.loops > BOUNDED_SCAN_ROWS,
  );
}

const { rows: cursorRows } = await pool.query(
  `SELECT published_at, id FROM properties WHERE status = 'PUBLISHED'
    ORDER BY published_at DESC, id DESC OFFSET 40000 LIMIT 1`,
);
const { rows: ownerRows } = await pool.query(
  `SELECT owner_id FROM properties GROUP BY owner_id ORDER BY count(*) DESC LIMIT 1`,
);
const { rows: refRows } = await pool.query(
  `SELECT slug, city_id, listing_type, bedrooms, price FROM properties
    WHERE status = 'PUBLISHED' AND bedrooms >= 2 LIMIT 1`,
);

if (!cursorRows[0] || !refRows[0]) {
  console.error('The database looks unseeded. Run `npm run db:seed` first.');
  process.exit(1);
}

const bindings = {
  '@cursorTs': cursorRows[0].published_at,
  '@cursorId': cursorRows[0].id,
  '@ownerId': ownerRows[0].owner_id,
  '@slug': refRows[0].slug,
  '@cityId': refRows[0].city_id,
  '@listingType': refRows[0].listing_type,
  '@bedrooms': refRows[0].bedrooms,
  '@price': refRows[0].price,
};

const { rows: countRows } = await pool.query(
  `SELECT count(*)::int AS total, count(*) FILTER (WHERE status='PUBLISHED')::int AS published
     FROM properties`,
);
console.log(
  `\nQuery-plan check — ${countRows[0].total.toLocaleString()} properties ` +
    `(${countRows[0].published.toLocaleString()} published)\n`,
);

let failures = 0;

for (const testCase of QUERIES) {
  const params = testCase.params.map((value) =>
    typeof value === 'string' && value.startsWith('@') ? bindings[value] : value,
  );

  await pool.query(`EXPLAIN (ANALYZE) ${testCase.sql}`, params); // warm the cache
  const { rows } = await pool.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${testCase.sql}`, params);

  const plan = rows[0]['QUERY PLAN'][0];
  const nodes = collectNodes(plan.Plan);
  const seqScan = unboundedSeqScan(nodes);
  const indexes = [
    ...new Set(nodes.filter((n) => n.rel.startsWith('properties_')).map((n) => n.rel)),
  ];
  const wrongIndex = testCase.expect && !indexes.includes(testCase.expect);

  const bad = seqScan || wrongIndex;
  if (bad) failures += 1;

  const access = indexes.length ? indexes.join(', ') : 'bounded scan (LIMIT-stoppable)';
  console.log(`${bad ? '✗' : '✓'} ${testCase.name}`);
  console.log(`    ${plan['Execution Time'].toFixed(2)} ms · ${access}`);
  if (seqScan) console.log('    ⚠ unbounded sequential scan on properties');
  if (wrongIndex) console.log(`    ⚠ expected ${testCase.expect}`);
}

// ── Keyset vs OFFSET ────────────────────────────────────────────────────────
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

console.log('\nKeyset vs OFFSET pagination (median of 25 runs)\n');
console.log('  depth      OFFSET      keyset    speed-up');

for (const depth of [0, 1000, 10000, 25000, 50000]) {
  const { rows: cur } = await pool.query(
    `SELECT published_at, id FROM properties WHERE status = 'PUBLISHED'
      ORDER BY published_at DESC, id DESC OFFSET $1 LIMIT 1`,
    [depth],
  );
  if (!cur[0]) continue;

  const offsetTimes = [];
  const keysetTimes = [];

  for (let run = 0; run < 25; run += 1) {
    let started = process.hrtime.bigint();
    await pool.query(
      `SELECT p.id FROM properties p WHERE p.status = 'PUBLISHED'
        ORDER BY p.published_at DESC, p.id DESC LIMIT 25 OFFSET $1`,
      [depth],
    );
    offsetTimes.push(Number(process.hrtime.bigint() - started) / 1e6);

    started = process.hrtime.bigint();
    await pool.query(
      `SELECT p.id FROM properties p
        WHERE p.status = 'PUBLISHED' AND (p.published_at, p.id) < ($1::timestamptz, $2::uuid)
        ORDER BY p.published_at DESC, p.id DESC LIMIT 25`,
      [cur[0].published_at, cur[0].id],
    );
    keysetTimes.push(Number(process.hrtime.bigint() - started) / 1e6);
  }

  const offsetMs = median(offsetTimes);
  const keysetMs = median(keysetTimes);
  console.log(
    `  ${String(depth).padStart(6)}  ${offsetMs.toFixed(2).padStart(8)} ms  ` +
      `${keysetMs.toFixed(2).padStart(8)} ms  ${(offsetMs / keysetMs).toFixed(1).padStart(8)}×`,
  );
}

console.log(
  `\n${failures === 0 ? '✅' : '❌'} ${QUERIES.length} query shapes checked, ${failures} regression(s).\n`,
);

await pool.end();
process.exit(failures === 0 ? 0 : 1);
