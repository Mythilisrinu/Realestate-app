import type { AuthenticatedUser } from '../modules/auth/auth.types.js';

declare global {
  namespace Express {
    interface Request {
      /** Correlation id echoed back as `X-Request-Id` and attached to every log line. */
      id: string;
      /** Populated by `authenticate`; present only on protected routes. */
      user?: AuthenticatedUser;
    }
  }
}

export {};
