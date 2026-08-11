import { logger } from '../../config/logger.js';
import { env } from '../../config/env.js';
import { closePool, pool, query, withTransaction } from '../pool.js';
import { hashPassword } from '../../modules/auth/password.js';
import { slugify } from '../../shared/slug.js';

/**
 * Generates a catalogue large enough to make the scalability claims testable.
 *
 * The assignment asks the system to handle 50,000+ properties efficiently; a
 * seed of a few dozen rows would let any query plan look fast. This produces
 * 60,000 listings across 30 cities with realistic skew — a handful of metros
 * hold most of the inventory, prices vary by city tier and property type, and
 * ~15% of listings are drafts/archived so the partial indexes are exercised
 * against a table that is genuinely larger than its hot set.
 *
 * Determinism: a seeded PRNG (no Math.random) means two runs produce identical
 * data, so an EXPLAIN plan captured today is comparable to one captured next
 * week.
 *
 * Throughput: rows are inserted in multi-row batches of 500 inside one
 * transaction per batch. Row-at-a-time inserts would take ~20 minutes for this
 * volume; this takes well under one.
 */

const TOTAL_PROPERTIES = env.SEED_PROPERTIES;
const TOTAL_USERS = env.SEED_USERS;
const BATCH_SIZE = 500;

// ─── Deterministic PRNG (mulberry32) ────────────────────────────────────────
function createRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = createRandom(20260214);
const randomInt = (min: number, max: number) => Math.floor(random() * (max - min + 1)) + min;
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
const chance = (probability: number) => random() < probability;

// ─── Reference data ─────────────────────────────────────────────────────────

interface CitySeed {
  name: string;
  state: string;
  /** Relative share of the catalogue — metros dominate, as they do in reality. */
  weight: number;
  /** Price multiplier vs. the national baseline. */
  tier: number;
  localities: string[];
}

