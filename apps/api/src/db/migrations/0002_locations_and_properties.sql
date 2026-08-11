-- ============================================================================
-- 0002 — Normalised locations + the properties table and its index strategy.
-- ============================================================================

-- ─── Locations ──────────────────────────────────────────────────────────────
-- City/locality are normalised rather than free-text columns on `properties`:
--   * "Bengaluru" / "bengaluru" / "Bangalore " stop fragmenting the facets,
--   * filtering becomes an integer equality on a narrow, cacheable index,
--   * city landing pages and counts get a natural home.

CREATE TABLE cities (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       text NOT NULL,
  slug       text NOT NULL,
  state      text NOT NULL,
  country    text NOT NULL DEFAULT 'India',
  latitude   numeric(9, 6),
  longitude  numeric(9, 6),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX cities_slug_key ON cities (slug);
-- Trigram index powers "bang" -> "Bangalore" autocomplete without a LIKE scan.
CREATE INDEX cities_name_trgm_idx ON cities USING gin (name gin_trgm_ops);

CREATE TABLE localities (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  city_id    integer NOT NULL REFERENCES cities (id) ON DELETE CASCADE,
  name       text NOT NULL,
  slug       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX localities_city_slug_key ON localities (city_id, slug);
CREATE INDEX localities_name_trgm_idx ON localities USING gin (name gin_trgm_ops);

-- ─── Properties ─────────────────────────────────────────────────────────────

CREATE TYPE listing_type   AS ENUM ('SALE', 'RENT');
CREATE TYPE property_type  AS ENUM ('APARTMENT', 'INDEPENDENT_HOUSE', 'VILLA', 'PLOT', 'OFFICE', 'SHOP', 'PG');
CREATE TYPE furnishing     AS ENUM ('UNFURNISHED', 'SEMI_FURNISHED', 'FULLY_FURNISHED');
CREATE TYPE property_status AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED', 'SOLD', 'RENTED');

CREATE TABLE properties (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id          uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,

  -- Slug carries the id suffix, so a title edit can regenerate it without ever
  -- colliding, and the detail route stays a single indexed equality lookup.
  slug              text NOT NULL,
  title             text NOT NULL CHECK (length(btrim(title)) BETWEEN 10 AND 160),
  description       text NOT NULL CHECK (length(btrim(description)) BETWEEN 30 AND 8000),

  listing_type      listing_type    NOT NULL,
  property_type     property_type   NOT NULL,
  status            property_status NOT NULL DEFAULT 'DRAFT',
  furnishing        furnishing      NOT NULL DEFAULT 'UNFURNISHED',

  price             numeric(14, 2) NOT NULL CHECK (price > 0),
  deposit           numeric(14, 2) CHECK (deposit IS NULL OR deposit >= 0),
  maintenance_monthly numeric(10, 2) CHECK (maintenance_monthly IS NULL OR maintenance_monthly >= 0),
  is_negotiable     boolean NOT NULL DEFAULT false,

  -- Plots have no bedrooms; 0 is a legitimate value, NULL is not.
  bedrooms          smallint NOT NULL DEFAULT 0 CHECK (bedrooms BETWEEN 0 AND 20),
  bathrooms         smallint NOT NULL DEFAULT 0 CHECK (bathrooms BETWEEN 0 AND 20),
  balconies         smallint NOT NULL DEFAULT 0 CHECK (balconies BETWEEN 0 AND 20),
  area_sqft         integer  NOT NULL CHECK (area_sqft BETWEEN 50 AND 1000000),
  carpet_area_sqft  integer  CHECK (carpet_area_sqft IS NULL OR carpet_area_sqft > 0),
  floor_number      smallint CHECK (floor_number IS NULL OR floor_number BETWEEN -5 AND 200),
  total_floors      smallint CHECK (total_floors IS NULL OR total_floors BETWEEN 0 AND 200),
  age_years         smallint CHECK (age_years IS NULL OR age_years BETWEEN 0 AND 150),
  available_from    date,

  amenities         text[] NOT NULL DEFAULT '{}',

  city_id           integer NOT NULL REFERENCES cities (id) ON DELETE RESTRICT,
  locality_id       integer REFERENCES localities (id) ON DELETE SET NULL,
  address_line      text,
  pincode           text CHECK (pincode IS NULL OR pincode ~ '^[0-9]{4,10}$'),
  latitude          numeric(9, 6) CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  longitude         numeric(9, 6) CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),

  is_verified       boolean NOT NULL DEFAULT false,
  views_count       integer NOT NULL DEFAULT 0,
  leads_count       integer NOT NULL DEFAULT 0,

  published_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),

  -- Denormalised, database-maintained full-text vector. Generated + STORED so
  -- it can never drift from title/description and needs no application code.
  -- Title is weighted 'A' and description 'B' so a title match outranks a
  -- passing mention in the body. The 'english' configuration is a literal (not
  -- default_text_search_config), which is what makes the expression IMMUTABLE
  -- and therefore legal in a generated column — and it gives us stemming, so
  -- "apartments" matches "apartment".
  search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(description, '')), 'B')
  ) STORED,

  CONSTRAINT properties_published_has_timestamp
    CHECK (status <> 'PUBLISHED' OR published_at IS NOT NULL),
  CONSTRAINT properties_carpet_area_within_built_up
    CHECK (carpet_area_sqft IS NULL OR carpet_area_sqft <= area_sqft),
  CONSTRAINT properties_floor_within_building
    CHECK (floor_number IS NULL OR total_floors IS NULL OR floor_number <= total_floors)
);

