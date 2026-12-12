import { AppError } from '../../utils/app-error.js';

import { insertEvent, findUpcomingEvents } from './events.repository.js';
import type { CreateEventInput } from './events.schema.js';

export async function createEvent(data: CreateEventInput, userId: string) {
  const event = await insertEvent(data, userId);

  if (!event) {
    throw new AppError(409, 'Event code is already in use');
  }

  return event;
}

export async function listEvents(page: number, limit: number) {
  const offset = (page - 1) * limit;

  return findUpcomingEvents(limit, offset);
}