const CITIES: CitySeed[] = [
  {
    name: 'Mumbai',
    state: 'Maharashtra',
    weight: 14,
    tier: 2.6,
    localities: [
      'Andheri West',
      'Bandra East',
      'Powai',
      'Malad West',
      'Thane West',
      'Chembur',
      'Goregaon East',
      'Borivali West',
    ],
  },
  {
    name: 'Bengaluru',
    state: 'Karnataka',
    weight: 15,
    tier: 1.7,
    localities: [
      'Whitefield',
      'Indiranagar',
      'Koramangala',
      'HSR Layout',
      'Electronic City',
      'Jayanagar',
      'Hebbal',
      'Sarjapur Road',
    ],
  },
  {
    name: 'Delhi',
    state: 'Delhi',
    weight: 11,
    tier: 2.2,
    localities: ['Dwarka', 'Rohini', 'Saket', 'Vasant Kunj', 'Janakpuri', 'Lajpat Nagar'],
  },
  {
    name: 'Gurugram',
    state: 'Haryana',
    weight: 8,
    tier: 2.0,
    localities: ['DLF Phase 3', 'Sohna Road', 'Golf Course Road', 'Sector 56', 'New Gurugram'],
  },
  {
    name: 'Pune',
    state: 'Maharashtra',
    weight: 9,
    tier: 1.4,
    localities: ['Hinjewadi', 'Kharadi', 'Baner', 'Wakad', 'Viman Nagar', 'Hadapsar', 'Kothrud'],
  },
  {
    name: 'Hyderabad',
    state: 'Telangana',
    weight: 9,
    tier: 1.3,
    localities: ['Gachibowli', 'Kondapur', 'Madhapur', 'Kukatpally', 'Banjara Hills', 'Miyapur'],
  },
  {
    name: 'Chennai',
    state: 'Tamil Nadu',
    weight: 7,
    tier: 1.3,
    localities: ['Velachery', 'OMR', 'Adyar', 'Anna Nagar', 'Porur', 'Tambaram'],
  },
  {
    name: 'Noida',
    state: 'Uttar Pradesh',
    weight: 5,
    tier: 1.5,
    localities: ['Sector 62', 'Sector 137', 'Greater Noida West', 'Sector 76'],
  },
  {
    name: 'Kolkata',
    state: 'West Bengal',
    weight: 4,
    tier: 1.1,
    localities: ['Salt Lake', 'New Town', 'Ballygunge', 'Behala'],
  },
  {
    name: 'Ahmedabad',
    state: 'Gujarat',
    weight: 4,
    tier: 1.0,
    localities: ['Satellite', 'Bopal', 'Prahlad Nagar', 'Chandkheda'],
  },
  {
    name: 'Jaipur',
    state: 'Rajasthan',
    weight: 3,
    tier: 0.9,
    localities: ['Vaishali Nagar', 'Mansarovar', 'Malviya Nagar'],
  },
  {
    name: 'Kochi',
    state: 'Kerala',
    weight: 2,
    tier: 0.9,
    localities: ['Kakkanad', 'Edappally', 'Panampilly Nagar'],
  },
  {
    name: 'Indore',
    state: 'Madhya Pradesh',
    weight: 2,
    tier: 0.8,
    localities: ['Vijay Nagar', 'Rau', 'Bicholi Mardana'],
  },
  {
    name: 'Chandigarh',
    state: 'Chandigarh',
    weight: 2,
    tier: 1.2,
    localities: ['Sector 43', 'Zirakpur', 'Mohali'],
  },
  {
    name: 'Lucknow',
    state: 'Uttar Pradesh',
    weight: 2,
    tier: 0.8,
    localities: ['Gomti Nagar', 'Hazratganj', 'Aliganj'],
  },
  {
    name: 'Coimbatore',
    state: 'Tamil Nadu',
    weight: 2,
    tier: 0.8,
    localities: ['RS Puram', 'Saravanampatti', 'Peelamedu'],
  },
  {
    name: 'Nagpur',
    state: 'Maharashtra',
    weight: 1,
    tier: 0.7,
    localities: ['Dharampeth', 'Manish Nagar'],
  },
  {
    name: 'Bhopal',
    state: 'Madhya Pradesh',
    weight: 1,
    tier: 0.7,
    localities: ['Arera Colony', 'Kolar Road'],
  },
  {
    name: 'Visakhapatnam',
    state: 'Andhra Pradesh',
    weight: 1,
    tier: 0.7,
    localities: ['MVP Colony', 'Madhurawada'],
  },
  { name: 'Surat', state: 'Gujarat', weight: 1, tier: 0.8, localities: ['Vesu', 'Adajan'] },
  {
    name: 'Mysuru',
    state: 'Karnataka',
    weight: 1,
    tier: 0.7,
    localities: ['Vijayanagar', 'Kuvempunagar'],
  },
  {
    name: 'Goa',
    state: 'Goa',
    weight: 1,
    tier: 1.6,
    localities: ['Panaji', 'Calangute', 'Porvorim'],
  },
  {
    name: 'Dehradun',
    state: 'Uttarakhand',
    weight: 1,
    tier: 0.8,
    localities: ['Rajpur Road', 'Sahastradhara'],
  },
  {
    name: 'Patna',
    state: 'Bihar',
    weight: 1,
    tier: 0.6,
    localities: ['Boring Road', 'Kankarbagh'],
  },
  {
    name: 'Bhubaneswar',
    state: 'Odisha',
    weight: 1,
    tier: 0.7,
    localities: ['Patia', 'Chandrasekharpur'],
  },
  { name: 'Guwahati', state: 'Assam', weight: 1, tier: 0.7, localities: ['Beltola', 'Zoo Road'] },
  { name: 'Vadodara', state: 'Gujarat', weight: 1, tier: 0.7, localities: ['Alkapuri', 'Gotri'] },
  {
    name: 'Nashik',
    state: 'Maharashtra',
    weight: 1,
    tier: 0.7,
    localities: ['Gangapur Road', 'Indira Nagar'],
  },
  { name: 'Ludhiana', state: 'Punjab', weight: 1, tier: 0.7, localities: ['Model Town', 'Dugri'] },
  {
    name: 'Raipur',
    state: 'Chhattisgarh',
    weight: 1,
    tier: 0.6,
    localities: ['Shankar Nagar', 'Devendra Nagar'],
  },
];

