CREATE TABLE IF NOT EXISTS events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  event_code VARCHAR(50) NOT NULL,
  name VARCHAR(200) NOT NULL,
  venue VARCHAR(255) NOT NULL,
  category VARCHAR(100) NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,

  ticket_price NUMERIC(12, 2) NOT NULL,
  total_seats INTEGER NOT NULL,
  seats_available INTEGER NOT NULL,

  created_by UUID NOT NULL REFERENCES users(id),

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,

  CONSTRAINT events_price_check
    CHECK (ticket_price >= 0),

  CONSTRAINT events_capacity_check
    CHECK (total_seats >= 0),

  CONSTRAINT events_available_seats_check CHECK (
    seats_available >= 0
    AND seats_available <= total_seats
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS events_code_unique
  ON events (lower(event_code));

CREATE INDEX IF NOT EXISTS events_upcoming_idx
  ON events (starts_at)
  WHERE deleted_at IS NULL;
