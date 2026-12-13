CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  user_id UUID NOT NULL REFERENCES users(id),
  event_id UUID NOT NULL REFERENCES events(id),
  tickets INTEGER NOT NULL,

  unit_price NUMERIC(12, 2) NOT NULL,
  total_price NUMERIC(14, 2) NOT NULL,

  status VARCHAR(20) NOT NULL DEFAULT 'confirmed',
  booked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_at TIMESTAMPTZ,

  CONSTRAINT bookings_tickets_check CHECK (tickets >= 1),

  CONSTRAINT bookings_price_check CHECK (
    unit_price >= 0
    AND total_price = unit_price * tickets
  ),

  CONSTRAINT bookings_status_check CHECK (status IN ('confirmed', 'cancelled')),

  CONSTRAINT bookings_cancellation_check CHECK (
    (status = 'confirmed' AND cancelled_at IS NULL)
    OR (status = 'cancelled' AND cancelled_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS bookings_user_date_idx
  ON bookings (user_id, booked_at DESC);

CREATE INDEX IF NOT EXISTS bookings_event_idx ON bookings (event_id);
