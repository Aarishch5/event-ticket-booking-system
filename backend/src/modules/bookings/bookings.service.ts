import { DatabaseError } from 'pg';

import { pool } from '../../db/pool.js';
import { AppError } from '../../utils/app-error.js';
import { lockEvent, decreaseSeats } from '../events/events.repository.js';
import { insertBooking, findUserBookings } from './bookings.repository.js';

export async function getUserBookings(userId: string) {
  return findUserBookings(userId);
}

export async function bookEvent(eventId: string, userId: string, tickets: number) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const event = await lockEvent(client, eventId);

    if (!event) {
      throw new AppError(404, 'Event not found');
    }

    if (event.starts_at.getTime() <= Date.now()) {
      throw new AppError(409, 'Event has already started');
    }

    if (tickets > event.seats_available) {
      throw new AppError(409, 'Not enough seats available');
    }

    await decreaseSeats(client, eventId, tickets);

    const booking = await insertBooking(client, userId, eventId, tickets, event.ticket_price);

    await client.query('COMMIT');

    return booking;
  } catch (error) {
    await client.query('ROLLBACK');

    if (error instanceof DatabaseError && error.code === '22003') {
      throw new AppError(400, 'Booking total exceeds the supported limit');
    }

    throw error;
  } finally {
    client.release();
  }
}