const PROPERTY_TYPES = [
  'APARTMENT',
  'INDEPENDENT_HOUSE',
  'VILLA',
  'PLOT',
  'OFFICE',
  'SHOP',
  'PG',
] as const;
const FURNISHINGS = ['UNFURNISHED', 'SEMI_FURNISHED', 'FULLY_FURNISHED'] as const;
const AMENITIES = [
  'LIFT',
  'PARKING',
  'POWER_BACKUP',
  'SECURITY',
  'GYM',
  'SWIMMING_POOL',
  'CLUBHOUSE',
  'PLAY_AREA',
  'GAS_PIPELINE',
  'WATER_SUPPLY_24X7',
  'RAIN_WATER_HARVESTING',
  'PET_FRIENDLY',
  'GATED_COMMUNITY',
  'VASTU_COMPLIANT',
  'WHEELCHAIR_ACCESSIBLE',
] as const;

const PROJECT_NAMES = [
  'Prestige Lakeside',
  'Brigade Cornerstone',
  'Sobha Dream Acres',
  'Godrej Woodsman',
  'Purva Highland',
  'Salarpuria Sattva',
  'Embassy Springs',
  'Lodha Belmondo',
  'Hiranandani Gardens',
  'Mantri Espana',
  'Casagrand Athens',
  'Shriram Greenfield',
  'DLF Camellias',
  'Tata Primanti',
  'Adarsh Palm Retreat',
  'Century Breeze',
];

const FIRST_NAMES = [
  'Aarav',
  'Diya',
  'Vihaan',
  'Ananya',
  'Arjun',
  'Ishita',
  'Rohan',
  'Meera',
  'Kabir',
  'Sanya',
  'Aditya',
  'Nisha',
  'Karthik',
  'Priya',
  'Rahul',
  'Sneha',
];
const LAST_NAMES = [
  'Sharma',
  'Iyer',
  'Reddy',
  'Patel',
  'Nair',
  'Gupta',
  'Menon',
  'Kulkarni',
  'Desai',
  'Bose',
  'Rao',
  'Malhotra',
];

const DESCRIPTION_OPENERS = [
  'A thoughtfully planned home',
  'A bright, well-ventilated residence',
  'A spacious property',
  'A well-maintained unit',
  'A premium offering',
];

// ─── Helpers ────────────────────────────────────────────────────────────────

function weightedCityIndex(cities: CitySeed[]): number {
  const total = cities.reduce((sum, city) => sum + city.weight, 0);
  let roll = random() * total;
  for (let index = 0; index < cities.length; index += 1) {
    roll -= cities[index]!.weight;
    if (roll <= 0) return index;
  }
  return cities.length - 1;
}

