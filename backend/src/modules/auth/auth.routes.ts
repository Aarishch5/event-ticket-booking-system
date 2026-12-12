import { Router } from 'express';

import { validate } from '../../middleware/validate.js';
import { register } from './auth.controller.js';
import { registerSchema } from './auth.schema.js';

export const authRoutes = Router();

authRoutes.post(
  '/register',
  validate(registerSchema),
  register,
);
