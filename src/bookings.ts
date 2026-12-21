import type { Db } from "./db";
import { bookingFailures } from "./metrics";
import { toFacilityTime } from "./time";

const EXCLUSION_VIOLATION = "23P01";

/**
 * The exclusion constraints alone guarantee that nothing is double booked. The row
 * locks only make requests for the same room or moderator queue in a fixed order,
 * room first. Without them, two inserts can each write a row and then wait for the
 * other, and Postgres takes a second (deadlock_timeout) to notice and abort one.
 */
const INSERT_BOOKING = `
  WITH room AS (SELECT id FROM rooms WHERE id = $1 FOR NO KEY UPDATE),
  moderator AS (
    SELECT id FROM moderators WHERE id = $2 AND EXISTS (SELECT 1 FROM room) FOR NO KEY UPDATE
  )
  INSERT INTO bookings (room_id, moderator_id, during, idempotency_key)
  SELECT room.id, moderator.id, tstzrange($3, $4), $5 FROM room, moderator
  ON CONFLICT (idempotency_key) DO UPDATE SET idempotency_key = EXCLUDED.idempotency_key
  RETURNING id, xmax = 0 AS inserted`; // xmax is 0 only for a newly inserted row

export interface BookingRequest {
  roomId: number;
  moderatorId: number;
  start: string;
  end: string;
}

interface BookingRow {
  id: string;
  room_id: number;
  moderator_id: number;
  starts_at: Date;
  ends_at: Date;
  status: string;
  created_at: Date;
  tz: string;
}

export type CreateResult =
  | { outcome: "created" | "replayed"; booking: ReturnType<typeof present> }
  | { outcome: "slot_taken" | "unknown_room_or_moderator" | "idempotency_key_reused" };

const SELECT_BOOKING = `
  SELECT b.id, b.room_id, b.moderator_id, lower(b.during) AS starts_at, upper(b.during) AS ends_at,
         b.status, b.created_at, f.tz
  FROM bookings b JOIN rooms r ON r.id = b.room_id JOIN facilities f ON f.id = r.facility_id`;

/** Times are stored and compared in UTC. Facility time is added only for display. */
function present(row: BookingRow) {
  return {
    id: row.id,
    roomId: row.room_id,
    moderatorId: row.moderator_id,
    status: row.status,
    start: row.starts_at.toISOString(),
    end: row.ends_at.toISOString(),
    timeZone: row.tz,
    startLocal: toFacilityTime(row.starts_at, row.tz),
    endLocal: toFacilityTime(row.ends_at, row.tz),
    createdAt: row.created_at.toISOString(),
  };
}

async function findById(db: Db, id: string): Promise<BookingRow | undefined> {
  const { rows } = await db.query<BookingRow>(`${SELECT_BOOKING} WHERE b.id = $1`, [id]);
  return rows[0];
}

/** A key may be repeated only for the same request. Anything else is a client bug. */
function replay(row: BookingRow, req: BookingRequest): CreateResult {
  const same =
    row.room_id === req.roomId &&
    row.moderator_id === req.moderatorId &&
    row.starts_at.getTime() === Date.parse(req.start) &&
    row.ends_at.getTime() === Date.parse(req.end);
  return same
    ? { outcome: "replayed", booking: present(row) }
    : { outcome: "idempotency_key_reused" };
}

async function insertOrReplay(db: Db, req: BookingRequest, key?: string): Promise<CreateResult> {
  try {
    const { rows } = await db.query<{ id: string; inserted: boolean }>(INSERT_BOOKING, [
      req.roomId,
      req.moderatorId,
      req.start,
      req.end,
      key ?? null,
    ]);
    const saved = rows[0];
    if (!saved) return { outcome: "unknown_room_or_moderator" }; // nothing to lock
    const booking = (await findById(db, saved.id))!;
    return saved.inserted
      ? { outcome: "created", booking: present(booking) }
      : replay(booking, req);
  } catch (e) {
    if ((e as { code?: string }).code === EXCLUSION_VIOLATION) return { outcome: "slot_taken" };
    throw e;
  }
}

export async function createBooking(
  db: Db,
  req: BookingRequest,
  key?: string,
): Promise<CreateResult> {
  try {
    const result = await insertOrReplay(db, req, key);
    if (result.outcome === "slot_taken") bookingFailures.add(1, { reason: "conflict" });
    return result;
  } catch (e) {
    bookingFailures.add(1, { reason: "error" });
    throw e;
  }
}

export async function getBooking(db: Db, id: string) {
  const row = await findById(db, id);
  return row && present(row);
}

/** Canceling twice is fine. The slot can be booked again straight away. */
export async function cancelBooking(db: Db, id: string) {
  await db.query("UPDATE bookings SET status = 'canceled' WHERE id = $1", [id]);
  return getBooking(db, id);
}

/**
 * Matches confirmed bookings that overlap the calendar day $2 in the zone given as SQL.
 * Postgres turns local midnight into an instant, so days of 23 or 25 hours are handled
 * correctly.
 */
const confirmedOnDay = (zone: string) => `
  b.status = 'confirmed'
  AND b.during && tstzrange($2::date::timestamp AT TIME ZONE ${zone},
                            ($2::date + 1)::timestamp AT TIME ZONE ${zone})`;

/** One day at a facility, in the facility's own zone. */
export async function getSchedule(db: Db, facilityId: number, date: string) {
  const { rows } = await db.query<BookingRow>(
    `${SELECT_BOOKING}
     WHERE f.id = $1 AND ${confirmedOnDay("f.tz")}
     ORDER BY lower(b.during), b.room_id`,
    [facilityId, date],
  );
  return rows.map(present);
}

/** One day for a moderator at every facility. The caller picks the zone of the day. */
export async function getModeratorSchedule(db: Db, moderatorId: number, date: string, tz: string) {
  const { rows } = await db.query<BookingRow>(
    `${SELECT_BOOKING}
     WHERE b.moderator_id = $1 AND ${confirmedOnDay("$3::text")}
     ORDER BY lower(b.during)`,
    [moderatorId, date, tz],
  );
  return rows.map(present);
}