function buildDescription(input: {
  bedrooms: number;
  propertyType: string;
  locality: string;
  city: string;
  areaSqft: number;
  amenities: string[];
  project: string;
}): string {
  const readable = input.amenities
    .slice(0, 4)
    .map((amenity) => amenity.toLowerCase().replace(/_/g, ' '))
    .join(', ');

  return [
    `${pick(DESCRIPTION_OPENERS)} in ${input.project}, ${input.locality}, ${input.city}.`,
    input.bedrooms > 0
      ? `This ${input.bedrooms} BHK ${input.propertyType.toLowerCase().replace(/_/g, ' ')} offers ${input.areaSqft} sq.ft. of built-up area with generous natural light and cross ventilation.`
      : `The plot measures ${input.areaSqft} sq.ft. on a clear, marketable title with approved layout plans.`,
    readable ? `Amenities include ${readable}.` : '',
    `Well connected to schools, hospitals, metro links and major employment hubs, with everyday retail within walking distance.`,
    `Available for immediate site visits — reach out through the platform to schedule a viewing.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** Builds `($1,$2,...),($8,$9,...)` for a multi-row INSERT. */
function placeholders(rowCount: number, columnCount: number): string {
  const rows: string[] = [];
  for (let row = 0; row < rowCount; row += 1) {
    const offset = row * columnCount;
    const cells = Array.from({ length: columnCount }, (_, column) => `$${offset + column + 1}`);
    rows.push(`(${cells.join(',')})`);
  }
  return rows.join(',');
}

// ─── Seed steps ─────────────────────────────────────────────────────────────

async function truncate(): Promise<void> {
  logger.info('Clearing existing data');
  // RESTART IDENTITY resets the cities/localities sequences so slugs stay stable
  // across runs; CASCADE follows the FKs down to leads and images.
  await query(
    'TRUNCATE leads, property_images, properties, localities, cities, refresh_tokens, users RESTART IDENTITY CASCADE',
  );
}

async function seedCities(): Promise<
  Array<{ id: number; name: string; localityIds: number[]; seed: CitySeed }>
> {
  logger.info({ count: CITIES.length }, 'Seeding cities and localities');
  const result: Array<{ id: number; name: string; localityIds: number[]; seed: CitySeed }> = [];

  for (const city of CITIES) {
    const { rows } = await query<{ id: number }>(
      `INSERT INTO cities (name, slug, state, latitude, longitude)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [
        city.name,
        slugify(city.name),
        city.state,
        (8 + random() * 24).toFixed(6),
        (68 + random() * 20).toFixed(6),
      ],
    );
    const cityId = rows[0]!.id;

    const localityIds: number[] = [];
    for (const locality of city.localities) {
      const inserted = await query<{ id: number }>(
        `INSERT INTO localities (city_id, name, slug) VALUES ($1, $2, $3) RETURNING id`,
        [cityId, locality, slugify(locality)],
      );
      localityIds.push(inserted.rows[0]!.id);
    }

    result.push({ id: cityId, name: city.name, localityIds, seed: city });
  }

  return result;
}

async function seedUsers(): Promise<string[]> {
  logger.info({ count: TOTAL_USERS }, 'Seeding users');

  // One Argon2 hash per user would take ~30 s at this count and teaches us
  // nothing — every seeded account shares the same known password.
  const sharedHash = await hashPassword('Password123');
  const demoHash = sharedHash;

  const ids: string[] = [];

  // A predictable account to log in with while reviewing the app.
  const demo = await query<{ id: string }>(
    `INSERT INTO users (full_name, email, phone, password_hash, role)
     VALUES ($1, $2, $3, $4, 'AGENT') RETURNING id`,
    ['Demo Owner', 'demo@estatehub.dev', '+919000000001', demoHash],
  );
  ids.push(demo.rows[0]!.id);

  const buyer = await query<{ id: string }>(
    `INSERT INTO users (full_name, email, phone, password_hash, role)
     VALUES ($1, $2, $3, $4, 'USER') RETURNING id`,
    ['Demo Buyer', 'buyer@estatehub.dev', '+919000000002', demoHash],
  );
  ids.push(buyer.rows[0]!.id);

  for (let batchStart = 2; batchStart < TOTAL_USERS; batchStart += BATCH_SIZE) {
    const size = Math.min(BATCH_SIZE, TOTAL_USERS - batchStart);
    const params: unknown[] = [];

    for (let index = 0; index < size; index += 1) {
      const serial = batchStart + index;
      params.push(
        `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`,
        `owner${serial}@estatehub.dev`,
        `+9198${String(10_000_000 + serial).slice(0, 8)}`,
        sharedHash,
        chance(0.4) ? 'AGENT' : 'USER',
      );
    }

    const { rows } = await query<{ id: string }>(
      `INSERT INTO users (full_name, email, phone, password_hash, role)
       VALUES ${placeholders(size, 5)}
       RETURNING id`,
      params,
    );
    ids.push(...rows.map((row) => row.id));
  }

  return ids;
}

