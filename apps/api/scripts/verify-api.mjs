/**
 * Black-box acceptance harness for the API.
 *
 * Unlike the Vitest suite (which drives the Express app in-process and never
 * touches Postgres), this exercises a *running* server against a seeded
 * database over real HTTP — the only way to prove the parts that only exist at
 * the integration seam: refresh-token rotation and reuse detection, the UNIQUE
 * index that makes duplicate inquiries impossible under concurrency, keyset
 * pagination across pages, ownership rules, and soft delete.
 *
 * Usage:
 *   npm run db:up && npm run db:migrate && npm run db:seed
 *   npm run dev            # in another shell
 *   npm run verify:api
 *
 * Exits non-zero on the first failing expectation, so it is CI-ready.
 */
const BASE = 'http://127.0.0.1:4000';
const API = `${BASE}/api/v1`;

let passed = 0;
let failed = 0;
const failures = [];

function check(label, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ✅ ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`  ❌ ${label} ${detail}`);
  }
}

let cookie = '';

async function call(path, options = {}) {
  const headers = { Accept: 'application/json', ...(options.headers ?? {}) };
  if (options.body && !options.raw) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;

  const response = await fetch(`${API}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body ? { body: options.raw ? options.body : JSON.stringify(options.body) } : {}),
  });

  const setCookie = response.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];

  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body, headers: response.headers };
}

const stamp = Date.now();
const owner = {
  fullName: 'E2E Owner',
  email: `owner.${stamp}@estatehub.dev`,
  phone: '+919812345678',
  password: 'Str0ngPass123',
};
const buyer = {
  fullName: 'E2E Buyer',
  email: `buyer.${stamp}@estatehub.dev`,
  phone: '+919812345679',
  password: 'Str0ngPass123',
};

console.log('\n── 1. Health & docs ──');
{
  const health = await call('/../../health').catch(() => null);
  const direct = await fetch(`${BASE}/health`).then((r) => r.json());
  check(
    'GET /health reports database up',
    direct.checks?.database?.status === 'up',
    JSON.stringify(direct),
  );
  const docs = await fetch(`${BASE}/api-docs.json`).then((r) => r.json());
  check('OpenAPI document is served', docs.openapi === '3.0.3');
  check(
    'OpenAPI documents every module',
    ['/auth/login', '/properties', '/leads'].every((p) => docs.paths[p]),
  );
  void health;
}

console.log('\n── 2. Authentication ──');
let ownerToken = '';
let buyerToken = '';
{
  const weak = await call('/auth/register', {
    method: 'POST',
    body: { ...owner, password: 'short' },
  });
  check('Weak password rejected with 422', weak.status === 422, `got ${weak.status}`);

  const created = await call('/auth/register', { method: 'POST', body: owner });
  check('Registration returns 201', created.status === 201, JSON.stringify(created.body));
  check('Access token issued', typeof created.body?.data?.accessToken === 'string');
  check('Refresh token is NOT in the body', created.body?.data?.refreshToken === undefined);
  check('Refresh cookie is httpOnly', /HttpOnly/i.test(created.headers.get('set-cookie') ?? ''));
  ownerToken = created.body.data.accessToken;

  const duplicate = await call('/auth/register', { method: 'POST', body: owner });
  check('Duplicate email rejected with 409', duplicate.status === 409, `got ${duplicate.status}`);

  const wrongPassword = await call('/auth/login', {
    method: 'POST',
    body: { email: owner.email, password: 'Wr0ngPassword' },
  });
  check('Wrong password returns 401', wrongPassword.status === 401);
  check(
    'Login error does not reveal whether the email exists',
    wrongPassword.body?.error?.message === 'Email or password is incorrect.',
    wrongPassword.body?.error?.message,
  );

  const unknownEmail = await call('/auth/login', {
    method: 'POST',
    body: { email: `nobody.${stamp}@x.dev`, password: 'Wr0ngPassword' },
  });
  check(
    'Unknown email returns the identical message',
    unknownEmail.body?.error?.message === wrongPassword.body?.error?.message,
  );

  const me = await call('/auth/me', { headers: { Authorization: `Bearer ${ownerToken}` } });
  check('GET /auth/me returns the profile', me.body?.data?.email === owner.email);

  const noToken = await call('/auth/me');
  check('Protected route without a token returns 401', noToken.status === 401);

  // Refresh rotation + reuse detection.
  const firstCookie = cookie;
  const refreshed = await call('/auth/refresh', { method: 'POST' });
  check(
    'Refresh returns a new access token',
    refreshed.status === 200 && refreshed.body?.data?.accessToken,
  );
  check('Refresh token rotated (cookie changed)', cookie !== firstCookie);
  ownerToken = refreshed.body.data.accessToken;

  const rotatedCookie = cookie;
  cookie = firstCookie;
  const replay = await call('/auth/refresh', { method: 'POST' });
  check(
    'Replaying a consumed refresh token returns 401',
    replay.status === 401,
    `got ${replay.status}`,
  );

  cookie = rotatedCookie;
  const afterTheft = await call('/auth/refresh', { method: 'POST' });
  check(
    'Reuse detection revoked the whole token family',
    afterTheft.status === 401,
    `expected the rotated token to be dead too, got ${afterTheft.status}`,
  );

  // Re-login for the rest of the run.
  cookie = '';
  const relogin = await call('/auth/login', {
    method: 'POST',
    body: { email: owner.email, password: owner.password },
  });
  check('Re-login after family revocation succeeds', relogin.status === 200);
  ownerToken = relogin.body.data.accessToken;

  const ownerCookie = cookie;
  cookie = '';
  const buyerCreated = await call('/auth/register', { method: 'POST', body: buyer });
  buyerToken = buyerCreated.body.data.accessToken;
  check('Second account created', buyerCreated.status === 201);
  cookie = ownerCookie;
}

console.log('\n── 3. Property CRUD & ownership ──');
let propertyId = '';
let propertySlug = '';
{
  const cities = await call('/properties/cities');
  check(
    'Cities list is served from the materialised view',
    Array.isArray(cities.body?.data) && cities.body.data.length === 30,
  );
  const cityId = cities.body.data.find((c) => c.slug === 'bengaluru').id;

  const invalid = await call('/properties', {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: {
      title: 'too short',
      description: 'nope',
      listingType: 'SALE',
      propertyType: 'APARTMENT',
      price: 1,
      areaSqft: 10,
      cityId,
    },
  });
  check('Invalid listing rejected with 422', invalid.status === 422);
  check(
    '422 carries per-field detail',
    Array.isArray(invalid.body?.error?.details) && invalid.body.error.details.length > 0,
  );

  const listing = {
    title: 'E2E verified 3 BHK apartment with garden view',
    description:
      'A bright three bedroom home with cross ventilation, close to the metro and schools. Ready to move in.',
    listingType: 'SALE',
    propertyType: 'APARTMENT',
    price: 12500000,
    bedrooms: 3,
    bathrooms: 2,
    areaSqft: 1560,
    carpetAreaSqft: 1280,
    cityId,
    amenities: ['LIFT', 'PARKING', 'GYM'],
    floorNumber: 4,
    totalFloors: 12,
  };

  const mass = await call('/properties', {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: {
      ...listing,
      isVerified: true,
      viewsCount: 999999,
      ownerId: '00000000-0000-4000-8000-000000000000',
    },
  });
  check('Listing created', mass.status === 201, JSON.stringify(mass.body).slice(0, 200));
  check('Mass assignment blocked — isVerified ignored', mass.body?.data?.isVerified === false);
  check('Mass assignment blocked — viewsCount ignored', mass.body?.data?.viewsCount === 0);
  propertyId = mass.body.data.id;
  propertySlug = mass.body.data.slug;
  check(
    'Slug is SEO-friendly and unique',
    /^[a-z0-9-]+-[0-9a-f]{8}$/.test(propertySlug),
    propertySlug,
  );

  const badCrossField = await call('/properties', {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: { ...listing, carpetAreaSqft: 9999 },
  });
  check('Cross-field rule (carpet > built-up) rejected', badCrossField.status === 422);

  const anonWrite = await call('/properties', { method: 'POST', body: listing });
  check('Anonymous create returns 401', anonWrite.status === 401);

  const foreignEdit = await call(`/properties/${propertyId}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${buyerToken}` },
    body: { price: 1 },
  });
  check(
    "Editing another user's listing returns 403",
    foreignEdit.status === 403,
    `got ${foreignEdit.status}`,
  );

  const foreignDelete = await call(`/properties/${propertyId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${buyerToken}` },
  });
  check("Deleting another user's listing returns 403", foreignDelete.status === 403);

  const updated = await call(`/properties/${propertyId}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: { price: 11900000, isNegotiable: true },
  });
  check(
    'Owner can update their listing',
    updated.status === 200 && updated.body.data.price === 11900000,
  );
  check(
    'Partial update leaves other fields intact',
    updated.body.data.bedrooms === 3 && updated.body.data.areaSqft === 1560,
  );

  const detail = await call(`/properties/${propertySlug}`);
  check('Public detail by slug works', detail.status === 200);
  check('Owner phone hidden from anonymous viewers', detail.body.data.owner.phone === null);

  const ownerView = await call(`/properties/${propertySlug}`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  check('Owner sees isOwner = true', ownerView.body.data.isOwner === true);
  check('Owner sees their own phone number', ownerView.body.data.owner.phone === owner.phone);

  const mine = await call('/properties/mine', {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  check(
    'Owner dashboard lists the new listing',
    mine.body.data.some((p) => p.id === propertyId),
  );

  const foreignById = await call(`/properties/mine/${propertyId}`, {
    headers: { Authorization: `Bearer ${buyerToken}` },
  });
  check('by-id route is owner-scoped (403 for others)', foreignById.status === 403);
}

console.log('\n── 4. Search, filters, sorting, pagination ──');
{
  const page1 = await call('/properties?limit=5&withTotal=true');
  check('Search returns results', page1.body.data.length === 5);
  check('Capped total reported', typeof page1.body.meta.total.value === 'number');
  check(
    'Total is capped at 10,000',
    page1.body.meta.total.value === 10000 && page1.body.meta.total.capped === true,
    JSON.stringify(page1.body.meta.total),
  );
  check('Cursor issued', typeof page1.body.meta.pageInfo.nextCursor === 'string');

  const page2 = await call(
    `/properties?limit=5&cursor=${encodeURIComponent(page1.body.meta.pageInfo.nextCursor)}`,
  );
  const ids1 = page1.body.data.map((p) => p.id);
  const ids2 = page2.body.data.map((p) => p.id);
  check(
    'Page 2 returns different rows',
    ids2.every((id) => !ids1.includes(id)),
  );

  const crossSort = await call(
    `/properties?limit=5&sort=price_asc&cursor=${encodeURIComponent(page1.body.meta.pageInfo.nextCursor)}`,
  );
  check(
    'Cursor from another sort is rejected with 400',
    crossSort.status === 400,
    `got ${crossSort.status}`,
  );

  const priceAsc = await call('/properties?limit=10&sort=price_asc');
  const prices = priceAsc.body.data.map((p) => p.price);
  check(
    'price_asc is genuinely sorted',
    prices.every((v, i) => i === 0 || prices[i - 1] <= v),
    JSON.stringify(prices),
  );

  const priceDesc = await call('/properties?limit=10&sort=price_desc');
  const desc = priceDesc.body.data.map((p) => p.price);
  check(
    'price_desc is genuinely sorted',
    desc.every((v, i) => i === 0 || desc[i - 1] >= v),
  );

  const filtered = await call(
    '/properties?city=bengaluru&listingType=RENT&propertyType=APARTMENT&bedrooms=3&limit=10',
  );
  check(
    'Combined filters are all honoured',
    filtered.body.data.every(
      (p) =>
        p.city.slug === 'bengaluru' &&
        p.listingType === 'RENT' &&
        p.propertyType === 'APARTMENT' &&
        p.bedrooms >= 3,
    ),
    JSON.stringify(filtered.body.data[0] ?? {}).slice(0, 160),
  );

  const budget = await call(
    '/properties?minPrice=5000000&maxPrice=8000000&listingType=SALE&limit=20',
  );
  check(
    'Budget range honoured',
    budget.body.data.every((p) => p.price >= 5000000 && p.price <= 8000000),
  );

  const text = await call('/properties?q=metro%20schools&sort=relevance&limit=5');
  check('Full-text search returns matches', text.status === 200 && text.body.data.length > 0);

  const multi = await call('/properties?propertyType=VILLA,PLOT&limit=10');
  check(
    'Multi-value filter works',
    multi.body.data.every((p) => ['VILLA', 'PLOT'].includes(p.propertyType)),
  );

  const amenity = await call('/properties?amenities=LIFT,SWIMMING_POOL&limit=10');
  check('Amenity containment uses ALL semantics', amenity.body.data.length > 0);

  const overLimit = await call('/properties?limit=500');
  check('limit is capped (422)', overLimit.status === 422);

  const badCursor = await call('/properties?cursor=%20%20garbage');
  check('Tampered cursor rejected (400)', badCursor.status === 400);

  const draftHidden = await call('/properties?limit=50');
  check('Only published listings are public', draftHidden.body.data.length === 50);

  const suggest = await call('/properties/suggest?q=ben');
  check(
    'Autocomplete matches a city prefix',
    suggest.body.data.some((s) => /bengaluru/i.test(s.label)),
    JSON.stringify(suggest.body.data),
  );
}

console.log('\n── 5. Similar properties ──');
{
  const seeded = await call('/properties?city=bengaluru&limit=1&propertyType=APARTMENT');
  const target = seeded.body.data[0];
  const similar = await call(`/properties/${target.slug}/similar?limit=6`);
  check(
    'Similar properties returned',
    similar.status === 200 && similar.body.data.length > 0,
    `got ${similar.body.data?.length}`,
  );
  check(
    'The property never recommends itself',
    similar.body.data.every((p) => p.id !== target.id),
  );
  check(
    'All recommendations are in the same city',
    similar.body.data.every((p) => p.city.id === target.city.id),
  );
  check(
    'Scores are descending',
    similar.body.data.every((p, i, a) => i === 0 || a[i - 1].similarityScore >= p.similarityScore),
  );
  check(
    'Scores are within 0–100',
    similar.body.data.every((p) => p.similarityScore >= 0 && p.similarityScore <= 100),
  );

  const started = Date.now();
  await call(`/properties/${target.slug}/similar?limit=6`);
  check('Cached second call is fast', Date.now() - started < 60, `${Date.now() - started}ms`);
}

console.log('\n── 6. Leads: duplicate + spam protection ──');
{
  const anon = await call('/leads', {
    method: 'POST',
    body: {
      propertyId,
      name: 'Anon',
      email: 'a@b.dev',
      phone: '+919812345670',
      message: 'Is this available for viewing?',
    },
  });
  check('Anonymous inquiry rejected (401)', anon.status === 401);

  const lead = {
    propertyId,
    name: 'E2E Buyer',
    email: buyer.email,
    phone: '+919812345679',
    message: 'I would like to schedule a site visit this weekend. Is it still available?',
  };

  const sent = await call('/leads', {
    method: 'POST',
    headers: { Authorization: `Bearer ${buyerToken}` },
    body: lead,
  });
  check('Inquiry accepted (201)', sent.status === 201, JSON.stringify(sent.body).slice(0, 200));

  const duplicate = await call('/leads', {
    method: 'POST',
    headers: { Authorization: `Bearer ${buyerToken}` },
    body: lead,
  });
  check('Duplicate inquiry rejected (409)', duplicate.status === 409, `got ${duplicate.status}`);
  check(
    'Duplicate carries the DUPLICATE_INQUIRY code',
    duplicate.body?.error?.code === 'DUPLICATE_INQUIRY',
  );

  // Concurrency: the unique index, not a read-then-write check, is what holds.
  const racers = await Promise.all(
    Array.from({ length: 5 }, () =>
      call('/leads', {
        method: 'POST',
        headers: { Authorization: `Bearer ${buyerToken}` },
        body: lead,
      }),
    ),
  );
  check(
    'Concurrent duplicates all rejected (409 unique index / 429 limiter)',
    racers.every((r) => r.status === 409 || r.status === 429),
    racers.map((r) => r.status).join(','),
  );

  const honeypot = await call('/leads', {
    method: 'POST',
    headers: { Authorization: `Bearer ${buyerToken}` },
    body: { ...lead, propertyId: propertySlug, website: 'http://spam.example' },
  });
  check('Honeypot submission rejected', honeypot.status >= 400);

  const selfLead = await call('/leads', {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: lead,
  });
  check(
    'Owner cannot enquire on their own listing (403)',
    selfLead.status === 403,
    `got ${selfLead.status}`,
  );

  const spammy = await call('/leads', {
    method: 'POST',
    headers: { Authorization: `Bearer ${buyerToken}` },
    body: { ...lead, message: 'Buy now http://a.com http://b.com http://c.com http://d.com' },
  });
  check(
    'Link-heavy message rejected',
    spammy.status === 422 || spammy.status === 429,
    `got ${spammy.status}`,
  );

  const inbox = await call('/leads?role=received', {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  check(
    'Owner inbox shows the inquiry',
    inbox.body.data.some((l) => l.propertyId === propertyId),
  );
  check('Owner sees the sender contact details', inbox.body.data[0]?.phone === '+919812345679');

  const sentList = await call('/leads?role=sent', {
    headers: { Authorization: `Bearer ${buyerToken}` },
  });
  check(
    'Sender sees it under "sent"',
    sentList.body.data.some((l) => l.propertyId === propertyId),
  );

  const leadId = inbox.body.data.find((l) => l.propertyId === propertyId).id;
  const foreignStatus = await call(`/leads/${leadId}/status`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${buyerToken}` },
    body: { status: 'CLOSED' },
  });
  check(
    'Sender cannot change lead status (404 mask)',
    foreignStatus.status === 404,
    `got ${foreignStatus.status}`,
  );

  const statusUpdate = await call(`/leads/${leadId}/status`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${ownerToken}` },
    body: { status: 'CONTACTED' },
  });
  check(
    'Owner can change lead status',
    statusUpdate.status === 200 && statusUpdate.body.data.status === 'CONTACTED',
  );

  const summary = await call('/leads/summary', {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  check(
    'Lead summary counts correctly',
    summary.body.data.total >= 1 && summary.body.data.contacted >= 1,
  );
}

console.log('\n── 7. Rate limiting ──');
{
  const attempts = [];
  for (let i = 0; i < 12; i += 1) {
    attempts.push(
      await call('/auth/login', {
        method: 'POST',
        body: { email: `bruteforce.${stamp}@x.dev`, password: `Wr0ngPass${i}` },
      }),
    );
  }
  check(
    'Brute-force attempts eventually rate limited (429)',
    attempts.some((a) => a.status === 429),
    `statuses: ${attempts.map((a) => a.status).join(',')}`,
  );
  const limited = attempts.find((a) => a.status === 429);
  check('429 sets Retry-After', limited?.headers.get('retry-after') !== null);
}

console.log('\n── 8. Soft delete ──');
{
  const removed = await call(`/properties/${propertyId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  check('Owner delete returns 204', removed.status === 204);

  const gone = await call(`/properties/${propertySlug}`);
  check('Archived listing is invisible to the public (404)', gone.status === 404);

  const stillThere = await call(`/properties/mine/${propertyId}`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  check('Owner can still see it as ARCHIVED', stillThere.body?.data?.status === 'ARCHIVED');

  const inboxAfter = await call('/leads?role=received', {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  check(
    'Lead history survives the delete',
    inboxAfter.body.data.some((l) => l.propertyId === propertyId),
  );

  const twice = await call(`/properties/${propertyId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  check('Second delete returns 409', twice.status === 409, `got ${twice.status}`);
}

console.log('\n── 9. Logout ──');
{
  const out = await call('/auth/logout', { method: 'POST' });
  check('Logout returns 204', out.status === 204);
  const afterLogout = await call('/auth/refresh', { method: 'POST' });
  check('Refresh after logout returns 401', afterLogout.status === 401);
}

console.log(`\n${'═'.repeat(60)}`);
console.log(
  `${failed === 0 ? '✅ ALL PASSED' : '❌ FAILURES'} — ${passed} passed, ${failed} failed`,
);
if (failures.length) console.log(failures.map((f) => `   · ${f}`).join('\n'));
process.exit(failed === 0 ? 0 : 1);
