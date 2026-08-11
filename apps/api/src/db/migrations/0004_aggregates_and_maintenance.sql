-- ============================================================================
-- 0004 — Pre-computed aggregates and housekeeping routines.
-- ============================================================================

-- The homepage renders "Bengaluru — 4,312 properties" tiles. Counting live
-- would mean a full aggregate over the whole table on every cold ISR render.
-- A materialised view turns that into a ~30-row sequential scan; refreshing it
-- every few minutes is far cheaper than being exact.
CREATE MATERIALIZED VIEW city_listing_stats AS
SELECT
  c.id            AS city_id,
  c.name          AS city_name,
  c.slug          AS city_slug,
  c.state         AS state,
  count(p.id)                                              AS total_listings,
  count(p.id) FILTER (WHERE p.listing_type = 'SALE')       AS sale_listings,
  count(p.id) FILTER (WHERE p.listing_type = 'RENT')       AS rent_listings,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY p.price)     AS median_price,
  min(p.price)                                             AS min_price,
  max(p.price)                                             AS max_price
FROM cities c
LEFT JOIN properties p ON p.city_id = c.id AND p.status = 'PUBLISHED'
GROUP BY c.id, c.name, c.slug, c.state;

-- Required for REFRESH ... CONCURRENTLY, which avoids taking an exclusive lock
-- (and therefore avoids stalling the homepage while the refresh runs).
CREATE UNIQUE INDEX city_listing_stats_city_id_key ON city_listing_stats (city_id);
CREATE INDEX city_listing_stats_total_idx ON city_listing_stats (total_listings DESC);

CREATE OR REPLACE FUNCTION refresh_city_listing_stats()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY city_listing_stats;
EXCEPTION
  -- CONCURRENTLY fails on a view that has never been populated; fall back once.
  WHEN object_not_in_prerequisite_state THEN
    REFRESH MATERIALIZED VIEW city_listing_stats;
END;
$$;

-- Expired and revoked sessions are dead weight on refresh_tokens_token_hash_key.
-- Invoked from the API's maintenance scheduler (see src/jobs).
CREATE OR REPLACE FUNCTION purge_expired_refresh_tokens(retention_days integer DEFAULT 7)
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  deleted integer;
BEGIN
  DELETE FROM refresh_tokens
  WHERE expires_at < now() - make_interval(days => retention_days)
     OR (revoked_at IS NOT NULL AND revoked_at < now() - make_interval(days => retention_days));
  GET DIAGNOSTICS deleted = ROW_COUNT;
  RETURN deleted;
END;
$$;
