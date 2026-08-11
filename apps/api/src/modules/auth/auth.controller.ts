import type { CookieOptions, Request, Response } from 'express';
import { env } from '../../config/env.js';
import { UnauthorizedError } from '../../shared/errors.js';
import { created, noContent, ok } from '../../shared/http.js';
import { requireUser } from '../../middleware/authenticate.js';
import { authService } from './auth.service.js';
import type { AuthResult, SessionContext } from './auth.types.js';
import type {
  ChangePasswordInput,
  LoginInput,
  RegisterInput,
  UpdateProfileInput,
} from './auth.schema.js';

export const REFRESH_COOKIE = 'eh_refresh';

/**
 * The refresh token never appears in a JSON body.
 *
 *  httpOnly  — unreadable from JavaScript, so an XSS bug cannot exfiltrate it
 *  sameSite  — 'lax' blocks cross-site POSTs from carrying it (CSRF)
 *  secure    — enforced in production by the env schema
 *  path      — scoped to the auth routes, so it is not attached to the other
 *              ~25 endpoints that have no business seeing it
 */
function refreshCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    domain: env.COOKIE_DOMAIN,
    path: '/api/v1/auth',
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 86_400_000,
  };
}

/**
 * Structurally typed rather than taking `Request`, so it composes with the
 * narrowed `Request<…, Body>` types the controllers below declare.
 */
function sessionContext(req: {
  header(name: string): string | undefined;
  ip?: string | undefined;
}): SessionContext {
  return {
    userAgent: req.header('user-agent')?.slice(0, 255),
    ipAddress: req.ip,
  };
}

/** Sets the cookie and strips `refreshToken` from the response body. */
function sendAuthResult(res: Response, result: AuthResult, status: 200 | 201): Response {
  res.cookie(REFRESH_COOKIE, result.refreshToken, refreshCookieOptions());
  const body = {
    user: result.user,
    accessToken: result.accessToken,
    expiresIn: result.expiresIn,
  };
  return status === 201 ? created(res, body) : ok(res, body);
}

export const authController = {
  async register(req: Request<unknown, unknown, RegisterInput>, res: Response): Promise<void> {
    const result = await authService.register(req.body, sessionContext(req));
    sendAuthResult(res, result, 201);
  },

  async login(req: Request<unknown, unknown, LoginInput>, res: Response): Promise<void> {
    const result = await authService.login(req.body, sessionContext(req));
    sendAuthResult(res, result, 200);
  },

  async refresh(req: Request, res: Response): Promise<void> {
    const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (!token) {
      throw new UnauthorizedError('No refresh token was supplied.');
    }

    try {
      const result = await authService.refresh(token, sessionContext(req));
      sendAuthResult(res, result, 200);
    } catch (error) {
      // The cookie is known-bad at this point; clearing it stops the client
      // from retrying with it forever.
      res.clearCookie(REFRESH_COOKIE, { ...refreshCookieOptions(), maxAge: undefined });
      throw error;
    }
  },

  async logout(req: Request, res: Response): Promise<void> {
    await authService.logout(req.cookies?.[REFRESH_COOKIE] as string | undefined);
    res.clearCookie(REFRESH_COOKIE, { ...refreshCookieOptions(), maxAge: undefined });
    noContent(res);
  },

  async logoutEverywhere(req: Request, res: Response): Promise<void> {
    const user = requireUser(req);
    const revoked = await authService.logoutEverywhere(user.id);
    res.clearCookie(REFRESH_COOKIE, { ...refreshCookieOptions(), maxAge: undefined });
    ok(res, { revokedSessions: revoked });
  },

  async me(req: Request, res: Response): Promise<void> {
    const user = requireUser(req);
    ok(res, await authService.getProfile(user.id));
  },

  async updateMe(req: Request<unknown, unknown, UpdateProfileInput>, res: Response): Promise<void> {
    const user = requireUser(req);
    ok(res, await authService.updateProfile(user.id, req.body));
  },

  async changePassword(
    req: Request<unknown, unknown, ChangePasswordInput>,
    res: Response,
  ): Promise<void> {
    const user = requireUser(req);
    await authService.changePassword(user.id, req.body);
    // Every session was just revoked, including this browser's.
    res.clearCookie(REFRESH_COOKIE, { ...refreshCookieOptions(), maxAge: undefined });
    noContent(res);
  },
};
