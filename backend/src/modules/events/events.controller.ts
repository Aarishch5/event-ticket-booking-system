import type { Request, Response } from 'express';

import { createEvent } from './events.service.js';

export async function create(req: Request, res: Response) {
  const event = await createEvent(req.body, req.user!.user_id);

  res.status(201).json(event);
}
