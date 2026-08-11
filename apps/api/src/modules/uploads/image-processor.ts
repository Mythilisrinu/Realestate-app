import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { BadRequestError } from '../../shared/errors.js';
import { storage } from './storage.js';

/**
 * Every uploaded byte is decoded and **re-encoded** before it is stored.
 *
 * That single decision closes most of the attack surface an image upload
 * normally opens: polyglot files (a valid JPEG that is also a valid HTML or PHP
 * payload) do not survive a re-encode, EXIF is dropped along with any embedded
 * GPS coordinates of the seller's home, and a "10 KB" zip-bomb PNG that expands
 * to 40k×40k pixels is rejected by the dimension guard instead of exhausting
 * memory.
 *
 * Two derivatives are produced per upload — a display image capped at 1600px
 * and a 400px card thumbnail — because search results render 24 cards at a time
 * and must not download 24 full-resolution photos.
 */

/** `sharp` publishes its types via `export =`, so derive rather than reference. */
type ImageMetadata = Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>;

const MAX_DIMENSION = 20_000;
const DISPLAY_WIDTH = 1600;
const THUMBNAIL_WIDTH = 400;

export const ACCEPTED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export interface ProcessedImage {
  storageKey: string;
  url: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export async function processAndStore(buffer: Buffer, propertyId: string): Promise<ProcessedImage> {
  // `sharp` sniffs the real container; the client's Content-Type is a hint, not
  // evidence, so it is never trusted for this decision.
  const source = sharp(buffer, { failOn: 'truncated', limitInputPixels: 100_000_000 });

  let metadata: ImageMetadata;
  try {
    metadata = await source.metadata();
  } catch {
    throw new BadRequestError('The uploaded file is not a readable image.');
  }

  if (!metadata.format || !['jpeg', 'png', 'webp'].includes(metadata.format)) {
    throw new BadRequestError('Only JPEG, PNG and WebP images are supported.');
  }
  if (!metadata.width || !metadata.height) {
    throw new BadRequestError('The uploaded image has no readable dimensions.');
  }
  if (metadata.width > MAX_DIMENSION || metadata.height > MAX_DIMENSION) {
    throw new BadRequestError('The uploaded image resolution is too large.');
  }

  const key = `properties/${propertyId}/${randomUUID()}`;

  // WebP for both derivatives: ~30% smaller than equivalent JPEG at the same
  // perceptual quality, and universally supported by current browsers.
  const [display, thumbnail] = await Promise.all([
    sharp(buffer)
      .rotate() // bake in the EXIF orientation before the metadata is discarded
      .resize({ width: DISPLAY_WIDTH, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true }),
    sharp(buffer)
      .rotate()
      .resize({ width: THUMBNAIL_WIDTH, withoutEnlargement: true })
      .webp({ quality: 70 })
      .toBuffer({ resolveWithObject: true }),
  ]);

  const [stored] = await Promise.all([
    storage.save(`${key}.webp`, display.data, 'image/webp'),
    storage.save(`${key}-thumb.webp`, thumbnail.data, 'image/webp'),
  ]);

  return {
    storageKey: `${key}.webp`,
    url: stored.url,
    thumbnailUrl: storage.publicUrl(`${key}-thumb.webp`),
    width: display.info.width,
    height: display.info.height,
    sizeBytes: display.info.size,
  };
}

/** Removes both derivatives for a stored key. */
export async function removeStoredImage(storageKey: string): Promise<void> {
  await Promise.all([
    storage.delete(storageKey),
    storage.delete(storageKey.replace(/\.webp$/, '-thumb.webp')),
  ]);
}
