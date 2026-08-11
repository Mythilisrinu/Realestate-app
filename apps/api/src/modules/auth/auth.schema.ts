import { z } from 'zod';

/**
 * Validation strategy: one Zod schema per request, reused for
 *   (a) runtime validation in the `validate` middleware,
 *   (b) the TypeScript type of `req.body` in the controller,
 *   (c) the generated OpenAPI request schema.
 *
 * One definition, three consumers — the docs cannot drift from the validation,
 * and the validation cannot drift from the types.
 */

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(5)
  .max(254)
  .email('Must be a valid email address.');

/**
 * Length is the dominant factor in password strength, so the floor is 10 rather
 * than the customary 8, with a character-class rule to block "aaaaaaaaaa". The
 * 128-character ceiling is a DoS guard: Argon2 cost scales with input size.
 */
export const passwordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters.')
  .max(128, 'Password must be at most 128 characters.')
  .refine(
    (value) => /[a-z]/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value),
    'Password must include lowercase, uppercase and numeric characters.',
  );

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9]{7,15}$/, 'Phone must be 7–15 digits, optionally prefixed with "+".');

export const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: emailSchema,
  phone: phoneSchema.optional(),
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required.').max(128),
});

export const updateProfileSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120).optional(),
    phone: phoneSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update.');

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: passwordSchema,
  })
  .refine((value) => value.currentPassword !== value.newPassword, {
    message: 'The new password must differ from the current one.',
    path: ['newPassword'],
  });

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
