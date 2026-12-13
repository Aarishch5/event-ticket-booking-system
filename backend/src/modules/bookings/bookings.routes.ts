import { Router } from 'express';

import { authenticate } from '../../middleware/auth.js';

import { list, cancel } from './bookings.controller.js';

export const bookingRoutes = Router();

bookingRoutes.get(
  '/me',
  authenticate,
  list,
);

bookingRoutes.post(
  '/:id/cancel',
  authenticate,
  cancel,
);
