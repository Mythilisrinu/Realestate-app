import { randomUUID } from 'node:crypto';
import { logger } from '../../config/logger.js';
import { withTransaction } from '../../db/pool.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PG_ERROR,
  UnauthorizedError,
  isPgError,
} from '../../shared/errors.js';
import { authRepository } from './auth.repository.js';
import { burnPasswordCycle, hashPassword, verifyPassword } from './password.js';
import { hashRefreshToken, issueRefreshToken, signAccessToken } from './tokens.js';
import {
  toPublicUser,
  type AuthResult,
  type PublicUser,
  type SessionContext,
  type UserRecord,
} from './auth.types.js';

export const authService = {
  async register(
    input: { fullName: string; email: string; phone?: string | null; password: string },
    context: SessionContext,
  ): Promise<AuthResult> {
    const passwordHash = await hashPassword(input.password);

    let user: UserRecord;
    try {
      user = await authRepository.createUser({
        fullName: input.fullName.trim(),
        email: input.email.toLowerCase().trim(),
        phone: input.phone?.trim() || null,
        passwordHash,
      });
    } catch (error) {
      // Relying on the unique index rather than a pre-flight SELECT: the check
      // would be a TOCTOU race under concurrent signups with the same email.
      if (isPgError(error, PG_ERROR.UNIQUE_VIOLATION)) {
        throw new ConflictError('An account with this email already exists.');
      }
      throw error;
    }

    return this.startSession(user, context);
  },

  async login(
    input: { email: string; password: string },
    context: SessionContext,
  ): Promise<AuthResult> {
    const user = await authRepository.findUserByEmail(input.email.toLowerCase().trim());

    if (!user) {
      // Spend the same CPU as a real verification so response time does not
      // reveal whether the address is registered.
      await burnPasswordCycle(input.password);
      throw new UnauthorizedError('Email or password is incorrect.', 'INVALID_CREDENTIALS');
    }

    const passwordMatches = await verifyPassword(user.password_hash, input.password);
    if (!passwordMatches) {
      // Same message for both branches — never confirm that an email exists.
      throw new UnauthorizedError('Email or password is incorrect.', 'INVALID_CREDENTIALS');
    }

    if (!user.is_active) {
      throw new ForbiddenError('This account has been deactivated.');
    }

    return this.startSession(user, context);
  },

  /**
   * Rotating refresh with token-family reuse detection.
   *
   * The exchange runs in one transaction, and the lookup takes FOR UPDATE, so
   * two concurrent refreshes of the same token are serialised: the first
   * rotates it, the second sees a revoked row and correctly reports theft.
   *
   * Note the shape: the transaction callback *returns* an outcome instead of
   * throwing, and the error is raised afterwards. Throwing from inside would
   * roll the transaction back — taking the family revocation with it — so the
   * attacker's stolen token would survive the very check that detected it.
   * The security action has to commit; only then do we reject the caller.
   */
  async refresh(presentedToken: string, context: SessionContext): Promise<AuthResult> {
    const presentedHash = hashRefreshToken(presentedToken);

    type Outcome =
      | { kind: 'invalid' }
      | { kind: 'expired' }
      | { kind: 'reuse'; userId: string; familyId: string; revoked: number }
      | { kind: 'inactive' }
      | { kind: 'ok'; result: AuthResult };

    const outcome = await withTransaction<Outcome>(async (client) => {
      const stored = await authRepository.findRefreshTokenByHash(presentedHash, client);

      if (!stored) return { kind: 'invalid' };

      if (stored.revoked_at) {
        // A consumed token being presented again means a copy of it is in
        // circulation. Kill every session descended from the same login.
        const revoked = await authRepository.revokeFamily(stored.family_id, client);
        return { kind: 'reuse', userId: stored.user_id, familyId: stored.family_id, revoked };
      }

      if (stored.expires_at.getTime() <= Date.now()) return { kind: 'expired' };

      const user = await authRepository.findUserById(stored.user_id);
      if (!user || !user.is_active) {
        await authRepository.revokeFamily(stored.family_id, client);
        return { kind: 'inactive' };
      }

      const next = issueRefreshToken();
      const nextId = await authRepository.insertRefreshToken(
        {
          userId: user.id,
          familyId: stored.family_id, // stay in the same family across rotations
          tokenHash: next.hash,
          expiresAt: next.expiresAt,
          userAgent: context.userAgent,
          ipAddress: context.ipAddress,
        },
        client,
      );
      await authRepository.markRotated(stored.id, nextId, client);

      const access = signAccessToken({ id: user.id, email: user.email, role: user.role });

      return {
        kind: 'ok',
        result: {
          user: toPublicUser(user),
          accessToken: access.token,
          expiresIn: access.expiresIn,
          refreshToken: next.token,
        },
      };
    });

    switch (outcome.kind) {
      case 'ok':
        return outcome.result;
      case 'reuse':
        logger.warn(
          { userId: outcome.userId, familyId: outcome.familyId, revoked: outcome.revoked },
          'Refresh token reuse detected — token family revoked',
        );
        throw new UnauthorizedError('Session has been revoked. Please sign in again.');
      case 'expired':
        throw new UnauthorizedError('Session has expired. Please sign in again.');
      case 'inactive':
        throw new UnauthorizedError('Session is no longer valid.');
      case 'invalid':
      default:
        throw new UnauthorizedError('Refresh token is invalid.');
    }
  },

  async logout(presentedToken: string | undefined): Promise<void> {
    if (!presentedToken) return;
    // Idempotent: logging out twice, or with a stale token, is a 204 either way.
    await authRepository.revokeByHash(hashRefreshToken(presentedToken));
  },

  async logoutEverywhere(userId: string): Promise<number> {
    return authRepository.revokeAllForUser(userId);
  },

  async getProfile(userId: string): Promise<PublicUser> {
    const user = await authRepository.findUserById(userId);
    if (!user) throw new NotFoundError('User');
    return toPublicUser(user);
  },

  async updateProfile(
    userId: string,
    input: { fullName?: string; phone?: string | null },
  ): Promise<PublicUser> {
    const updated = await authRepository.updateProfile(userId, input);
    if (!updated) throw new NotFoundError('User');
    return toPublicUser(updated);
  },

  async changePassword(
    userId: string,
    input: { currentPassword: string; newPassword: string },
  ): Promise<void> {
    const user = await authRepository.findUserById(userId);
    if (!user) throw new NotFoundError('User');

    if (!(await verifyPassword(user.password_hash, input.currentPassword))) {
      throw new UnauthorizedError('Current password is incorrect.', 'INVALID_CREDENTIALS');
    }

    await authRepository.updatePassword(userId, await hashPassword(input.newPassword));
    // Changing a password must invalidate sessions that may already be stolen.
    await authRepository.revokeAllForUser(userId);
  },

  /** Shared tail of register/login: new token family + first refresh token. */
  async startSession(user: UserRecord, context: SessionContext): Promise<AuthResult> {
    const refresh = issueRefreshToken();

    await authRepository.insertRefreshToken({
      userId: user.id,
      familyId: randomUUID(), // a login starts a fresh family
      tokenHash: refresh.hash,
      expiresAt: refresh.expiresAt,
      userAgent: context.userAgent,
      ipAddress: context.ipAddress,
    });

    const access = signAccessToken({ id: user.id, email: user.email, role: user.role });

    return {
      user: toPublicUser(user),
      accessToken: access.token,
      expiresIn: access.expiresIn,
      refreshToken: refresh.token,
    };
  },
};