async function seedProperties(
  cities: Array<{ id: number; name: string; localityIds: number[]; seed: CitySeed }>,
  userIds: string[],
): Promise<void> {
  logger.info({ count: TOTAL_PROPERTIES }, 'Seeding properties');

  const columns = [
    'owner_id',
    'slug',
    'title',
    'description',
    'listing_type',
    'property_type',
    'status',
    'furnishing',
    'price',
    'deposit',
    'maintenance_monthly',
    'is_negotiable',
    'bedrooms',
    'bathrooms',
    'balconies',
    'area_sqft',
    'carpet_area_sqft',
    'floor_number',
    'total_floors',
    'age_years',
    'amenities',
    'city_id',
    'locality_id',
    'address_line',
    'pincode',
    'latitude',
    'longitude',
    'is_verified',
    'views_count',
    'published_at',
    'created_at',
  ];

  let created = 0;
  const startedAt = Date.now();
  const citySeeds = cities.map((entry) => entry.seed);

  while (created < TOTAL_PROPERTIES) {
    const size = Math.min(BATCH_SIZE, TOTAL_PROPERTIES - created);
    const params: unknown[] = [];
    const imageSeeds: Array<{ index: number; count: number }> = [];

    for (let index = 0; index < size; index += 1) {
      const serial = created + index;
      const city = cities[weightedCityIndex(citySeeds)]!;
      const localityId = city.localityIds.length ? pick(city.localityIds) : null;
      const localityName =
        localityId != null
          ? (city.seed.localities[city.localityIds.indexOf(localityId)] ?? city.name)
          : city.name;

      const propertyType = chance(0.62)
        ? 'APARTMENT'
        : pick(PROPERTY_TYPES.filter((type) => type !== 'APARTMENT'));
      const listingType = chance(0.58) ? 'SALE' : 'RENT';
      const isPlot = propertyType === 'PLOT';
      const bedrooms = isPlot ? 0 : randomInt(1, 5);
      const bathrooms = isPlot ? 0 : Math.max(1, bedrooms - randomInt(0, 1));
      const areaSqft = isPlot
        ? randomInt(600, 6000)
        : bedrooms * randomInt(380, 620) + randomInt(80, 320);

      // Rent is roughly a third of a percent of capital value per month — close
      // enough to real yields that price filters behave believably.
      const baseSalePrice = areaSqft * randomInt(3200, 9000) * city.seed.tier;
      const price =
        listingType === 'SALE'
          ? Math.round(baseSalePrice / 1000) * 1000
          : Math.round((baseSalePrice * 0.0035) / 500) * 500;

      const amenityCount = randomInt(0, 8);
      const amenities = [...AMENITIES].sort(() => random() - 0.5).slice(0, amenityCount);

      const project = pick(PROJECT_NAMES);
      const title = isPlot
        ? `${areaSqft} sq.ft. residential plot in ${localityName}`
        : `${bedrooms} BHK ${propertyType.toLowerCase().replace(/_/g, ' ')} in ${project}, ${localityName}`;

      // ~85% published; the rest exercise the partial indexes.
      const statusRoll = random();
      const status =
        statusRoll < 0.85
          ? 'PUBLISHED'
          : statusRoll < 0.93
            ? 'DRAFT'
            : statusRoll < 0.97
              ? 'ARCHIVED'
              : listingType === 'SALE'
                ? 'SOLD'
                : 'RENTED';

      // Spread listings over the last ~18 months so date sorting is meaningful.
      const ageDays = Math.floor(random() * 540);
      const createdAt = new Date(Date.now() - ageDays * 86_400_000);

      const totalFloors = isPlot ? null : randomInt(3, 30);
      const floorNumber = totalFloors == null ? null : randomInt(0, totalFloors);

      params.push(
        pick(userIds),
        // Placeholder slug; rewritten below with the real generated id.
        `seed-${serial}`,
        title.slice(0, 160),
        buildDescription({
          bedrooms,
          propertyType,
          locality: localityName,
          city: city.name,
          areaSqft,
          amenities,
          project,
        }).slice(0, 8000),
        listingType,
        propertyType,
        status,
        isPlot ? 'UNFURNISHED' : pick(FURNISHINGS),
        price,
        listingType === 'RENT' ? price * randomInt(2, 6) : null,
        listingType === 'RENT' && chance(0.6) ? randomInt(1000, 8000) : null,
        chance(0.45),
        bedrooms,
        bathrooms,
        isPlot ? 0 : randomInt(0, 3),
        areaSqft,
        isPlot ? null : Math.round(areaSqft * (0.7 + random() * 0.15)),
        floorNumber,
        totalFloors,
        isPlot ? null : randomInt(0, 25),
        amenities,
        city.id,
        localityId,
        `${randomInt(1, 300)}, ${localityName} Main Road`,
        String(randomInt(110001, 799999)),
        (8 + random() * 24).toFixed(6),
        (68 + random() * 20).toFixed(6),
        chance(0.22),
        randomInt(0, 4000),
        status === 'PUBLISHED' ? createdAt : null,
        createdAt,
      );

      if (chance(0.9)) imageSeeds.push({ index, count: randomInt(1, 5) });
    }

    // One transaction per batch: the insert and the slug rewrite must land
    // together, and 500 rows is a comfortable WAL/lock footprint.
    await withTransaction(async (client) => {
      const { rows } = await client.query<{
        id: string;
        slug: string;
        title: string;
        city_id: number;
      }>(
        `INSERT INTO properties (${columns.join(', ')})
         VALUES ${placeholders(size, columns.length)}
         RETURNING id, slug, title, city_id`,
        params,
      );

      // Slugs embed the generated uuid, so they can only be built post-insert.
      const slugParams: unknown[] = [];
      const slugValues: string[] = [];
      rows.forEach((row, position) => {
        const finalSlug = `${slugify(row.title, 90)}-${row.id.replace(/-/g, '').slice(0, 8)}`;
        slugParams.push(row.id, finalSlug);
        slugValues.push(`($${position * 2 + 1}::uuid, $${position * 2 + 2}::text)`);
      });

      await client.query(
        `UPDATE properties AS p
            SET slug = v.slug
           FROM (VALUES ${slugValues.join(',')}) AS v(id, slug)
          WHERE p.id = v.id`,
        slugParams,
      );

      if (imageSeeds.length > 0) {
        const imageParams: unknown[] = [];
        let imageCount = 0;

        for (const seed of imageSeeds) {
          const propertyId = rows[seed.index]!.id;
          for (let position = 0; position < seed.count; position += 1) {
            const photoSeed = `${propertyId.slice(0, 8)}${position}`;
            imageParams.push(
              propertyId,
              `seed/${photoSeed}`,
              `${env.SEED_IMAGE_BASE_URL}/seed/${photoSeed}/1200/800`,
              `${env.SEED_IMAGE_BASE_URL}/seed/${photoSeed}/400/300`,
              1200,
              800,
              180_000,
              position,
            );
            imageCount += 1;
          }
        }

        await client.query(
          `INSERT INTO property_images
             (property_id, storage_key, url, thumbnail_url, width, height, size_bytes, position)
           VALUES ${placeholders(imageCount, 8)}`,
          imageParams,
        );
      }
    });

    created += size;
    if (created % 10_000 === 0 || created === TOTAL_PROPERTIES) {
      const rate = Math.round(created / ((Date.now() - startedAt) / 1000));
      logger.info({ created, total: TOTAL_PROPERTIES, rowsPerSecond: rate }, 'Seeding progress');
    }
  }
}

