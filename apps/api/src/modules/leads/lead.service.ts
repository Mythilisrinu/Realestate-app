import { createHmac } from 'node:crypto';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { buildPage, type Page } from '../../shared/cursor.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PG_ERROR,
  TooManyRequestsError,
  isPgError,
} from '../../shared/errors.js';
import { propertyRepository } from '../properties/property.repository.js';
import { leadRepository, type LeadRow } from './lead.repository.js';
import type { CreateLeadInput, ListLeadsInput } from './lead.schema.js';

/**
 * ── Spam & abuse protection: five independent layers ────────────────────────
 *
 * No single mechanism is sufficient, so each one covers a different failure of
 * the others:
 *
 *  1. Authentication      — only signed-in users may send an inquiry, so every
 *                           lead is attributable and abuse has a cost.
 *  2. Schema validation   — shape, length and a link ceiling (lead.schema.ts).
 *  3. Honeypot            — a hidden field that only bots fill in.
 *  4. Rate limit          — burst control per user (middleware/rate-limit.ts).
 *  5. Daily quota         — volume control per user, checked here against a
 *                           sliding 24-hour window; this is what stops a slow
 *                           drip that never trips a per-minute limiter.
 *
 * Duplicate prevention is separate and stronger: a UNIQUE index on
 * (property_id, sender_id). Checking with a SELECT first would be a race —
 * two concurrent submissions would both find nothing and both insert. The
 * insert is attempted unconditionally and 23505 is translated to a 409, which
 * is correct under any amount of concurrency.
 */

export interface LeadView {
  id: string;
  propertyId: string;
  property: { title: string; slug: string; price: number; cityName: string };
  name: string;
  email: string;
  phone: string;
  message: string;
  status: LeadRow['status'];
  createdAt: string;
}

function hashIp(ip: string | undefined): string | null {
  if (!ip) return null;
  // Keyed hash, not a bare digest: the IPv4 space is small enough to brute-force
  // an unsalted SHA-256 in seconds, which would make this PII again.
  return createHmac('sha256', env.JWT_REFRESH_SECRET).update(ip).digest('hex').slice(0, 32);
}

export const leadService = {
  async create(
    senderId: string,
    input: CreateLeadInput,
    context: { ip?: string | undefined; userAgent?: string | undefined },
  ): Promise<LeadView> {
    const property = await propertyRepository.findById(input.propertyId);

    if (!property || property.status !== 'PUBLISHED') {
      throw new NotFoundError('Property');
    }
    if (property.owner_id === senderId) {
      throw new ForbiddenError('You cannot send an inquiry on your own listing.');
    }

    const recent = await leadRepository.countRecentBySender(senderId, 24);
    if (recent >= env.LEAD_DAILY_QUOTA) {
      throw new TooManyRequestsError(
        `You have reached the limit of ${env.LEAD_DAILY_QUOTA} inquiries per day.`,
        3600,
      );
    }

    try {
      const inserted = await leadRepository.create({
        propertyId: property.id,
        ownerId: property.owner_id,
        senderId,
        name: input.name,
        email: input.email,
        phone: input.phone,
        message: input.message,
        ipHash: hashIp(context.ip),
        userAgent: context.userAgent?.slice(0, 255) ?? null,
      });

      logger.info(
        { leadId: inserted.id, propertyId: property.id, ownerId: property.owner_id },
        'Lead created',
      );

      return {
        id: inserted.id,
        propertyId: property.id,
        property: {
          title: property.title,
          slug: property.slug,
          price: Number(property.price),
          cityName: property.city_name,
        },
        name: input.name,
        email: input.email,
        phone: input.phone,
        message: input.message,
        status: 'NEW',
        createdAt: inserted.created_at.toISOString(),
      };
    } catch (error) {
      if (isPgError(error, PG_ERROR.UNIQUE_VIOLATION)) {
        throw new ConflictError(
          'You have already sent an inquiry for this property. The owner has your details.',
          'DUPLICATE_INQUIRY',
        );
      }
      throw error;
    }
  },

  async list(userId: string, input: ListLeadsInput): Promise<Page<LeadView>> {
    const rows = await leadRepository.list({
      userId,
      role: input.role,
      status: input.status,
      propertyId: input.propertyId,
      limit: input.limit,
      cursor: input.cursor,
    });

    const page = buildPage(rows, input.limit, leadRepository.cursorFor);
    return { items: page.items.map(toLeadView), pageInfo: page.pageInfo };
  },

  async updateStatus(leadId: string, ownerId: string, status: string): Promise<LeadView> {
    const updated = await leadRepository.updateStatus(leadId, ownerId, status);
    if (!updated) {
      // Either the lead does not exist or it belongs to somebody else. Both are
      // reported as 404 here, because distinguishing them would confirm the
      // existence of another user's lead to anyone guessing ids.
      throw new NotFoundError('Lead');
    }
    const row = await leadRepository.findById(leadId);
    if (!row) throw new NotFoundError('Lead');
    return toLeadView(row);
  },

  async summary(ownerId: string) {
    const row = await leadRepository.summaryForOwner(ownerId);
    return {
      total: row.total,
      new: row.new_count,
      contacted: row.contacted,
      closed: row.closed,
    };
  },
};

function toLeadView(row: LeadRow): LeadView {
  return {
    id: row.id,
    propertyId: row.property_id,
    property: {
      title: row.property_title,
      slug: row.property_slug,
      price: Number(row.property_price),
      cityName: row.city_name,
    },
    name: row.name,
    email: row.email,
    phone: row.phone,
    message: row.message,
    status: row.status,
    createdAt: row.created_at.toISOString(),
  };
}
