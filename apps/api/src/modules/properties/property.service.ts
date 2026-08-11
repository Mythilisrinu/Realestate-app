import { logger } from '../../config/logger.js';
import { env } from '../../config/env.js';
import { cache, cached } from '../../shared/cache.js';
import { buildPage, type Page } from '../../shared/cursor.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../shared/errors.js';
import { buildPropertySlug } from '../../shared/slug.js';
import { processAndStore, removeStoredImage } from '../uploads/image-processor.js';
import { propertyRepository } from './property.repository.js';
import type {
  CreatePropertyInput,
  MyPropertiesInput,
  SearchPropertiesInput,
  UpdatePropertyInput,
} from './property.schema.js';
import {
  toPropertySummary,
  type PropertyDetail,
  type PropertyDetailRow,
  type PropertyImage,
  type PropertySummary,
  type SimilarProperty,
} from './property.types.js';

/** Similar-property lists tolerate staleness; the detail page does not. */
const SIMILAR_CACHE_TTL_SECONDS = 300;
const CITIES_CACHE_TTL_SECONDS = 600;

export interface SearchResult extends Page<PropertySummary> {
  total?: { value: number; capped: boolean };
}

export const propertyService = {
  async search(input: SearchPropertiesInput): Promise<SearchResult> {
    const filters = {
      q: input.q,
      citySlug: input.city,
      localityId: input.localityId,
      listingType: input.listingType,
      propertyType: input.propertyType,
      furnishing: input.furnishing,
      amenities: input.amenities,
      minPrice: input.minPrice,
      maxPrice: input.maxPrice,
      bedrooms: input.bedrooms,
      minBathrooms: input.minBathrooms,
      minArea: input.minArea,
      maxArea: input.maxArea,
      verifiedOnly: input.verifiedOnly,
      sort: input.sort,
      limit: input.limit,
      cursor: input.cursor,
    };

    // The count is a separate, independent query — issuing it concurrently
    // rather than sequentially keeps the added latency at ~0 when requested.
    const [rows, total] = await Promise.all([
      propertyRepository.search(filters),
      input.withTotal ? propertyRepository.countCapped(filters) : Promise.resolve(null),
    ]);

    const toCursor = propertyRepository.summaryCursor(filters);
    const page = buildPage(rows, input.limit, toCursor);

    return {
      items: page.items.map(toPropertySummary),
      pageInfo: page.pageInfo,
      ...(total ? { total: { value: total.total, capped: total.capped } } : {}),
    };
  },

  async getBySlug(slug: string, viewerId?: string): Promise<PropertyDetail> {
    const row = await propertyRepository.findBySlug(slug);
    if (!row) throw new NotFoundError('Property');

    // Unpublished listings are visible to their owner only — otherwise a guessed
    // slug would leak drafts.
    if (row.status !== 'PUBLISHED' && row.owner_id !== viewerId) {
      throw new NotFoundError('Property');
    }

    // Analytics must never delay or fail the response the user is waiting on.
    if (row.status === 'PUBLISHED' && row.owner_id !== viewerId) {
      void propertyRepository.incrementViews(row.id).catch((error: unknown) => {
        logger.warn({ err: error, propertyId: row.id }, 'Failed to record property view');
      });
    }

    const images = await propertyRepository.listImages(row.id);
    return this.toDetail(row, images, viewerId);
  },

  async getById(id: string, viewerId: string): Promise<PropertyDetail> {
    const row = await propertyRepository.findById(id);
    if (!row) throw new NotFoundError('Property');
    if (row.owner_id !== viewerId) {
      // The by-id route exists for the owner dashboard; everyone else uses the
      // slug route and only ever sees published listings.
      throw new ForbiddenError('You can only access your own listing by id.');
    }
    const images = await propertyRepository.listImages(row.id);
    return this.toDetail(row, images, viewerId);
  },

  /**
   * Similar properties.
   *
   * Cached per property because the inputs only change when the catalogue
   * changes, and a detail page renders this carousel on every visit — including
   * every bot crawl. Five minutes of staleness is invisible to users and cuts
   * the query out of the hot path almost entirely.
   */
  async getSimilar(slug: string, limit: number): Promise<SimilarProperty[]> {
    const row = await propertyRepository.findBySlug(slug);
    if (!row || row.status !== 'PUBLISHED') throw new NotFoundError('Property');

    return cached(`similar:${row.id}:${limit}`, SIMILAR_CACHE_TTL_SECONDS, async () => {
      const rows = await propertyRepository.findSimilar({
        id: row.id,
        cityId: row.city_id,
        localityId: row.locality_id,
        listingType: row.listing_type,
        propertyType: row.property_type,
        bedrooms: row.bedrooms,
        price: Number(row.price),
        areaSqft: row.area_sqft,
        amenities: row.amenities ?? [],
        limit,
      });

      return rows.map((candidate) => ({
        ...toPropertySummary(candidate),
        similarityScore: Number(candidate.similarity_score),
      }));
    });
  },

  async listMine(
    ownerId: string,
    input: MyPropertiesInput,
  ): Promise<Page<PropertySummary & { status: string }>> {
    const rows = await propertyRepository.listByOwner({
      ownerId,
      status: input.status,
      limit: input.limit,
      cursor: input.cursor,
    });

    const page = buildPage(rows, input.limit, propertyRepository.ownerCursor);
    return {
      items: page.items.map((row) => ({ ...toPropertySummary(row), status: row.status })),
      pageInfo: page.pageInfo,
    };
  },

  async create(ownerId: string, input: CreatePropertyInput): Promise<PropertyDetail> {
    const row = await propertyRepository.create(ownerId, input, 'listing');

    // The slug needs the city name and the generated id, so it is finalised
    // once the row exists.
    const slug = buildPropertySlug({
      title: input.title,
      localityName: row.locality_name,
      cityName: row.city_name,
      id: row.id,
    });
    await propertyRepository.updateSlug(row.id, slug);

    return this.toDetail({ ...row, slug }, [], ownerId);
  },

  async update(id: string, ownerId: string, input: UpdatePropertyInput): Promise<PropertyDetail> {
    await this.assertOwnership(id, ownerId);

    const updated = await propertyRepository.update(id, input);
    if (!updated) throw new NotFoundError('Property');

    // A retitled listing gets a fresh slug so the URL stays descriptive. The id
    // suffix is preserved, so the new slug can never collide.
    if (input.title) {
      const slug = buildPropertySlug({
        title: input.title,
        localityName: updated.locality_name,
        cityName: updated.city_name,
        id: updated.id,
      });
      await propertyRepository.updateSlug(id, slug);
      updated.slug = slug;
    }

    await this.invalidate(id);

    const images = await propertyRepository.listImages(id);
    return this.toDetail(updated, images, ownerId);
  },

  async archive(id: string, ownerId: string): Promise<void> {
    await this.assertOwnership(id, ownerId);
    const changed = await propertyRepository.archive(id);
    if (!changed) throw new ConflictError('This listing has already been removed.');
    await this.invalidate(id);
  },

  // ─── Images ───────────────────────────────────────────────────────────────

  async addImages(
    propertyId: string,
    ownerId: string,
    files: Array<{ buffer: Buffer }>,
  ): Promise<PropertyImage[]> {
    await this.assertOwnership(propertyId, ownerId);

    if (files.length === 0) {
      throw new BadRequestError('No image files were supplied.');
    }

    const existing = await propertyRepository.countImages(propertyId);
    if (existing + files.length > env.MAX_IMAGES_PER_PROPERTY) {
      throw new ConflictError(
        `A listing can hold at most ${env.MAX_IMAGES_PER_PROPERTY} images (currently ${existing}).`,
      );
    }

    // Sequential on purpose: sharp is CPU-bound, and processing 15 images in
    // parallel would monopolise the libuv thread pool and stall every other
    // request on this instance. A queue/worker is the next step at real volume.
    const processed = [];
    for (const file of files) {
      processed.push(await processAndStore(file.buffer, propertyId));
    }

    const images = await propertyRepository.insertImages(
      propertyId,
      processed.map((image) => ({
        storageKey: image.storageKey,
        url: image.url,
        thumbnailUrl: image.thumbnailUrl,
        altText: null,
        width: image.width,
        height: image.height,
        sizeBytes: image.sizeBytes,
      })),
    );

    await this.invalidate(propertyId);
    return images;
  },

  async removeImage(propertyId: string, ownerId: string, imageId: string): Promise<void> {
    await this.assertOwnership(propertyId, ownerId);

    const storageKey = await propertyRepository.deleteImage(propertyId, imageId);
    if (!storageKey) throw new NotFoundError('Image');

    // The database row is the source of truth; an orphaned blob is a cleanup
    // job, whereas a dangling row would be a broken image on the page.
    void removeStoredImage(storageKey).catch((error: unknown) => {
      logger.warn({ err: error, storageKey }, 'Failed to remove stored image');
    });

    await this.invalidate(propertyId);
  },

  async reorderImages(
    propertyId: string,
    ownerId: string,
    imageIds: string[],
  ): Promise<PropertyImage[]> {
    await this.assertOwnership(propertyId, ownerId);

    const current = await propertyRepository.listImages(propertyId);
    const currentIds = new Set(current.map((image) => image.id));

    if (imageIds.length !== current.length || imageIds.some((id) => !currentIds.has(id))) {
      throw new BadRequestError(
        'The supplied image ids must be exactly the images currently on this listing.',
      );
    }

    await propertyRepository.reorderImages(propertyId, imageIds);
    await this.invalidate(propertyId);
    return propertyRepository.listImages(propertyId);
  },

  // ─── Reference data ───────────────────────────────────────────────────────

  async listCities() {
    return cached('cities:all', CITIES_CACHE_TTL_SECONDS, async () => {
      const rows = await propertyRepository.listCities();
      return rows.map((row) => ({
        id: row.city_id,
        name: row.city_name,
        slug: row.city_slug,
        state: row.state,
        listingCount: row.total_listings,
      }));
    });
  },

  async suggest(term: string, limit: number) {
    return propertyRepository.suggest(term, limit);
  },

  async listPublishedSlugs(limit: number, offset: number) {
    return propertyRepository.listPublishedSlugs(limit, offset);
  },

  // ─── Internals ────────────────────────────────────────────────────────────

  /**
   * Ownership handling, in exactly one place.
   *
   * Every mutating path funnels through here, which is what stops an IDOR from
   * creeping in via a forgotten check on a new endpoint. It deliberately does
   * *not* 404-mask: the caller is authenticated, and telling them "not yours"
   * is more useful than pretending the listing does not exist. Admins bypass
   * the check via `requireRole`-protected moderation routes, not via this path.
   */
  async assertOwnership(propertyId: string, ownerId: string): Promise<void> {
    const record = await propertyRepository.findOwnership(propertyId);
    if (!record) throw new NotFoundError('Property');
    if (record.owner_id !== ownerId) {
      throw new ForbiddenError('You can only modify your own listings.');
    }
  },

  async invalidate(propertyId: string): Promise<void> {
    await cache.delete(`similar:${propertyId}:`, { prefix: true });
  },

  toDetail(row: PropertyDetailRow, images: PropertyImage[], viewerId?: string): PropertyDetail {
    const isOwner = Boolean(viewerId) && row.owner_id === viewerId;

    return {
      ...toPropertySummary(row),
      description: row.description,
      status: row.status,
      deposit: row.deposit == null ? null : Number(row.deposit),
      maintenanceMonthly: row.maintenance_monthly == null ? null : Number(row.maintenance_monthly),
      isNegotiable: row.is_negotiable,
      balconies: row.balconies,
      carpetAreaSqft: row.carpet_area_sqft,
      floorNumber: row.floor_number,
      totalFloors: row.total_floors,
      ageYears: row.age_years,
      availableFrom: row.available_from ? row.available_from.toISOString().slice(0, 10) : null,
      amenities: row.amenities ?? [],
      addressLine: row.address_line,
      pincode: row.pincode,
      latitude: row.latitude == null ? null : Number(row.latitude),
      longitude: row.longitude == null ? null : Number(row.longitude),
      viewsCount: row.views_count,
      leadsCount: row.leads_count,
      images,
      owner: {
        id: row.owner_id,
        fullName: row.owner_full_name,
        // Contact numbers are withheld from anonymous traffic: publishing them
        // openly is exactly how listing sites get scraped into call lists.
        // Signed-in users reach the owner through the lead endpoint instead.
        phone: isOwner ? row.owner_phone : null,
        memberSince: row.owner_created_at.toISOString(),
      },
      isOwner,
      updatedAt: row.updated_at.toISOString(),
    };
  },
};
