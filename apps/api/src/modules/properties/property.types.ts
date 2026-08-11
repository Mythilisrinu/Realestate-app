export type ListingType = 'SALE' | 'RENT';
export type PropertyType =
  'APARTMENT' | 'INDEPENDENT_HOUSE' | 'VILLA' | 'PLOT' | 'OFFICE' | 'SHOP' | 'PG';
export type Furnishing = 'UNFURNISHED' | 'SEMI_FURNISHED' | 'FULLY_FURNISHED';
export type PropertyStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' | 'SOLD' | 'RENTED';

export interface PropertyImage {
  id: string;
  url: string;
  thumbnailUrl: string;
  altText: string | null;
  width: number;
  height: number;
  position: number;
}

/**
 * The card projection used by every list response.
 *
 * API response optimisation: `description` (up to 8 KB) is deliberately absent.
 * At 24 cards per page that alone is the difference between a ~20 KB and a
 * ~200 KB payload, and no list UI renders it.
 */
export interface PropertySummary {
  id: string;
  slug: string;
  title: string;
  listingType: ListingType;
  propertyType: PropertyType;
  price: number;
  bedrooms: number;
  bathrooms: number;
  areaSqft: number;
  furnishing: Furnishing;
  isVerified: boolean;
  city: { id: number; name: string; slug: string };
  locality: { id: number; name: string } | null;
  coverImage: { url: string; thumbnailUrl: string; altText: string | null } | null;
  publishedAt: string | null;
  createdAt: string;
}

export interface PropertyDetail extends PropertySummary {
  description: string;
  status: PropertyStatus;
  deposit: number | null;
  maintenanceMonthly: number | null;
  isNegotiable: boolean;
  balconies: number;
  carpetAreaSqft: number | null;
  floorNumber: number | null;
  totalFloors: number | null;
  ageYears: number | null;
  availableFrom: string | null;
  amenities: string[];
  addressLine: string | null;
  pincode: string | null;
  latitude: number | null;
  longitude: number | null;
  viewsCount: number;
  leadsCount: number;
  images: PropertyImage[];
  owner: {
    id: string;
    fullName: string;
    /** Present only for authenticated viewers — see property.service. */
    phone: string | null;
    memberSince: string;
  };
  /** True when the requesting user owns this listing. */
  isOwner: boolean;
  updatedAt: string;
}

export interface SimilarProperty extends PropertySummary {
  /** 0–100; exposed so the UI can explain *why* something is being suggested. */
  similarityScore: number;
}

// ─── Row shapes returned by the repository ──────────────────────────────────

export interface PropertySummaryRow {
  id: string;
  slug: string;
  title: string;
  listing_type: ListingType;
  property_type: PropertyType;
  price: number;
  bedrooms: number;
  bathrooms: number;
  area_sqft: number;
  furnishing: Furnishing;
  is_verified: boolean;
  city_id: number;
  city_name: string;
  city_slug: string;
  locality_id: number | null;
  locality_name: string | null;
  cover_url: string | null;
  cover_thumbnail_url: string | null;
  cover_alt: string | null;
  published_at: Date | null;
  created_at: Date;
}

export interface PropertyDetailRow extends PropertySummaryRow {
  description: string;
  status: PropertyStatus;
  owner_id: string;
  deposit: number | null;
  maintenance_monthly: number | null;
  is_negotiable: boolean;
  balconies: number;
  carpet_area_sqft: number | null;
  floor_number: number | null;
  total_floors: number | null;
  age_years: number | null;
  available_from: Date | null;
  amenities: string[];
  address_line: string | null;
  pincode: string | null;
  latitude: number | null;
  longitude: number | null;
  views_count: number;
  leads_count: number;
  updated_at: Date;
  owner_full_name: string;
  owner_phone: string | null;
  owner_created_at: Date;
}

export function toPropertySummary(row: PropertySummaryRow): PropertySummary {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    listingType: row.listing_type,
    propertyType: row.property_type,
    price: Number(row.price),
    bedrooms: row.bedrooms,
    bathrooms: row.bathrooms,
    areaSqft: row.area_sqft,
    furnishing: row.furnishing,
    isVerified: row.is_verified,
    city: { id: row.city_id, name: row.city_name, slug: row.city_slug },
    locality:
      row.locality_id && row.locality_name
        ? { id: row.locality_id, name: row.locality_name }
        : null,
    coverImage: row.cover_url
      ? {
          url: row.cover_url,
          thumbnailUrl: row.cover_thumbnail_url ?? row.cover_url,
          altText: row.cover_alt,
        }
      : null,
    publishedAt: row.published_at ? row.published_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
  };
}
