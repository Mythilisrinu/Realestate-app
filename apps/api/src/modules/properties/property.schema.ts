import { z } from 'zod';

export const LISTING_TYPES = ['SALE', 'RENT'] as const;
export const PROPERTY_TYPES = [
  'APARTMENT',
  'INDEPENDENT_HOUSE',
  'VILLA',
  'PLOT',
  'OFFICE',
  'SHOP',
  'PG',
] as const;
export const FURNISHINGS = ['UNFURNISHED', 'SEMI_FURNISHED', 'FULLY_FURNISHED'] as const;
export const PROPERTY_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED', 'SOLD', 'RENTED'] as const;
export const SORT_OPTIONS = ['newest', 'price_asc', 'price_desc', 'relevance'] as const;

/** Closed vocabulary — free-text amenities would fragment the facet index. */
export const AMENITIES = [
  'LIFT',
  'PARKING',
  'POWER_BACKUP',
  'SECURITY',
  'GYM',
  'SWIMMING_POOL',
  'CLUBHOUSE',
  'PLAY_AREA',
  'GAS_PIPELINE',
  'WATER_SUPPLY_24X7',
  'RAIN_WATER_HARVESTING',
  'PET_FRIENDLY',
  'GATED_COMMUNITY',
  'VASTU_COMPLIANT',
  'WHEELCHAIR_ACCESSIBLE',
] as const;

export const uuidParam = z.object({ id: z.string().uuid('Must be a valid UUID.') });
export const slugParam = z.object({
  slug: z
    .string()
    .min(3)
    .max(160)
    .regex(/^[a-z0-9-]+$/, 'Must be a lowercase slug.'),
});

const priceSchema = z.coerce
  .number()
  .positive()
  .max(1_000_000_000_000, 'Price is out of range.')
  .multipleOf(0.01, 'Price supports at most two decimal places.');

// ─── Create / update ────────────────────────────────────────────────────────

const propertyCore = {
  title: z.string().trim().min(10).max(160),
  description: z.string().trim().min(30).max(8000),
  listingType: z.enum(LISTING_TYPES),
  propertyType: z.enum(PROPERTY_TYPES),
  furnishing: z.enum(FURNISHINGS).default('UNFURNISHED'),
  price: priceSchema,
  deposit: priceSchema.nullish(),
  maintenanceMonthly: priceSchema.nullish(),
  isNegotiable: z.boolean().default(false),
  bedrooms: z.coerce.number().int().min(0).max(20).default(0),
  bathrooms: z.coerce.number().int().min(0).max(20).default(0),
  balconies: z.coerce.number().int().min(0).max(20).default(0),
  areaSqft: z.coerce.number().int().min(50).max(1_000_000),
  carpetAreaSqft: z.coerce.number().int().positive().nullish(),
  floorNumber: z.coerce.number().int().min(-5).max(200).nullish(),
  totalFloors: z.coerce.number().int().min(0).max(200).nullish(),
  ageYears: z.coerce.number().int().min(0).max(150).nullish(),
  availableFrom: z.string().date().nullish(),
  amenities: z.array(z.enum(AMENITIES)).max(20).default([]),
  cityId: z.coerce.number().int().positive(),
  localityId: z.coerce.number().int().positive().nullish(),
  addressLine: z.string().trim().max(255).nullish(),
  pincode: z
    .string()
    .trim()
    .regex(/^[0-9]{4,10}$/)
    .nullish(),
  latitude: z.coerce.number().min(-90).max(90).nullish(),
  longitude: z.coerce.number().min(-180).max(180).nullish(),
};

/**
 * Cross-field rules that a per-field schema cannot express. These mirror the
 * CHECK constraints in migration 0002 on purpose: the database is the last line
 * of defence, but a 422 with a field path is a far better developer experience
 * than a 23514 integrity error.
 */
