import type { Furnishing, ListingType, PropertyType, SortOption } from './types';
import { siteUrl } from './env';

/**
 * Single source of truth for the option vocabularies the UI renders.
 * These mirror the API's Zod enums; keeping them here means filter chips,
 * dropdowns and the listing form cannot drift apart from one another.
 */

export const LISTING_TYPES: Array<{ value: ListingType; label: string }> = [
  { value: 'SALE', label: 'Buy' },
  { value: 'RENT', label: 'Rent' },
];

export const PROPERTY_TYPES: Array<{ value: PropertyType; label: string }> = [
  { value: 'APARTMENT', label: 'Apartment' },
  { value: 'INDEPENDENT_HOUSE', label: 'Independent house' },
  { value: 'VILLA', label: 'Villa' },
  { value: 'PLOT', label: 'Plot' },
  { value: 'OFFICE', label: 'Office' },
  { value: 'SHOP', label: 'Shop' },
  { value: 'PG', label: 'PG / co-living' },
];

export const FURNISHINGS: Array<{ value: Furnishing; label: string }> = [
  { value: 'UNFURNISHED', label: 'Unfurnished' },
  { value: 'SEMI_FURNISHED', label: 'Semi furnished' },
  { value: 'FULLY_FURNISHED', label: 'Fully furnished' },
];

export const AMENITIES: Array<{ value: string; label: string }> = [
  { value: 'LIFT', label: 'Lift' },
  { value: 'PARKING', label: 'Parking' },
  { value: 'POWER_BACKUP', label: 'Power backup' },
  { value: 'SECURITY', label: '24×7 security' },
  { value: 'GYM', label: 'Gym' },
  { value: 'SWIMMING_POOL', label: 'Swimming pool' },
  { value: 'CLUBHOUSE', label: 'Clubhouse' },
  { value: 'PLAY_AREA', label: 'Play area' },
  { value: 'GAS_PIPELINE', label: 'Gas pipeline' },
  { value: 'WATER_SUPPLY_24X7', label: '24×7 water' },
  { value: 'RAIN_WATER_HARVESTING', label: 'Rainwater harvesting' },
  { value: 'PET_FRIENDLY', label: 'Pet friendly' },
  { value: 'GATED_COMMUNITY', label: 'Gated community' },
  { value: 'VASTU_COMPLIANT', label: 'Vastu compliant' },
  { value: 'WHEELCHAIR_ACCESSIBLE', label: 'Wheelchair accessible' },
];

export const SORT_OPTIONS: Array<{ value: SortOption; label: string }> = [
  { value: 'newest', label: 'Newest first' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' },
  { value: 'relevance', label: 'Best match' },
];

export const BEDROOM_OPTIONS = [1, 2, 3, 4, 5];

/** Budget presets, in rupees, split by listing type. */
export const BUDGET_PRESETS: Record<
  ListingType,
  Array<{ label: string; min?: number; max?: number }>
> = {
  SALE: [
    { label: 'Under ₹50 L', max: 5_000_000 },
    { label: '₹50 L – ₹1 Cr', min: 5_000_000, max: 10_000_000 },
    { label: '₹1 – 2 Cr', min: 10_000_000, max: 20_000_000 },
    { label: 'Above ₹2 Cr', min: 20_000_000 },
  ],
  RENT: [
    { label: 'Under ₹20 K', max: 20_000 },
    { label: '₹20 – 40 K', min: 20_000, max: 40_000 },
    { label: '₹40 – 75 K', min: 40_000, max: 75_000 },
    { label: 'Above ₹75 K', min: 75_000 },
  ],
};

export const SITE_URL = siteUrl;
export const SITE_NAME = 'EstateHub';
