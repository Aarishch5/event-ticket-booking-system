import type { Request, Response } from 'express';

import { registerUser, loginUser } from './auth.service.js';

export async function register(req: Request, res: Response) {
  const result = await registerUser(req.body);

  res.status(201).json(result);
}

export async function login(req: Request, res: Response) {
  const result = await loginUser(req.body);

  res.json(result);
}
