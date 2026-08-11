import { describe, expect, it } from 'vitest';
import { createPropertySchema, searchPropertiesSchema } from './property.schema.js';

const validListing = {
  title: 'Spacious 3 BHK apartment with balcony',
  description:
    'A bright, well-ventilated three bedroom home close to the metro station and local schools.',
  listingType: 'SALE',
  propertyType: 'APARTMENT',
  price: 9_500_000,
  bedrooms: 3,
  bathrooms: 2,
  areaSqft: 1450,
  cityId: 1,
};

describe('createPropertySchema', () => {
  it('accepts a valid listing and applies defaults', () => {
    const parsed = createPropertySchema.parse(validListing);

    expect(parsed.status).toBe('PUBLISHED');
    expect(parsed.furnishing).toBe('UNFURNISHED');
    expect(parsed.amenities).toEqual([]);
  });

  it('strips unknown keys, closing the mass-assignment hole', () => {
    const parsed = createPropertySchema.parse({
      ...validListing,
      // A client must not be able to self-verify a listing or reassign ownership.
      isVerified: true,
      ownerId: 'someone-else',
      viewsCount: 999_999,
    }) as Record<string, unknown>;

    expect(parsed.isVerified).toBeUndefined();
    expect(parsed.ownerId).toBeUndefined();
    expect(parsed.viewsCount).toBeUndefined();
  });

  it('rejects carpet area larger than built-up area', () => {
    const result = createPropertySchema.safeParse({
      ...validListing,
      areaSqft: 1000,
      carpetAreaSqft: 1200,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['carpetAreaSqft']);
  });

  it('rejects a plot with bedrooms', () => {
    const result = createPropertySchema.safeParse({
      ...validListing,
      propertyType: 'PLOT',
      bedrooms: 2,
    });
    expect(result.success).toBe(false);
  });

  it('rejects a security deposit on a sale listing', () => {
    const result = createPropertySchema.safeParse({
      ...validListing,
      listingType: 'SALE',
      deposit: 50_000,
    });
    expect(result.success).toBe(false);
  });

  it('rejects a floor above the building height', () => {
    const result = createPropertySchema.safeParse({
      ...validListing,
      floorNumber: 12,
      totalFloors: 8,
    });
    expect(result.success).toBe(false);
  });
});

describe('searchPropertiesSchema', () => {
  it('coerces query-string values to their real types', () => {
    const parsed = searchPropertiesSchema.parse({
      minPrice: '2500000',
      bedrooms: '3',
      verifiedOnly: 'true',
    });

    expect(parsed.minPrice).toBe(2_500_000);
    expect(parsed.bedrooms).toBe(3);
    expect(parsed.verifiedOnly).toBe(true);
    expect(parsed.limit).toBe(24);
    expect(parsed.sort).toBe('newest');
  });

  it('accepts comma-separated and repeated multi-value filters alike', () => {
    expect(searchPropertiesSchema.parse({ propertyType: 'APARTMENT,VILLA' }).propertyType).toEqual([
      'APARTMENT',
      'VILLA',
    ]);
    expect(searchPropertiesSchema.parse({ propertyType: ['APARTMENT'] }).propertyType).toEqual([
      'APARTMENT',
    ]);
  });

  it('caps limit so a client cannot request the whole table', () => {
    expect(searchPropertiesSchema.safeParse({ limit: '5000' }).success).toBe(false);
  });

  it('rejects an inverted price range', () => {
    const result = searchPropertiesSchema.safeParse({ minPrice: '900', maxPrice: '100' });
    expect(result.success).toBe(false);
  });

  it('rejects an unknown sort option', () => {
    expect(searchPropertiesSchema.safeParse({ sort: 'random' }).success).toBe(false);
  });
});
