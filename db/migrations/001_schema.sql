CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE facilities (id serial PRIMARY KEY, name text NOT NULL, tz text NOT NULL);
CREATE TABLE rooms (id serial PRIMARY KEY, facility_id int NOT NULL REFERENCES facilities, name text NOT NULL);
CREATE TABLE moderators (id serial PRIMARY KEY, name text NOT NULL);

CREATE TABLE bookings (
  id bigserial PRIMARY KEY,
  room_id int NOT NULL REFERENCES rooms,
  moderator_id int NOT NULL REFERENCES moderators,
  during tstzrange NOT NULL,
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'canceled')),
  idempotency_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- An empty range overlaps nothing, so it would slip past both exclusion
  -- constraints. An unbounded one would block a room forever.
  CHECK (NOT isempty(during) AND NOT lower_inf(during) AND NOT upper_inf(during)),
  -- WHERE status = 'confirmed' lets a canceled slot be booked again.
  EXCLUDE USING gist (room_id WITH =, during WITH &&) WHERE (status = 'confirmed'),
  EXCLUDE USING gist (moderator_id WITH =, during WITH &&) WHERE (status = 'confirmed')
);
