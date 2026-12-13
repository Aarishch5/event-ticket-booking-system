import { Router } from 'express';

import { authenticate } from '../../middleware/auth.js';

import { list } from './bookings.controller.js';

export const bookingRoutes = Router();

bookingRoutes.get(
  '/me',
  authenticate,
  list,
);
