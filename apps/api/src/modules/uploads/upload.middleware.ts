import multer from 'multer';
import { env } from '../../config/env.js';
import { AppError } from '../../shared/errors.js';
import { ACCEPTED_MIME_TYPES } from './image-processor.js';

/**
 * Multipart intake for property photos.
 *
 * Memory storage is the right call here specifically because every file is
 * immediately re-encoded by sharp and then handed to the storage provider —
 * writing a temp file first would only add I/O and a cleanup path. The size and
 * count limits below are what keep "in memory" bounded: at most
 * MAX_IMAGES_PER_PROPERTY × MAX_UPLOAD_SIZE_MB per request.
 *
 * The mimetype filter is an early, cheap rejection — the authoritative check is
 * sharp's container sniffing in image-processor.ts, because a Content-Type
 * header is client-supplied and trivially forged.
 */
export const uploadPropertyImages = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.MAX_UPLOAD_SIZE_MB * 1024 * 1024,
    files: env.MAX_IMAGES_PER_PROPERTY,
    fields: 5,
    parts: env.MAX_IMAGES_PER_PROPERTY + 5,
  },
  fileFilter: (_req, file, callback) => {
    if (!ACCEPTED_MIME_TYPES.has(file.mimetype)) {
      callback(
        new AppError(
          415,
          'UNSUPPORTED_MEDIA_TYPE',
          `Unsupported image type "${file.mimetype}". Use JPEG, PNG or WebP.`,
        ),
      );
      return;
    }
    callback(null, true);
  },
}).array('images', env.MAX_IMAGES_PER_PROPERTY);
