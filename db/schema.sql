-- KM Beauty Co booking database
CREATE TABLE IF NOT EXISTS artists (
  id   SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);
INSERT INTO artists (name) VALUES ('Kaunda'), ('Mambwe') ON CONFLICT (name) DO NOTHING;

-- Hours an artist has marked as unavailable (hour 3 = 03:00-04:00 ... hour 19 = 19:00-20:00)
CREATE TABLE IF NOT EXISTS artist_off (
  artist_id INT      NOT NULL REFERENCES artists(id),
  day       DATE     NOT NULL,
  hour      SMALLINT NOT NULL CHECK (hour BETWEEN 3 AND 19),
  PRIMARY KEY (artist_id, day, hour)
);

CREATE TABLE IF NOT EXISTS bookings (
  id            SERIAL PRIMARY KEY,
  ref           TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  phone         TEXT NOT NULL,
  email         TEXT NOT NULL,
  day           DATE NOT NULL,
  start_min     INT  NOT NULL,            -- minutes after midnight
  mode          TEXT NOT NULL CHECK (mode IN ('studio', 'house')),
  lat           DOUBLE PRECISION,
  lng           DOUBLE PRECISION,
  distance_km   NUMERIC(6,1),
  transport_fee INT  NOT NULL DEFAULT 0,
  makeup_total  INT  NOT NULL,
  deposit_total INT  NOT NULL,
  pay_now       INT  NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'cancelled', 'expired')),
  provider      TEXT,
  pay_phone     TEXT,
  payment_ref   TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at       TIMESTAMPTZ
);

-- One row per person being made up, with the artist and time they were given
CREATE TABLE IF NOT EXISTS booking_items (
  id         SERIAL PRIMARY KEY,
  booking_id INT  NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  service    TEXT NOT NULL CHECK (service IN ('std', 'lux', 'maid', 'ind')),
  artist_id  INT  NOT NULL REFERENCES artists(id),
  day        DATE NOT NULL,
  start_min  INT  NOT NULL,
  end_min    INT  NOT NULL
);
CREATE INDEX IF NOT EXISTS booking_items_day_idx ON booking_items (day);
CREATE INDEX IF NOT EXISTS bookings_day_idx ON bookings (day);

-- Email marketing consent (added later; safe to run again)
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS marketing_opt_in BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS marketing_opt_in_at TIMESTAMPTZ;

-- Artist logins and notification settings (added later; safe to run again)
ALTER TABLE artists ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE artists ADD COLUMN IF NOT EXISTS password_hash TEXT;
ALTER TABLE artists ADD COLUMN IF NOT EXISTS notify_new BOOLEAN NOT NULL DEFAULT true;      -- email when a booking is paid
ALTER TABLE artists ADD COLUMN IF NOT EXISTS notify_digest BOOLEAN NOT NULL DEFAULT true;   -- evening email with tomorrow's schedule
ALTER TABLE artists ADD COLUMN IF NOT EXISTS notify_soon BOOLEAN NOT NULL DEFAULT true;     -- email 2 hours before each appointment
CREATE UNIQUE INDEX IF NOT EXISTS artists_email_idx ON artists (lower(email));

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  artist_id  INT NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

-- Stops the same reminder going out twice
CREATE TABLE IF NOT EXISTS notifications_sent (
  kind      TEXT NOT NULL,
  ref       TEXT NOT NULL,          -- booking ref, or artist id + day for daily emails
  recipient TEXT NOT NULL,
  sent_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, ref, recipient)
);

-- Private notes the artists keep about a client (matched by the last 9 digits of their phone number)
CREATE TABLE IF NOT EXISTS client_notes (
  phone_key  TEXT PRIMARY KEY,
  note       TEXT NOT NULL DEFAULT '',
  updated_by INT REFERENCES artists(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
