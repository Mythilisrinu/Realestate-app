import { z } from 'zod';
import { emailSchema, phoneSchema } from '../auth/auth.schema.js';

export const LEAD_STATUSES = ['NEW', 'CONTACTED', 'CLOSED', 'SPAM'] as const;

export const createLeadSchema = z.object({
  propertyId: z.string().uuid(),
  name: z.string().trim().min(2).max(120),
  email: emailSchema,
  phone: phoneSchema,
  message: z
    .string()
    .trim()
    .min(10, 'Please describe what you would like to know (at least 10 characters).')
    .max(2000)
    // Contact-form spam is overwhelmingly link-bearing. Blocking outright would
    // frustrate legitimate users who paste a listing URL, so the ceiling is
    // "more than two links", which no genuine inquiry crosses.
    .refine(
      (value) => (value.match(/https?:\/\//gi) ?? []).length <= 2,
      'Messages may contain at most two links.',
    ),

  /**
   * Honeypot. Rendered hidden in the UI and left empty by humans; naive bots
   * fill every field they find. Rejecting on a filled honeypot costs nothing
   * and catches the cheapest class of automated submission before any database
   * work happens.
   */
  website: z.string().max(0, 'Submission rejected.').optional(),
});

export const listLeadsSchema = z.object({
  role: z.enum(['received', 'sent']).default('received'),
  status: z.enum(LEAD_STATUSES).optional(),
  propertyId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(512).optional(),
});

export const updateLeadStatusSchema = z.object({
  status: z.enum(LEAD_STATUSES),
});

export type CreateLeadInput = z.infer<typeof createLeadSchema>;
export type ListLeadsInput = z.infer<typeof listLeadsSchema>;
