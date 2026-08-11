-- ============================================================================
-- 0001 — Extensions, shared helpers, identity and session storage.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;   -- fuzzy / prefix search on city + title
CREATE EXTENSION IF NOT EXISTS citext;    -- case-insensitive email without lower() everywhere
CREATE EXTENSION IF NOT EXISTS btree_gin; -- lets a GIN index mix tsvector with scalar columns

-- Single source of truth for `updated_at`. Doing this in the database rather
-- than the application guarantees the column is correct even for migrations,
-- admin scripts and manual psql edits.
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ─── Users ──────────────────────────────────────────────────────────────────

CREATE TYPE user_role AS ENUM ('USER', 'AGENT', 'ADMIN');

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name     text        NOT NULL CHECK (length(btrim(full_name)) BETWEEN 2 AND 120),
  email         citext      NOT NULL,
  phone         text        CHECK (phone IS NULL OR phone ~ '^\+?[0-9]{7,15}$'),
  password_hash text        NOT NULL,
  role          user_role   NOT NULL DEFAULT 'USER',
  is_active     boolean     NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- citext makes this a case-insensitive uniqueness guarantee, enforced by the
-- database rather than by a read-then-write race in the service layer.
CREATE UNIQUE INDEX users_email_key ON users (email);

CREATE TRIGGER users_set_updated_at
BEFORE UPDATE ON users
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ─── Refresh tokens ─────────────────────────────────────────────────────────
-- Rotating refresh tokens with family-based reuse detection.
--
-- Every login starts a "family". Each refresh mints a new token in the same
-- family and marks the old one as replaced. If a *already-rotated* token is
-- presented again, that means the token leaked — the whole family is revoked,
-- forcing the real user and the attacker both back to the login screen.
--
-- Only a SHA-256 digest is stored: a database dump does not hand out sessions.

CREATE TABLE refresh_tokens (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  family_id    uuid        NOT NULL,
  token_hash   text        NOT NULL,
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  replaced_by  uuid        REFERENCES refresh_tokens (id) ON DELETE SET NULL,
  user_agent   text,
  ip_address   inet,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX refresh_tokens_token_hash_key ON refresh_tokens (token_hash);
-- Partial index: only live sessions are ever looked up by user.
CREATE INDEX refresh_tokens_active_idx
  ON refresh_tokens (user_id, expires_at DESC)
  WHERE revoked_at IS NULL;
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);
-- Supports the periodic purge of expired rows.
CREATE INDEX refresh_tokens_expires_at_idx ON refresh_tokens (expires_at);