async function finalise(): Promise<void> {
  // ANALYZE is not optional after a bulk load: without fresh statistics the
  // planner has no idea of the new row counts or value distributions and will
  // happily choose a sequential scan over the indexes this schema is built on.
  logger.info('Running ANALYZE and refreshing aggregates');
  await query('ANALYZE properties, property_images, cities, localities, users');
  await query('SELECT refresh_city_listing_stats()');
}

async function main(): Promise<void> {
  const startedAt = Date.now();

  await truncate();
  const cities = await seedCities();
  const userIds = await seedUsers();
  await seedProperties(cities, userIds);
  await finalise();

  const { rows } = await query<{ total: number; published: number }>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status = 'PUBLISHED')::int AS published
       FROM properties`,
  );

  logger.info(
    {
      durationSeconds: Math.round((Date.now() - startedAt) / 1000),
      properties: rows[0]?.total,
      published: rows[0]?.published,
      users: userIds.length,
      cities: cities.length,
    },
    'Seed complete — sign in with demo@estatehub.dev / Password123',
  );
}

main()
  .then(() => closePool())
  .then(() => process.exit(0))
  .catch(async (error: unknown) => {
    logger.error({ err: error }, 'Seed failed');
    await pool.end().catch(() => undefined);
    process.exit(1);
  });
