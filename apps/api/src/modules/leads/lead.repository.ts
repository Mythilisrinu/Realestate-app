import { query, queryOne } from '../../db/pool.js';
import { SqlBuilder } from '../../shared/sql.js';
import { decodeCursor, type CursorPayload } from '../../shared/cursor.js';

export interface LeadRow {
  id: string;
  property_id: string;
  owner_id: string;
  sender_id: string;
  name: string;
  email: string;
  phone: string;
  message: string;
  status: 'NEW' | 'CONTACTED' | 'CLOSED' | 'SPAM';
  created_at: Date;
  property_title: string;
  property_slug: string;
  property_price: number;
  city_name: string;
}

const LEAD_SELECT = `
    le.id, le.property_id, le.owner_id, le.sender_id, le.name, le.email, le.phone,
    le.message, le.status, le.created_at,
    p.title AS property_title, p.slug AS property_slug, p.price AS property_price,
    c.name  AS city_name
  FROM leads le
  JOIN properties p ON p.id = le.property_id
  JOIN cities c ON c.id = p.city_id`;

export const leadRepository = {
  async create(input: {
    propertyId: string;
    ownerId: string;
    senderId: string;
    name: string;
    email: string;
    phone: string;
    message: string;
    ipHash: string | null;
    userAgent: string | null;
  }): Promise<{ id: string; created_at: Date }> {
    const row = await queryOne<{ id: string; created_at: Date }>(
      `INSERT INTO leads
         (property_id, owner_id, sender_id, name, email, phone, message, ip_hash, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, created_at`,
      [
        input.propertyId,
        input.ownerId,
        input.senderId,
        input.name,
        input.email,
        input.phone,
        input.message,
        input.ipHash,
        input.userAgent,
      ],
    );
    return row as { id: string; created_at: Date };
  },

  /**
   * Sliding-window quota check.
   *
   * The IP/user rate limiter caps burst rate; this caps *volume* over a day,
   * which is the pattern that actually harms owners — a script that sends one
   * inquiry every few minutes stays under any per-minute limit indefinitely.
   * Backed by `leads_sender_recent_idx (sender_id, created_at DESC)`, so it is
   * a bounded index range scan rather than a count over the table.
   */
  async countRecentBySender(senderId: string, windowHours: number): Promise<number> {
    const row = await queryOne<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM leads
        WHERE sender_id = $1
          AND created_at > now() - make_interval(hours => $2)`,
      [senderId, windowHours],
    );
    return row?.count ?? 0;
  },

  async list(input: {
    userId: string;
    role: 'received' | 'sent';
    status?: string | undefined;
    propertyId?: string | undefined;
    limit: number;
    cursor?: string | undefined;
  }): Promise<LeadRow[]> {
    const builder = new SqlBuilder();

    // The two roles hit two different indexes — owner inbox vs. sent history.
    if (input.role === 'received') {
      builder.where(([p]) => `le.owner_id = ${p}`, input.userId);
    } else {
      builder.where(([p]) => `le.sender_id = ${p}`, input.userId);
    }

    if (input.status) builder.where(([p]) => `le.status = ${p}::lead_status`, input.status);
    if (input.propertyId) builder.where(([p]) => `le.property_id = ${p}`, input.propertyId);

    if (input.cursor) {
      const cursor = decodeCursor(input.cursor, 'lead_recent');
      builder.where(
        ([createdAt, id]) => `(le.created_at, le.id) < (${createdAt}::timestamptz, ${id}::uuid)`,
        cursor.value,
        cursor.id,
      );
    }

    const limitPlaceholder = builder.bind(input.limit + 1);

    const { rows } = await query<LeadRow>(
      `SELECT ${LEAD_SELECT}
       ${builder.whereClause()}
       ORDER BY le.created_at DESC, le.id DESC
       LIMIT ${limitPlaceholder}`,
      builder.params(),
    );
    return rows;
  },

  cursorFor(row: LeadRow): CursorPayload {
    return { sort: 'lead_recent', value: row.created_at.toISOString(), id: row.id };
  },

  async findById(id: string): Promise<LeadRow | null> {
    return queryOne<LeadRow>(`SELECT ${LEAD_SELECT} WHERE le.id = $1`, [id]);
  },

  async updateStatus(id: string, ownerId: string, status: string): Promise<boolean> {
    // Ownership is part of the predicate, so there is no read-then-write gap in
    // which the listing could change hands.
    const result = await query(
      `UPDATE leads SET status = $3::lead_status WHERE id = $1 AND owner_id = $2`,
      [id, ownerId, status],
    );
    return (result.rowCount ?? 0) > 0;
  },

  async summaryForOwner(ownerId: string) {
    const row = await queryOne<{
      total: number;
      new_count: number;
      contacted: number;
      closed: number;
    }>(
      `SELECT count(*)::int                                        AS total,
              count(*) FILTER (WHERE status = 'NEW')::int          AS new_count,
              count(*) FILTER (WHERE status = 'CONTACTED')::int    AS contacted,
              count(*) FILTER (WHERE status = 'CLOSED')::int       AS closed
         FROM leads
        WHERE owner_id = $1`,
      [ownerId],
    );
    return row ?? { total: 0, new_count: 0, contacted: 0, closed: 0 };
  },
};
