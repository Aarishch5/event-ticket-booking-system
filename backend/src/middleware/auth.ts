import type { Request, Response, NextFunction } from 'express';

import { getConfig } from '../config/env.js';
import { AppError } from '../utils/app-error.js';
import { verifyToken, type TokenPayload } from '../utils/jwt.js';

declare module 'express-serve-static-core' {
  interface Request {
    user?: TokenPayload;
  }
}

export function authenticate(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const token = req.get('Authorization')
    ?.match(/^Bearer +(\S+)$/i)?.[1];

  if (!token) {
    throw new AppError(401, 'Authentication required');
  }

  const { jwtSecret } = getConfig();

  try {
    req.user = verifyToken(token, jwtSecret);
  } catch {
    throw new AppError(401, 'Invalid or expired token');
  }

  next();
}

export function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (!req.user) {
    throw new AppError(401, 'Authentication required');
  }

  if (req.user.role !== 'admin') {
    throw new AppError(403, 'Admin access required');
  }

  next();
}
