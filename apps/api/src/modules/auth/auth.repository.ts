import type { PoolClient } from 'pg';
import { query, queryOne } from '../../db/pool.js';
import type { UserRecord } from './auth.types.js';

/**
 * Data access for identity and sessions. SQL lives here and nowhere else, so
 * the service layer stays about policy and the query plans stay reviewable in
 * one place.
 */

const USER_COLUMNS = `id, full_name, email, phone, password_hash, role, is_active, created_at, updated_at`;

export interface RefreshTokenRecord {
  id: string;
  user_id: string;
  family_id: string;
  token_hash: string;
  expires_at: Date;
  revoked_at: Date | null;
  replaced_by: string | null;
}

export const authRepository = {
  findUserByEmail(email: string): Promise<UserRecord | null> {
    // `email` is citext, so this is case-insensitive and still index-backed.
    return queryOne<UserRecord>(`SELECT ${USER_COLUMNS} FROM users WHERE email = $1`, [email]);
  },

  findUserById(id: string): Promise<UserRecord | null> {
    return queryOne<UserRecord>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
  },

  async createUser(input: {
    fullName: string;
    email: string;
    phone: string | null;
    passwordHash: string;
  }): Promise<UserRecord> {
    const record = await queryOne<UserRecord>(
      `INSERT INTO users (full_name, email, phone, password_hash)
       VALUES ($1, $2, $3, $4)
       RETURNING ${USER_COLUMNS}`,
      [input.fullName, input.email, input.phone, input.passwordHash],
    );
    // RETURNING on a successful INSERT always yields a row; the non-null
    // assertion is contained here rather than leaking into the service.
    return record as UserRecord;
  },

  async updateProfile(
    userId: string,
    input: { fullName?: string; phone?: string | null },
  ): Promise<UserRecord | null> {
    // COALESCE keeps this a single statement for a partial update without
    // building dynamic SQL for two optional columns.
    return queryOne<UserRecord>(
      `UPDATE users
          SET full_name = COALESCE($2, full_name),
              phone     = CASE WHEN $3::boolean THEN $4 ELSE phone END
        WHERE id = $1
        RETURNING ${USER_COLUMNS}`,
      [userId, input.fullName ?? null, input.phone !== undefined, input.phone ?? null],
    );
  },

  async updatePassword(userId: string, passwordHash: string): Promise<void> {
    await query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, passwordHash]);
  },

  // ─── Sessions ─────────────────────────────────────────────────────────────

  async insertRefreshToken(
    input: {
      userId: string;
      familyId: string;
      tokenHash: string;
      expiresAt: Date;
      userAgent?: string | undefined;
      ipAddress?: string | undefined;
    },
    client?: PoolClient,
  ): Promise<string> {
    const sql = `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, user_agent, ip_address)
                 VALUES ($1, $2, $3, $4, $5, $6)
                 RETURNING id`;
    const params = [
      input.userId,
      input.familyId,
      input.tokenHash,
      input.expiresAt,
      input.userAgent ?? null,
      input.ipAddress ?? null,
    ];

    const result = client
      ? await client.query<{ id: string }>(sql, params)
      : await query<{ id: string }>(sql, params);

    return result.rows[0]!.id;
  },

  findRefreshTokenByHash(tokenHash: string, client?: PoolClient) {
    const sql = `SELECT id, user_id, family_id, token_hash, expires_at, revoked_at, replaced_by
                   FROM refresh_tokens
                  WHERE token_hash = $1
                  FOR UPDATE`;
    // FOR UPDATE serialises concurrent refreshes of the same token, so two
    // parallel tabs cannot both rotate it and trip reuse detection on each other.
    return client
      ? client.query<RefreshTokenRecord>(sql, [tokenHash]).then((r) => r.rows[0] ?? null)
      : queryOne<RefreshTokenRecord>(sql.replace('FOR UPDATE', ''), [tokenHash]);
  },

  async markRotated(tokenId: string, replacedBy: string, client: PoolClient): Promise<void> {
    await client.query(
      `UPDATE refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE id = $1`,
      [tokenId, replacedBy],
    );
  },

  /** Reuse detected: burn the whole family, not just the replayed token. */
  async revokeFamily(familyId: string, client?: PoolClient): Promise<number> {
    const sql = `UPDATE refresh_tokens
                    SET revoked_at = now()
                  WHERE family_id = $1 AND revoked_at IS NULL`;
    const result = client ? await client.query(sql, [familyId]) : await query(sql, [familyId]);
    return result.rowCount ?? 0;
  },

  async revokeByHash(tokenHash: string): Promise<number> {
    const result = await query(
      `UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`,
      [tokenHash],
    );
    return result.rowCount ?? 0;
  },

  async revokeAllForUser(userId: string): Promise<number> {
    const result = await query(
      `UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
    return result.rowCount ?? 0;
  },
};
