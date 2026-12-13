import { Router } from 'express';

import { authenticate, requireAdmin } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';

import { create, list, search, update } from './events.controller.js';
import { createEventSchema, updateEventSchema } from './events.schema.js';

export const eventRoutes = Router();

eventRoutes.post(
  '/',
  authenticate,
  requireAdmin,
  validate(createEventSchema),
  create,
);

eventRoutes.get(
  '/',
  authenticate,
  list,
);

eventRoutes.get(
  '/search',
  authenticate,
  search,
);

eventRoutes.put(
  '/:id',
  authenticate,
  requireAdmin,
  validate(updateEventSchema),
  update,
);
