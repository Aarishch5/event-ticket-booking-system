import { Router } from 'express';

import { authenticate, requireAdmin } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';

import { create, list } from './events.controller.js';
import { createEventSchema } from './events.schema.js';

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
