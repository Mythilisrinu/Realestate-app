import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';

/**
 * HTTP-level tests that exercise the middleware pipeline without a database.
 *
 * Every case below is rejected by validation, authentication or routing — all
 * of which run *before* any repository call — so these assertions verify the
 * request pipeline itself rather than the persistence layer. Repository
 * behaviour is covered separately by the seeded integration suite (see README).
 */
const app = createApp();

describe('middleware pipeline', () => {
  it('serves the OpenAPI document at /api-docs.json', async () => {
    const response = await request(app).get('/api-docs.json').expect(200);

    expect(response.body.openapi).toBe('3.0.3');
    expect(response.body.paths['/properties']).toBeDefined();
    expect(response.body.paths['/leads']).toBeDefined();
  });

  it('serves the Swagger UI at /api-docs', async () => {
    const response = await request(app).get('/api-docs/').expect(200);
    expect(response.text).toContain('swagger-ui');
  });

  it('attaches a correlation id to every response', async () => {
    const response = await request(app).get('/health/live').expect(200);
    expect(response.headers['x-request-id']).toMatch(/[0-9a-f-]{8,}/);
  });

  it('echoes an inbound correlation id so traces survive the SSR hop', async () => {
    const response = await request(app)
      .get('/health/live')
      .set('X-Request-Id', 'trace-abc-123')
      .expect(200);

    expect(response.headers['x-request-id']).toBe('trace-abc-123');
  });

  it('does not advertise the framework', async () => {
    const response = await request(app).get('/health/live');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('sets security headers', async () => {
    const response = await request(app).get('/health/live');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('returns a structured 404 for an unknown route', async () => {
    const response = await request(app).get('/api/v1/does-not-exist').expect(404);

    expect(response.body).toMatchObject({
      success: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(response.body.error.requestId).toBeDefined();
  });

  it('rejects malformed JSON with 400 rather than a stack trace', async () => {
    const response = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": ')
      .expect(400);

    expect(response.body.error.code).toBe('BAD_REQUEST');
  });
});

describe('validation', () => {
  it('returns 422 with per-field detail', async () => {
    const response = await request(app)
      .post('/api/v1/auth/register')
      .send({ fullName: 'A', email: 'not-an-email', password: 'short' })
      .expect(422);

    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    const fields = response.body.error.details.map((detail: { field: string }) => detail.field);
    expect(fields).toContain('email');
    expect(fields).toContain('password');
    expect(fields).toContain('fullName');
  });

  it('rejects an out-of-range pagination limit before touching the database', async () => {
    const response = await request(app).get('/api/v1/properties?limit=9999').expect(422);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a tampered cursor', async () => {
    const response = await request(app).get('/api/v1/properties?cursor=not-a-cursor').expect(400);
    expect(response.body.error.code).toBe('BAD_REQUEST');
  });
});

describe('authentication', () => {
  it('rejects a protected route with no token', async () => {
    const response = await request(app).get('/api/v1/properties/mine').expect(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects a malformed Authorization header', async () => {
    const response = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', 'Basic dXNlcjpwYXNz')
      .expect(401);

    expect(response.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects a forged bearer token', async () => {
    const response = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.bogus-signature')
      .expect(401);

    expect(response.body.error.code).toBe('UNAUTHORIZED');
  });

  it('requires the refresh cookie on /auth/refresh', async () => {
    const response = await request(app).post('/api/v1/auth/refresh').expect(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
  });

  it('treats logout as idempotent', async () => {
    await request(app).post('/api/v1/auth/logout').expect(204);
  });

  it('requires authentication to submit a lead', async () => {
    await request(app)
      .post('/api/v1/leads')
      .send({ propertyId: '11111111-1111-4111-8111-111111111111', name: 'A', message: 'hello' })
      .expect(401);
  });
});

describe('CORS', () => {
  it('allows the configured frontend origin with credentials', async () => {
    const response = await request(app)
      .get('/health/live')
      .set('Origin', 'http://localhost:3000')
      .expect(200);

    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('does not echo an unlisted origin', async () => {
    const response = await request(app).get('/health/live').set('Origin', 'https://evil.example');
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
});
