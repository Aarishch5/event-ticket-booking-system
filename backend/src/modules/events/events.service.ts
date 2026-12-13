import { DatabaseError } from 'pg';

import { AppError } from '../../utils/app-error.js';

import {
  insertEvent,
  findEvents,
  saveEvent,
  increaseSeats,
  softDeleteEvent,
} from './events.repository.js';

import type { CreateEventInput, SearchEventsInput, UpdateEventInput } from './events.schema.js';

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

export async function deleteEvent(id: string) {
  const event = await softDeleteEvent(id);

  if (!event) {
    throw new AppError(404, 'Event not found');
  }
}

export async function updateEvent(id: string, data: UpdateEventInput) {
  try {
    const event = await saveEvent(id, data);

    if (!event) {
      throw new AppError(404, 'Event not found');
    }

    return event;
  } catch (error) {
    if (
      error instanceof DatabaseError &&
      error.code === '23505' &&
      error.constraint === 'events_code_unique'
    ) {
      throw new AppError(409, 'Event code is already in use');
    }

    throw error;
  }
}

export async function addEventSeats(id: string, seats: number) {
  try {
    const event = await increaseSeats(id, seats);

    if (!event) {
      throw new AppError(404, 'Event not found');
    }

    return event;
  } catch (error) {
    if (error instanceof DatabaseError && error.code === '22003') {
      throw new AppError(400, 'Seat count exceeds the supported limit');
    }

    throw error;
  }
}