CREATE UNIQUE INDEX properties_slug_key ON properties (slug);

CREATE TRIGGER properties_set_updated_at
BEFORE UPDATE ON properties
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── Index strategy ──────────────────────────────────────────────────────────
--
-- Every public read filters on `status = 'PUBLISHED'`, so nearly all indexes
-- below are PARTIAL on that predicate. At 50k+ rows with drafts/archived
-- mixed in, that keeps the hot indexes materially smaller and lets the planner
-- drop the status check entirely.
--
-- Keyset (seek) pagination is the default read path, so each supported sort
-- order gets an index whose trailing column is `id` — the tiebreaker that makes
-- the cursor a total ordering and the scan a single index range.

-- Default feed: newest first.
CREATE INDEX properties_feed_recent_idx
  ON properties (published_at DESC, id DESC)
  WHERE status = 'PUBLISHED';

-- Price sorts, both directions.
CREATE INDEX properties_feed_price_asc_idx
  ON properties (price ASC, id ASC)
  WHERE status = 'PUBLISHED';
CREATE INDEX properties_feed_price_desc_idx
  ON properties (price DESC, id DESC)
  WHERE status = 'PUBLISHED';

-- The dominant real-world query shape: "flats in <city> under <budget>".
-- Leading equality columns first, range column (price) last — the only column
-- order a btree can use for a range scan after equality matches.
CREATE INDEX properties_city_type_price_idx
  ON properties (city_id, listing_type, property_type, price)
  WHERE status = 'PUBLISHED';

-- Bedroom-led filtering ("3 BHK in Pune"), and the candidate generator for the
-- similar-properties query, which seeks on (city, type, bedrooms) then ranges
-- on price.
CREATE INDEX properties_city_bedrooms_price_idx
  ON properties (city_id, property_type, bedrooms, price)
  WHERE status = 'PUBLISHED';

-- Locality drill-down.
CREATE INDEX properties_locality_idx
  ON properties (locality_id, price)
  WHERE status = 'PUBLISHED' AND locality_id IS NOT NULL;

-- Full-text search. btree_gin lets city_id ride along inside the same GIN
-- index, so "2BHK near park" scoped to one city is a single index scan.
CREATE INDEX properties_search_vector_idx
  ON properties USING gin (search_vector, city_id);

-- Fuzzy title match for the autocomplete endpoint.
CREATE INDEX properties_title_trgm_idx
  ON properties USING gin (title gin_trgm_ops);

-- Amenity containment (`amenities @> ARRAY['LIFT','PARKING']`).
CREATE INDEX properties_amenities_idx
  ON properties USING gin (amenities);

-- Owner dashboard: all of a user's listings regardless of status.
CREATE INDEX properties_owner_idx ON properties (owner_id, created_at DESC);

-- ─── Property images ────────────────────────────────────────────────────────
-- Images live in a child table rather than a JSON column: ordering, per-image
-- metadata and the "exactly one cover" rule are then enforceable constraints.

CREATE TABLE property_images (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id   uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,
  storage_key   text NOT NULL,
  url           text NOT NULL,
  thumbnail_url text NOT NULL,
  alt_text      text,
  width         integer NOT NULL CHECK (width > 0),
  height        integer NOT NULL CHECK (height > 0),
  size_bytes    integer NOT NULL CHECK (size_bytes > 0),
  position      smallint NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Deterministic gallery order, and a cheap "give me the cover image" lookup.
CREATE UNIQUE INDEX property_images_order_key ON property_images (property_id, position);
