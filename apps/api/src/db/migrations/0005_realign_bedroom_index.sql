-- ============================================================================
-- 0005 — Realign the bedroom index with the queries that actually run.
--
-- Found by scripts/verify-query-plans.mjs, which asserts which index each
-- query shape uses: the similar-properties candidate generator was NOT using
-- `properties_city_bedrooms_price_idx`, the index written for it.
--
-- The old index was (city_id, property_type, bedrooms, price). A btree can only
-- use columns up to the first non-equality, so `property_type` in second
-- position is a wall for every query that does not constrain it — and the
-- similar-properties query constrains `listing_type`, not `property_type`
-- (a 3 BHK for sale is not "similar" to the same flat for rent). With the
-- second column unusable, `bedrooms` and `price` were unreachable, so the
-- planner fell back to a different index and filtered the rest by hand.
--
-- Swapping position two to `listing_type` matches both real consumers:
--   * similar properties : city = , listing_type = , bedrooms range, price range
--   * bedroom-led search : "3+ BHK to rent in Pune under X"
--
-- `properties_city_type_price_idx` still covers property-type-led filtering,
-- so nothing loses its access path.
-- ============================================================================

DROP INDEX IF EXISTS properties_city_bedrooms_price_idx;

CREATE INDEX properties_city_listing_bedrooms_price_idx
  ON properties (city_id, listing_type, bedrooms, price)
  WHERE status = 'PUBLISHED';

-- New index, no statistics yet: without this the planner keeps costing it from
-- stale estimates and may not choose it at all.
ANALYZE properties;
