import { describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import {
  hashRefreshToken,
  issueRefreshToken,
  signAccessToken,
  verifyAccessToken,
} from './tokens.js';
import { AppError } from '../../shared/errors.js';

const user = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'a@b.dev',
  role: 'USER' as const,
};

describe('access tokens', () => {
  it('round-trips claims', () => {
    const { token, expiresIn } = signAccessToken(user);
    const claims = verifyAccessToken(token);

    expect(claims.sub).toBe(user.id);
    expect(claims.role).toBe('USER');
    expect(claims.typ).toBe('access');
    expect(expiresIn).toBeGreaterThan(0);
  });

  it('rejects a token signed with a different secret', () => {
    const forged = jwt.sign({ typ: 'access' }, 'some-other-secret-entirely-000000', {
      subject: user.id,
      issuer: 'estatehub-api',
      audience: 'estatehub-web',
    });
    expect(() => verifyAccessToken(forged)).toThrow(AppError);
  });

  it('rejects an unsigned (alg: none) token', () => {
    // The classic JWT downgrade attack; `algorithms: ['HS256']` is what stops it.
    const unsigned = jwt.sign({ typ: 'access' }, '', {
      algorithm: 'none',
      subject: user.id,
      issuer: 'estatehub-api',
      audience: 'estatehub-web',
    });
    expect(() => verifyAccessToken(unsigned)).toThrow(AppError);
  });

  it('rejects a token issued for a different audience', () => {
    const wrongAudience = jwt.sign(
      { typ: 'access', email: user.email, role: 'USER' },
      process.env.JWT_ACCESS_SECRET!,
      { subject: user.id, issuer: 'estatehub-api', audience: 'someone-else' },
    );
    expect(() => verifyAccessToken(wrongAudience)).toThrow(AppError);
  });

  it('surfaces expiry with a distinct code so clients can refresh silently', () => {
    const expired = jwt.sign(
      { typ: 'access', email: user.email, role: 'USER' },
      process.env.JWT_ACCESS_SECRET!,
      { subject: user.id, issuer: 'estatehub-api', audience: 'estatehub-web', expiresIn: '-1s' },
    );

    expect(() => verifyAccessToken(expired)).toThrowError(
      expect.objectContaining({ code: 'TOKEN_EXPIRED' }),
    );
  });
});

describe('refresh tokens', () => {
  it('mints unpredictable tokens', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => issueRefreshToken().token));
    expect(tokens.size).toBe(50);
    // 48 random bytes, base64url encoded.
    expect([...tokens][0]!.length).toBeGreaterThanOrEqual(60);
  });

  it('stores only a keyed digest, never the token itself', () => {
    const { token, hash } = issueRefreshToken();

    expect(hash).not.toContain(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    // Deterministic, so a presented token can be looked up by its digest.
    expect(hashRefreshToken(token)).toBe(hash);
  });

  it('expires in the future', () => {
    expect(issueRefreshToken().expiresAt.getTime()).toBeGreaterThan(Date.now());
  });
});
