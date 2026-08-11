# Running EstateHub locally

Complete setup and run instructions. For architecture and design decisions, see
[README.md](./README.md).

---

## Prerequisites

| Requirement | Version                      | Check with       |
| ----------- | ---------------------------- | ---------------- |
| Node.js     | ≥ 20.11 (22 LTS recommended) | `node -v`        |
| npm         | ≥ 10                         | `npm -v`         |
| PostgreSQL  | ≥ 14 (16/17 recommended)     | `psql --version` |

Node ships with npm. PostgreSQL is the only piece you may need to install —
**Step 1** covers three ways to get it.

Everything else (Express, Next.js, sharp, the Postgres client) installs into the
repo with `npm install`.

---

## Step 1 — PostgreSQL

Pick **one** option. Option A is the shortest path on macOS with Homebrew.

### Option A — Homebrew (native, recommended on macOS)

```bash
brew install postgresql@17
brew services start postgresql@17

# postgresql@17 is keg-only, so its binaries are not on PATH by default.
export PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH"

# Persist it for future shells:
echo 'export PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH"' >> ~/.zshrc
```

Create the role and database the app connects as:

```bash
psql -d postgres -c "CREATE ROLE estatehub LOGIN PASSWORD 'estatehub' SUPERUSER;"
createdb -O estatehub estatehub
```

Verify:

```bash
psql "postgres://estatehub:estatehub@localhost:5432/estatehub" -c "SELECT version();"
```

> `SUPERUSER` is granted so the migrations can `CREATE EXTENSION pg_trgm`,
> `citext` and `btree_gin`. On PostgreSQL 13+ these are _trusted_ extensions, so
> plain database ownership is also sufficient if you prefer least privilege.

### Option B — Docker

If you have Docker Desktop, the repo ships a `docker-compose.yml` that creates
the role, database and tuned settings for you:

```bash
docker compose up -d postgres

# confirm it is accepting connections
docker compose ps
```

No `createdb`/`psql` steps are needed — the container does it. Skip to Step 2.

### Option C — Existing PostgreSQL elsewhere

Any reachable PostgreSQL 14+ works (a local install, a colleague's server, a
managed instance). Create an empty database, then set `DATABASE_URL` in
`apps/api/.env` (Step 2) to point at it. Nothing else changes.

---

## Step 2 — Configuration

```bash
cd /Users/linarc/Downloads/Mythili

cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
```

The defaults in `.env.example` already match both Option A and Option B
(`postgres://estatehub:estatehub@localhost:5432/estatehub`), so **no edits are
needed** for local development.

If you used Option C, or changed a port, edit `apps/api/.env`:

```ini
DATABASE_URL=postgres://<user>:<password>@<host>:<port>/<database>
```

