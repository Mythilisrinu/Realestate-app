import type { Request, Response } from 'express';
import { requireUser } from '../../middleware/authenticate.js';
import { created, ok } from '../../shared/http.js';
import { leadService } from './lead.service.js';
import type { CreateLeadInput, ListLeadsInput } from './lead.schema.js';

export const leadController = {
  async create(req: Request<unknown, unknown, CreateLeadInput>, res: Response): Promise<void> {
    const user = requireUser(req);
    const lead = await leadService.create(user.id, req.body, {
      ip: req.ip,
      userAgent: req.header('user-agent'),
    });
    created(res, lead);
  },

  async list(
    req: Request<unknown, unknown, unknown, ListLeadsInput>,
    res: Response,
  ): Promise<void> {
    const user = requireUser(req);
    const result = await leadService.list(user.id, req.query);
    ok(res, result.items, { pageInfo: result.pageInfo });
  },

  async summary(req: Request, res: Response): Promise<void> {
    const user = requireUser(req);
    ok(res, await leadService.summary(user.id));
  },

  async updateStatus(
    req: Request<{ id: string }, unknown, { status: string }>,
    res: Response,
  ): Promise<void> {
    const user = requireUser(req);
    ok(res, await leadService.updateStatus(req.params.id, user.id, req.body.status));
  },
};
