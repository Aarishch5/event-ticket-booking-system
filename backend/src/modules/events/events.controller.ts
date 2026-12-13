import type { Request, Response } from 'express';

import {
  createEvent,
  getEvents,
  updateEvent,
  addEventSeats,
  deleteEvent,
} from './events.service.js';

import { listEventsSchema, searchEventsSchema, eventParamsSchema } from './events.schema.js';

export async function create(req: Request, res: Response) {
  const event = await createEvent(req.body, req.user!.user_id);

  res.status(201).json(event);
}

export async function list(req: Request, res: Response) {
  const { page, limit } = listEventsSchema.parse(req.query);

  const events = await getEvents({ page, limit });

  res.json({
    events,
    page,
    limit,
  });
}

export async function search(req: Request, res: Response) {
  const filters = searchEventsSchema.parse(req.query);

  const events = await getEvents(filters);

  res.json({
    events,
    page: filters.page,
    limit: filters.limit,
  });
}

export async function update(req: Request, res: Response) {
  const { id } = eventParamsSchema.parse(req.params);

  const event = await updateEvent(id, req.body);

  res.json(event);
}

export async function addSeats(req: Request, res: Response) {
  const { id } = eventParamsSchema.parse(req.params);

  const event = await addEventSeats(id, req.body.seats);

  res.json(event);
}

export async function remove(req: Request, res: Response) {
  const { id } = eventParamsSchema.parse(req.params);

  await deleteEvent(id);

  res.json({ message: 'Event deleted successfully' });
}
