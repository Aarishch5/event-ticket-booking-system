import { AppError } from '../../utils/app-error.js';

import { insertEvent, findEvents } from './events.repository.js';
import type { CreateEventInput, SearchEventsInput } from './events.schema.js';

export async function createEvent(data: CreateEventInput, userId: string) {
  const event = await insertEvent(data, userId);

  if (!event) {
    throw new AppError(409, 'Event code is already in use');
  }

  return event;
}

export async function getEvents(filters: SearchEventsInput) {
  const offset = (filters.page - 1) * filters.limit;

  return findEvents(filters, offset);
}
