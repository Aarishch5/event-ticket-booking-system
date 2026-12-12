import { pool } from '../../db/pool.js';

import type { CreateEventInput } from './events.schema.js';

interface Event {
  id: string;
  event_code: string;
  name: string;
  venue: string;
  category: string;
  starts_at: Date;

  ticket_price: string;
  total_seats: number;
  seats_available: number;

  created_by: string;

  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
}

export async function insertEvent(data: CreateEventInput, userId: string) {
  const result = await pool.query<Event>(
    `INSERT INTO events (
       event_code, name, venue, category, starts_at,
       ticket_price, total_seats, seats_available, created_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8)
     ON CONFLICT (lower(event_code)) DO NOTHING
     RETURNING *`,
    [
      data.event_code,
      data.name,
      data.venue,
      data.category,
      data.starts_at,
      data.ticket_price,
      data.total_seats,
      userId,
    ],
  );

  return result.rows[0] ?? null;
}

export async function findUpcomingEvents(limit: number, offset: number) {
  const result = await pool.query<Event>(
    `SELECT * FROM events
     WHERE starts_at > now()
       AND deleted_at IS NULL
     ORDER BY starts_at, id
     LIMIT $1
     OFFSET $2`,
    [limit, offset],
  );

  return result.rows;
}
