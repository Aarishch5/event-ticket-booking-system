import type { Request, Response } from 'express';

import { createEvent, listEvents } from './events.service.js';
import { listEventsSchema } from './events.schema.js';

export async function create(req: Request, res: Response) {
  const event = await createEvent(req.body, req.user!.user_id);

  res.status(201).json(event);
}

export async function list(req: Request, res: Response) {
  const { page, limit } = listEventsSchema.parse(req.query);

  const events = await listEvents(page, limit);

  res.json({
    events,
    page,
    limit,
  });
}
