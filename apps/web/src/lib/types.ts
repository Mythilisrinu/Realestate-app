/**
 * Wire contract with the API.
 *
 * Hand-maintained rather than generated, because the API already publishes an
 * OpenAPI document at /api-docs.json — the intended production step is
 * `openapi-typescript` in CI, which would make this file generated output. It
 * is kept explicit here so the contract is readable in review.
 */

export type ListingType = 'SALE' | 'RENT';
export type PropertyType =
  'APARTMENT' | 'INDEPENDENT_HOUSE' | 'VILLA' | 'PLOT' | 'OFFICE' | 'SHOP' | 'PG';
export type Furnishing = 'UNFURNISHED' | 'SEMI_FURNISHED' | 'FULLY_FURNISHED';
export type PropertyStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED' | 'SOLD' | 'RENTED';
export type LeadStatus = 'NEW' | 'CONTACTED' | 'CLOSED' | 'SPAM';
export type SortOption = 'newest' | 'price_asc' | 'price_desc' | 'relevance';

export interface City {
  id: number;
  name: string;
  slug: string;
  state: string;
  listingCount: number;
}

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

export interface OwnedPropertySummary extends PropertySummary {
  status: PropertyStatus;
}

export interface PropertyImage {
  id: string;
  url: string;
  thumbnailUrl: string;
  altText: string | null;
  width: number;
  height: number;
  position: number;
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
  owner: { id: string; fullName: string; phone: string | null; memberSince: string };
  isOwner: boolean;
  updatedAt: string;
}

export interface SimilarProperty extends PropertySummary {
  similarityScore: number;
}

export interface PageInfo {
  nextCursor: string | null;
  hasNextPage: boolean;
  limit: number;
}

export interface Paged<T> {
  items: T[];
  pageInfo: PageInfo;
  total?: { value: number; capped: boolean };
}

export interface User {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: 'USER' | 'AGENT' | 'ADMIN';
  createdAt: string;
}

export interface AuthPayload {
  user: User;
  accessToken: string;
  expiresIn: number;
}

export interface Lead {
  id: string;
  propertyId: string;
  property: { title: string; slug: string; price: number; cityName: string };
  name: string;
  email: string;
  phone: string;
  message: string;
  status: LeadStatus;
  createdAt: string;
}

export interface LeadSummary {
  total: number;
  new: number;
  contacted: number;
  closed: number;
}

export interface Suggestion {
  kind: string;
  label: string;
  value: string;
  hits: number;
}

export interface ApiFieldIssue {
  field: string;
  message: string;
}

export interface SearchParamsInput {
  q?: string;
  city?: string;
  listingType?: ListingType;
  propertyType?: string[];
  furnishing?: string[];
  amenities?: string[];
  minPrice?: number;
  maxPrice?: number;
  bedrooms?: number;
  minBathrooms?: number;
  minArea?: number;
  maxArea?: number;
  verifiedOnly?: boolean;
  sort?: SortOption;
  limit?: number;
  cursor?: string;
  withTotal?: boolean;
}
