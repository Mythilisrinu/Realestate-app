import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { leadLimiter } from '../../middleware/rate-limit.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../shared/http.js';
import { uuidParam } from '../properties/property.schema.js';
import { leadController } from './lead.controller.js';
import { createLeadSchema, listLeadsSchema, updateLeadStatusSchema } from './lead.schema.js';

export const leadRouter: Router = Router();

// Every lead route requires authentication: an anonymous inquiry endpoint is an
// open relay to property owners' inboxes.
leadRouter.use(authenticate);

leadRouter.post(
  '/',
  leadLimiter,
  validate({ body: createLeadSchema }),
  asyncHandler(leadController.create),
);

leadRouter.get('/', validate({ query: listLeadsSchema }), asyncHandler(leadController.list));

leadRouter.get('/summary', asyncHandler(leadController.summary));

leadRouter.patch(
  '/:id/status',
  validate({ params: uuidParam, body: updateLeadStatusSchema }),
  asyncHandler(leadController.updateStatus),
);
