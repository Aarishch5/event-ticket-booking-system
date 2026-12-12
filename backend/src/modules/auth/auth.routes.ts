import { Router } from 'express';

import { validate } from '../../middleware/validate.js';
import { register, login } from './auth.controller.js';
import { registerSchema, loginSchema } from './auth.schema.js';

export const authRoutes = Router();

authRoutes.post(
  '/register',
  validate(registerSchema),
  register,
);

authRoutes.post(
  '/login',
  validate(loginSchema),
  login,
);
