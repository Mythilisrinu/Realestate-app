import { Router } from 'express';
import { z } from 'zod';
import { authenticate, optionalAuth } from '../../middleware/authenticate.js';
import { uploadLimiter, writeLimiter } from '../../middleware/rate-limit.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../shared/http.js';
import { uploadPropertyImages } from '../uploads/upload.middleware.js';
import { propertyController } from './property.controller.js';
import {
  createPropertySchema,
  myPropertiesSchema,
  reorderImagesSchema,
  searchPropertiesSchema,
  similarPropertiesSchema,
  slugParam,
  suggestSchema,
  updatePropertySchema,
  uuidParam,
} from './property.schema.js';

export const propertyRouter: Router = Router();

/**
 * Route ordering matters: `/mine` and `/cities` are literal segments that would
 * otherwise be swallowed by `/:slug`. Static paths are therefore registered
 * before any parameterised one.
 */

// ─── Public reads ───────────────────────────────────────────────────────────

propertyRouter.get(
  '/',
  validate({ query: searchPropertiesSchema }),
  asyncHandler(propertyController.search),
);

propertyRouter.get('/cities', asyncHandler(propertyController.cities));

propertyRouter.get(
  '/suggest',
  validate({ query: suggestSchema }),
  asyncHandler(propertyController.suggest),
);

propertyRouter.get(
  '/sitemap',
  validate({
    query: z.object({
      limit: z.coerce.number().int().min(1).max(5000).default(1000),
      offset: z.coerce.number().int().min(0).default(0),
    }),
  }),
  asyncHandler(propertyController.sitemap),
);

// ─── Owner dashboard (authenticated) ────────────────────────────────────────

propertyRouter.get(
  '/mine',
  authenticate,
  validate({ query: myPropertiesSchema }),
  asyncHandler(propertyController.listMine),
);

propertyRouter.get(
  '/mine/:id',
  authenticate,
  validate({ params: uuidParam }),
  asyncHandler(propertyController.getMineById),
);

// ─── Writes ─────────────────────────────────────────────────────────────────

propertyRouter.post(
  '/',
  authenticate,
  writeLimiter,
  validate({ body: createPropertySchema }),
  asyncHandler(propertyController.create),
);

propertyRouter.patch(
  '/:id',
  authenticate,
  writeLimiter,
  validate({ params: uuidParam, body: updatePropertySchema }),
  asyncHandler(propertyController.update),
);

propertyRouter.delete(
  '/:id',
  authenticate,
  writeLimiter,
  validate({ params: uuidParam }),
  asyncHandler(propertyController.remove),
);

// ─── Images ─────────────────────────────────────────────────────────────────

propertyRouter.post(
  '/:id/images',
  authenticate,
  uploadLimiter,
  validate({ params: uuidParam }),
  // multer runs after auth + param validation so unauthenticated or malformed
  // requests are rejected before a single byte is buffered into memory.
  uploadPropertyImages,
  asyncHandler(propertyController.uploadImages),
);

propertyRouter.patch(
  '/:id/images/order',
  authenticate,
  validate({ params: uuidParam, body: reorderImagesSchema }),
  asyncHandler(propertyController.reorderImages),
);

propertyRouter.delete(
  '/:id/images/:imageId',
  authenticate,
  validate({ params: uuidParam.extend({ imageId: z.string().uuid() }) }),
  asyncHandler(propertyController.deleteImage),
);

// ─── Parameterised public reads (registered last) ───────────────────────────

propertyRouter.get(
  '/:slug/similar',
  validate({ params: slugParam, query: similarPropertiesSchema }),
  asyncHandler(propertyController.similar),
);

propertyRouter.get(
  '/:slug',
  // Optional auth: the owner sees their own unpublished listing and their
  // contact number; everyone else gets the public projection.
  optionalAuth,
  validate({ params: slugParam }),
  asyncHandler(propertyController.detail),
);
