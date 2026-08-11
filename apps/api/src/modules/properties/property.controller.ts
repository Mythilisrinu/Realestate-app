import type { Request, Response } from 'express';
import { requireUser } from '../../middleware/authenticate.js';
import { created, noContent, ok } from '../../shared/http.js';
import { propertyService } from './property.service.js';
import type {
  CreatePropertyInput,
  MyPropertiesInput,
  SearchPropertiesInput,
  UpdatePropertyInput,
} from './property.schema.js';

/**
 * Controllers stay thin on purpose: unwrap the (already validated) request,
 * call one service method, choose a status code. No business rules live here,
 * which is what lets the service be unit-tested without Express.
 */
export const propertyController = {
  async search(
    req: Request<unknown, unknown, unknown, SearchPropertiesInput>,
    res: Response,
  ): Promise<void> {
    const result = await propertyService.search(req.query);
    // Search results are safe to cache briefly at the CDN/edge; `stale-while-
    // revalidate` keeps the p99 flat during a cache refresh.
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    ok(res, result.items, {
      pageInfo: result.pageInfo,
      ...(result.total ? { total: result.total } : {}),
    });
  },

  async detail(req: Request<{ slug: string }>, res: Response): Promise<void> {
    const property = await propertyService.getBySlug(req.params.slug, req.user?.id);
    // Personalised fields (isOwner, owner.phone) make this response
    // user-specific, so it must never land in a shared cache.
    res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
    ok(res, property);
  },

  async similar(
    req: Request<{ slug: string }, unknown, unknown, { limit: number }>,
    res: Response,
  ): Promise<void> {
    const items = await propertyService.getSimilar(req.params.slug, req.query.limit);
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
    ok(res, items);
  },

  async listMine(
    req: Request<unknown, unknown, unknown, MyPropertiesInput>,
    res: Response,
  ): Promise<void> {
    const user = requireUser(req);
    const result = await propertyService.listMine(user.id, req.query);
    ok(res, result.items, { pageInfo: result.pageInfo });
  },

  async getMineById(req: Request<{ id: string }>, res: Response): Promise<void> {
    const user = requireUser(req);
    ok(res, await propertyService.getById(req.params.id, user.id));
  },

  async create(req: Request<unknown, unknown, CreatePropertyInput>, res: Response): Promise<void> {
    const user = requireUser(req);
    created(res, await propertyService.create(user.id, req.body));
  },

  async update(
    req: Request<{ id: string }, unknown, UpdatePropertyInput>,
    res: Response,
  ): Promise<void> {
    const user = requireUser(req);
    ok(res, await propertyService.update(req.params.id, user.id, req.body));
  },

  async remove(req: Request<{ id: string }>, res: Response): Promise<void> {
    const user = requireUser(req);
    await propertyService.archive(req.params.id, user.id);
    noContent(res);
  },

  async uploadImages(req: Request<{ id: string }>, res: Response): Promise<void> {
    const user = requireUser(req);
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    created(res, await propertyService.addImages(req.params.id, user.id, files));
  },

  async deleteImage(req: Request<{ id: string; imageId: string }>, res: Response): Promise<void> {
    const user = requireUser(req);
    await propertyService.removeImage(req.params.id, user.id, req.params.imageId);
    noContent(res);
  },

  async reorderImages(
    req: Request<{ id: string }, unknown, { imageIds: string[] }>,
    res: Response,
  ): Promise<void> {
    const user = requireUser(req);
    ok(res, await propertyService.reorderImages(req.params.id, user.id, req.body.imageIds));
  },

  async cities(_req: Request, res: Response): Promise<void> {
    res.setHeader('Cache-Control', 'public, max-age=600, stale-while-revalidate=3600');
    ok(res, await propertyService.listCities());
  },

  async suggest(
    req: Request<unknown, unknown, unknown, { q: string; limit: number }>,
    res: Response,
  ): Promise<void> {
    res.setHeader('Cache-Control', 'public, max-age=120');
    ok(res, await propertyService.suggest(req.query.q, req.query.limit));
  },

  async sitemap(
    req: Request<unknown, unknown, unknown, { limit: number; offset: number }>,
    res: Response,
  ): Promise<void> {
    const rows = await propertyService.listPublishedSlugs(req.query.limit, req.query.offset);
    ok(
      res,
      rows.map((row) => ({ slug: row.slug, updatedAt: row.updated_at.toISOString() })),
    );
  },
};
