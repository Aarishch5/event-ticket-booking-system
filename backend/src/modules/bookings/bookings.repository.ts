import type { PoolClient } from 'pg';

import { pool } from '../../db/pool.js';

interface Booking {
  id: string;
  user_id: string;
  event_id: string;
  tickets: number;

  unit_price: string;
  total_price: string;

  status: 'confirmed' | 'cancelled';
  booked_at: Date;
  cancelled_at: Date | null;
}

interface UserBooking extends Booking {
  event_code: string;
  event_name: string;
  venue: string;
  category: string;
  starts_at: Date;
}

export async function findUserBookings(userId: string) {
  const result = await pool.query<UserBooking>(
    `SELECT b.*, e.event_code, e.name AS event_name,
            e.venue, e.category, e.starts_at
     FROM bookings b
     JOIN events e ON e.id = b.event_id
     WHERE b.user_id = $1
     ORDER BY b.booked_at DESC, b.id DESC`,
    [userId],
  );

  return result.rows;
}

export async function insertBooking(
  client: PoolClient,
  userId: string,
  eventId: string,
  tickets: number,
  price: string,
) {
  const result = await client.query<Booking>(
    `INSERT INTO bookings (user_id, event_id, tickets, unit_price, total_price)
     VALUES ($1, $2, $3::integer, $4::numeric, $4 * $3)
     RETURNING *`,
    [userId, eventId, tickets, price],
  );

  return result.rows[0];
}

export async function hasConfirmedBookings(client: PoolClient, eventId: string) {
  const result = await client.query(
    `SELECT id FROM bookings
     WHERE event_id = $1 AND status = 'confirmed'
     LIMIT 1`,
    [eventId],
  );

  return result.rows.length > 0;
}

export async function findBooking(client: PoolClient, id: string, userId: string) {
  const result = await client.query<Booking>(
    'SELECT * FROM bookings WHERE id = $1 AND user_id = $2',
    [id, userId],
  );

  return result.rows[0] ?? null;
}

export async function markCancelled(client: PoolClient, id: string, userId: string) {
  const result = await client.query<Booking>(
    `UPDATE bookings
     SET status = 'cancelled', cancelled_at = now()
     WHERE id = $1 AND user_id = $2 AND status = 'confirmed'
     RETURNING *`,
    [id, userId],
  );

  return result.rows[0] ?? null;
}
