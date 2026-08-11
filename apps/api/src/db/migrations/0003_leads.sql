-- ============================================================================
-- 0003 — Lead / inquiry module.
-- ============================================================================

CREATE TYPE lead_status AS ENUM ('NEW', 'CONTACTED', 'CLOSED', 'SPAM');

CREATE TABLE leads (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES properties (id) ON DELETE CASCADE,

  -- Denormalised owner_id. The owner's inbox ("all leads across my listings")
  -- is the single hottest lead query; carrying it here turns that from a join
  -- against properties into one index range scan.
  owner_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  sender_id   uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,

  -- Contact details are snapshotted at submission time: the owner must still
  -- see the number they were given even if the sender later edits their profile.
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
  email       citext NOT NULL,
  phone       text NOT NULL CHECK (phone ~ '^\+?[0-9]{7,15}$'),
  message     text NOT NULL CHECK (length(btrim(message)) BETWEEN 10 AND 2000),

  status      lead_status NOT NULL DEFAULT 'NEW',

  -- Hashed, never raw: enough to correlate abuse, not enough to be PII on a
  -- stolen dump. See leads.service for the HMAC.
  ip_hash     text,
  user_agent  text,

  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT leads_sender_is_not_owner CHECK (sender_id <> owner_id)
);

-- ── Duplicate prevention ────────────────────────────────────────────────────
-- The definitive guard, enforced by the database rather than by a read-then-
-- write check that two concurrent requests would both pass. The service layer
-- catches the resulting 23505 and turns it into a clean 409.
CREATE UNIQUE INDEX leads_unique_sender_per_property ON leads (property_id, sender_id);

-- Owner inbox, newest first.
CREATE INDEX leads_owner_inbox_idx ON leads (owner_id, created_at DESC);
-- "Who enquired about this listing?"
CREATE INDEX leads_property_idx ON leads (property_id, created_at DESC);
-- Sliding-window quota check: "how many leads has this user sent since X?"
CREATE INDEX leads_sender_recent_idx ON leads (sender_id, created_at DESC);

CREATE TRIGGER leads_set_updated_at
BEFORE UPDATE ON leads
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Keep properties.leads_count accurate without a COUNT(*) on every page view.
CREATE OR REPLACE FUNCTION sync_property_leads_count()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE properties SET leads_count = leads_count + 1 WHERE id = NEW.property_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE properties SET leads_count = GREATEST(leads_count - 1, 0) WHERE id = OLD.property_id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER leads_sync_property_count
AFTER INSERT OR DELETE ON leads
FOR EACH ROW EXECUTE FUNCTION sync_property_leads_count();