function applyCrossFieldRules<T extends z.ZodTypeAny>(schema: T) {
  return schema.superRefine((value: Record<string, unknown>, ctx: z.RefinementCtx) => {
    const area = value.areaSqft as number | undefined;
    const carpet = value.carpetAreaSqft as number | null | undefined;
    if (area != null && carpet != null && carpet > area) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['carpetAreaSqft'],
        message: 'Carpet area cannot exceed built-up area.',
      });
    }

    const floor = value.floorNumber as number | null | undefined;
    const total = value.totalFloors as number | null | undefined;
    if (floor != null && total != null && floor > total) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['floorNumber'],
        message: 'Floor number cannot exceed the building height.',
      });
    }

    const propertyType = value.propertyType as string | undefined;
    const bedrooms = value.bedrooms as number | undefined;
    if (propertyType === 'PLOT' && bedrooms != null && bedrooms > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['bedrooms'],
        message: 'A plot cannot have bedrooms.',
      });
    }

    const listingType = value.listingType as string | undefined;
    const deposit = value.deposit as number | null | undefined;
    if (listingType === 'SALE' && deposit != null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['deposit'],
        message: 'A security deposit only applies to rental listings.',
      });
    }
  });
}

export const createPropertySchema = applyCrossFieldRules(
  z.object({
    ...propertyCore,
    // A listing may be saved as a draft and published later; anything else
    // (SOLD/ARCHIVED) is a state transition, not a creation state.
    status: z.enum(['DRAFT', 'PUBLISHED']).default('PUBLISHED'),
  }),
);

export const updatePropertySchema = applyCrossFieldRules(
  z
    .object({
      ...propertyCore,
      status: z.enum(PROPERTY_STATUSES),
    })
    .partial()
    .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update.'),
);

// ─── Search ─────────────────────────────────────────────────────────────────

/** Query strings arrive as `a,b,c` or repeated keys; normalise both to an array. */
const csvEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.string(), z.array(z.string())])
    .transform((raw) => (Array.isArray(raw) ? raw : raw.split(',')))
    .pipe(z.array(z.enum(values)).max(values.length));

export const searchPropertiesSchema = z
  .object({
    q: z.string().trim().min(1).max(120).optional(),
    city: z.string().trim().max(120).optional(), // city slug
    localityId: z.coerce.number().int().positive().optional(),
    listingType: z.enum(LISTING_TYPES).optional(),
    propertyType: csvEnum(PROPERTY_TYPES).optional(),
    furnishing: csvEnum(FURNISHINGS).optional(),
    amenities: csvEnum(AMENITIES).optional(),
    minPrice: z.coerce.number().nonnegative().optional(),
    maxPrice: z.coerce.number().positive().optional(),
    bedrooms: z.coerce.number().int().min(0).max(20).optional(), // interpreted as "N or more"
    minBathrooms: z.coerce.number().int().min(0).max(20).optional(),
    minArea: z.coerce.number().int().positive().optional(),
    maxArea: z.coerce.number().int().positive().optional(),
    verifiedOnly: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
    sort: z.enum(SORT_OPTIONS).default('newest'),
    // Hard ceiling of 50: an unbounded `limit` is a trivial DoS vector against
    // both the database and the JSON serialiser.
    limit: z.coerce.number().int().min(1).max(50).default(24),
    cursor: z.string().max(512).optional(),
    /** Opt-in: the capped count costs an extra query, so lists skip it by default. */
    withTotal: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .default('false'),
  })
  .refine(
    (value) => value.minPrice == null || value.maxPrice == null || value.minPrice <= value.maxPrice,
    { message: 'minPrice cannot exceed maxPrice.', path: ['minPrice'] },
  )
  .refine(
    (value) => value.minArea == null || value.maxArea == null || value.minArea <= value.maxArea,
    { message: 'minArea cannot exceed maxArea.', path: ['minArea'] },
  );

export const myPropertiesSchema = z.object({
  status: z.enum(PROPERTY_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(512).optional(),
});

export const similarPropertiesSchema = z.object({
  limit: z.coerce.number().int().min(1).max(12).default(6),
});

export const suggestSchema = z.object({
  q: z.string().trim().min(2).max(80),
  limit: z.coerce.number().int().min(1).max(10).default(8),
});

export const reorderImagesSchema = z.object({
  imageIds: z.array(z.string().uuid()).min(1).max(50),
});

export type CreatePropertyInput = z.infer<typeof createPropertySchema>;
export type UpdatePropertyInput = z.infer<typeof updatePropertySchema>;
export type SearchPropertiesInput = z.infer<typeof searchPropertiesSchema>;
export type MyPropertiesInput = z.infer<typeof myPropertiesSchema>;
export type SortOption = (typeof SORT_OPTIONS)[number];
