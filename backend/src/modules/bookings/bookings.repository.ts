import type { PoolClient } from 'pg';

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