> The API validates its entire environment at boot and refuses to start on
> anything missing or malformed — see [Troubleshooting](#troubleshooting). The
> two JWT secrets in `.env.example` are development placeholders; generate real
> ones before deploying anywhere:
>
> ```bash
> node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
> ```

---

## Step 3 — Install dependencies

From the repo root (this is an npm workspace — one install covers both apps):

```bash
npm install
```

Takes about 30 seconds. Installs ~620 packages with **0 vulnerabilities**.

---

## Step 4 — Create the schema and load data

```bash
npm run db:migrate    # applies the 5 SQL migrations (tables, indexes, triggers)
npm run db:seed       # ~19 seconds → 60,000 properties across 30 cities
```

`db:seed` is what makes the app worth looking at — it generates a realistic,
deterministic catalogue (metros hold most of the inventory, prices vary by city
tier, ~15% of listings are drafts/archived) and runs `ANALYZE` so the query
planner has accurate statistics.

Check what was applied at any time:

```bash
npm run db:migrate:status --workspace @estatehub/api
```

<details>
<summary>Seed size and demo accounts</summary>

Override the volume with environment variables:

```bash
SEED_PROPERTIES=5000 SEED_USERS=50 npm run db:seed
```

The seed always creates two known accounts:

| Email                 | Password      | Role                                     |
| --------------------- | ------------- | ---------------------------------------- |
| `demo@estatehub.dev`  | `Password123` | Owner/agent — has listings and inquiries |
| `buyer@estatehub.dev` | `Password123` | Buyer — for testing the inquiry flow     |

Every generated owner account (`owner1@estatehub.dev` … ) shares the same
password.

`db:seed` **truncates** all application tables before loading. It is safe to
re-run, and it will discard anything you created by hand.
</details>

---

## Step 5 — Run

```bash
npm run dev
```

This starts both apps in one terminal. For cleaner logs, use two terminals:

```bash
npm run dev:api    # Express on :4000, hot-reloading via tsx
npm run dev:web    # Next.js on :3000, hot-reloading
```

### Where to go

|                 | URL                                 |
| --------------- | ----------------------------------- |
| **Web app**     | http://localhost:3000               |
| **Swagger UI**  | http://localhost:4000/api-docs      |
| OpenAPI JSON    | http://localhost:4000/api-docs.json |
| API base        | http://localhost:4000/api/v1        |
| Readiness probe | http://localhost:4000/health        |
| Liveness probe  | http://localhost:4000/health/live   |
| Uploaded images | http://localhost:4000/static/…      |

### A five-minute tour

1. **http://localhost:3000** — home page, live city counts from a materialised view.
2. Search _"3 BHK Whitefield"_, or click a city tile.
3. On `/properties`: filter by budget, bedrooms, type, amenities. Every filter
   is in the URL, so the view is shareable and back-button-safe. Scroll down and
   hit **Load more** — that is keyset pagination.
4. Open any listing. Scroll to **Similar properties** at the bottom.
5. Sign in as `buyer@estatehub.dev` and send an inquiry. Send it **again** —
   you get a clean "already sent" state, enforced by a unique database index.
6. Sign in as `demo@estatehub.dev` → **Dashboard** → post a property, upload
   photos, then check **Inquiries**.
7. **http://localhost:4000/api-docs** — try any endpoint interactively.

---

## Verifying the build

```bash
npm run test          # 50 unit + HTTP-pipeline tests — no database required
npm run typecheck     # strict TypeScript across both apps
npm run lint          # ESLint across the frontend
npm run build         # production build of both apps
```

Two deeper harnesses run against a live, seeded database:

```bash
# Asserts every query shape is index-backed; fails on a sequential scan.
# Also prints the keyset-vs-OFFSET pagination comparison.
npm run verify:plans --workspace @estatehub/api

# 85 black-box checks over real HTTP. Requires `npm run dev` in another shell.
npm run verify:api --workspace @estatehub/api
```

`verify:api` covers refresh-token rotation and reuse detection, concurrent
duplicate inquiries, ownership rules, sort/filter/pagination correctness, rate
limiting and soft delete.

---

## Command reference

Run from the repo root unless noted.

### Everyday

| Command             | Does                         |
| ------------------- | ---------------------------- |
| `npm run dev`       | Start API + web together     |
| `npm run dev:api`   | API only (:4000)             |
| `npm run dev:web`   | Web only (:3000)             |
| `npm run build`     | Production build, both apps  |
| `npm run test`      | Unit + HTTP-pipeline tests   |
| `npm run typecheck` | Strict TypeScript, both apps |
| `npm run lint`      | ESLint                       |

### Database

| Command                                                | Does                                       |
| ------------------------------------------------------ | ------------------------------------------ |
| `npm run db:up`                                        | Start the Postgres container (Docker only) |
| `npm run db:migrate`                                   | Apply pending migrations                   |
| `npm run db:seed`                                      | Truncate and reload 60,000 properties      |
| `npm run db:migrate:status --workspace @estatehub/api` | List applied vs pending                    |

### API workspace

| Command                                             | Does                                 |
| --------------------------------------------------- | ------------------------------------ |
| `npm run verify:plans --workspace @estatehub/api`   | EXPLAIN ANALYZE every query shape    |
| `npm run verify:api --workspace @estatehub/api`     | 85 e2e checks over HTTP              |
| `npm run openapi:export --workspace @estatehub/api` | Write `openapi.json` to disk         |
| `npm run start --workspace @estatehub/api`          | Run the compiled API (after `build`) |

---

## Troubleshooting

### `Invalid environment configuration: DATABASE_URL: Required`

`apps/api/.env` is missing. Run Step 2:

```bash
cp apps/api/.env.example apps/api/.env
```

This is intentional fail-fast behaviour — the API validates its whole
environment at boot rather than crashing on the first request that needs a
missing value.

### `ECONNREFUSED 127.0.0.1:5432`

PostgreSQL is not running.

```bash
brew services list                    # Option A — should show postgresql@17 "started"
brew services restart postgresql@17

docker compose ps                     # Option B
docker compose up -d postgres
```

### `password authentication failed for user "estatehub"`

The role does not exist yet (Option A only — Docker creates it for you):

```bash
psql -d postgres -c "CREATE ROLE estatehub LOGIN PASSWORD 'estatehub' SUPERUSER;"
createdb -O estatehub estatehub
```

### `database "estatehub" does not exist`

```bash
createdb -O estatehub estatehub
```

### `command not found: psql` or `createdb`

`postgresql@17` is keg-only, so Homebrew does not link it onto `PATH`:

```bash
export PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH"
```

### `Migration "0002_…sql" was modified after it was applied`

A deliberate safeguard: applied migrations are immutable, because editing one
silently desynchronises environments. Either revert your edit to that file, or
add a **new** migration expressing the change. To start over locally:

```bash
psql -d postgres -c "DROP DATABASE estatehub;"
createdb -O estatehub estatehub
npm run db:migrate && npm run db:seed
```

### `EADDRINUSE: port 3000` / `port 4000`

Something is already bound to the port:

```bash
lsof -ti:4000 | xargs kill    # API
lsof -ti:3000 | xargs kill    # web
```

### Every page is empty; search returns nothing

The database has a schema but no data. Run the seed:

```bash
npm run db:seed
```

### Listing photos do not load

Seeded listings reference `picsum.photos` for demo photography, which needs an
internet connection. Photos **you** upload are stored locally under
`apps/api/storage/` and served from `/static` — those work offline.

### `429 Too Many Requests` while clicking around

The rate limiter working as designed (300 req/min per client, 5 inquiries/min,
10 auth attempts per 15 min). Wait a minute, or raise the ceiling for a
throwaway session:

```bash
RATE_LIMIT_MAX=100000 npm run dev:api
```

### Wiping everything and starting clean

```bash
psql -d postgres -c "DROP DATABASE IF EXISTS estatehub;"
createdb -O estatehub estatehub
npm run db:migrate && npm run db:seed
```

Docker equivalent — `docker compose down -v` also deletes the volume.

---

## Stopping

```bash
# Ctrl-C in the terminal running `npm run dev`

brew services stop postgresql@17    # Option A
docker compose down                 # Option B  (add -v to delete data too)
```

---

## Deploying

Not required for the assignment, but the shape is standard:

**API** — `npm run build --workspace @estatehub/api`, then
`npm run start --workspace @estatehub/api`. Set `NODE_ENV=production`,
`COOKIE_SECURE=true`, real `JWT_*` secrets, and `CORS_ORIGINS` to the frontend's
public origin. Run `npm run db:migrate` as a release step — it takes a Postgres
advisory lock, so several instances booting at once cannot race each other.

**Web** — `npm run build --workspace @estatehub/web`, then `start`. Set
`NEXT_PUBLIC_API_URL` to the public API origin, `API_INTERNAL_URL` to the
internal one if server-side rendering can reach it directly, and
`NEXT_PUBLIC_SITE_URL` to the canonical site origin (it drives metadata,
sitemap and JSON-LD).

Two things to change before real traffic, both called out in the README's
_Known limitations_: swap the in-process cache and rate-limit store for Redis if
you run more than one API instance, and move image processing behind a queue.
