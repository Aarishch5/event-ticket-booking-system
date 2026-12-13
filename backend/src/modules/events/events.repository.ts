import type { PoolClient } from 'pg';

import { pool } from '../../db/pool.js';

import type { CreateEventInput, SearchEventsInput, UpdateEventInput } from './events.schema.js';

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

export async function saveEvent(id: string, data: UpdateEventInput) {
  const result = await pool.query<Event>(
    `UPDATE events
     SET event_code = COALESCE($2, event_code),
         name = COALESCE($3, name),
         venue = COALESCE($4, venue),
         category = COALESCE($5, category),
         starts_at = COALESCE($6, starts_at),
         ticket_price = COALESCE($7, ticket_price),
         updated_at = now()
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    [
      id,
      data.event_code,
      data.name,
      data.venue,
      data.category,
      data.starts_at,
      data.ticket_price,
    ],
  );

  return result.rows[0] ?? null;
}

export async function increaseSeats(id: string, seats: number) {
  const result = await pool.query<Event>(
    `UPDATE events
     SET total_seats = total_seats + $2,
         seats_available = seats_available + $2,
         updated_at = now()
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    [id, seats],
  );

  return result.rows[0] ?? null;
}

export async function lockEvent(client: PoolClient, id: string) {
  const result = await client.query<Event>(
    `SELECT * FROM events
     WHERE id = $1 AND deleted_at IS NULL
     FOR UPDATE`,
    [id],
  );

  return result.rows[0] ?? null;
}

export async function decreaseSeats(client: PoolClient, id: string, tickets: number) {
  await client.query(
    `UPDATE events
     SET seats_available = seats_available - $2,
         updated_at = now()
     WHERE id = $1`,
    [id, tickets],
  );
}

export async function softDeleteEvent(client: PoolClient, id: string) {
  await client.query(
    `UPDATE events
     SET deleted_at = now(),
         updated_at = now()
     WHERE id = $1 AND deleted_at IS NULL`,
    [id],
  );
}

export async function findEvents(filters: SearchEventsInput, offset: number) {
  const conditions = [
    'starts_at > now()',
    'deleted_at IS NULL',
  ];

  const values: (string | number | Date)[] = [];

  if (filters.name) {
    values.push(filters.name);
    conditions.push(`strpos(lower(name), lower($${values.length})) > 0`);
  }

  if (filters.venue) {
    values.push(filters.venue);
    conditions.push(`strpos(lower(venue), lower($${values.length})) > 0`);
  }

  if (filters.category) {
    values.push(filters.category);
    conditions.push(`lower(category) = lower($${values.length})`);
  }

  if (filters.date_from) {
    values.push(new Date(`${filters.date_from}T00:00:00Z`));
    conditions.push(`starts_at >= $${values.length}`);
  }

  if (filters.date_to) {
    const endDate = new Date(`${filters.date_to}T00:00:00Z`);
    endDate.setUTCDate(endDate.getUTCDate() + 1);

    values.push(endDate);
    conditions.push(`starts_at < $${values.length}`);
  }

  if (filters.min_price !== undefined) {
    values.push(filters.min_price);
    conditions.push(`ticket_price >= $${values.length}`);
  }

  if (filters.max_price !== undefined) {
    values.push(filters.max_price);
    conditions.push(`ticket_price <= $${values.length}`);
  }

  values.push(filters.limit, offset);

  const result = await pool.query<Event>(
    `SELECT * FROM events
     WHERE ${conditions.join(' AND ')}
     ORDER BY starts_at, id
     LIMIT $${values.length - 1}
     OFFSET $${values.length}`,
    values,
  );

  return result.rows;
}
