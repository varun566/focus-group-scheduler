import type { Pool } from "pg";

// Synthetic data. Every facility has a different time zone. Phoenix and Honolulu
// never change their clocks, and London changes on different dates than the US.
export const FACILITIES = [
  { name: "Harbor Point Research", tz: "America/New_York" },
  { name: "Lakeshore Insights", tz: "America/Chicago" },
  { name: "Front Range Studio", tz: "America/Denver" },
  { name: "Saguaro Focus Center", tz: "America/Phoenix" },
  { name: "Pacific View Rooms", tz: "America/Los_Angeles" },
  { name: "Northern Light Research", tz: "America/Anchorage" },
  { name: "Diamond Head Panels", tz: "Pacific/Honolulu" },
  { name: "Thameside Viewing", tz: "Europe/London" },
];
export const ROOMS_PER_FACILITY = 4;
export const MODERATOR_COUNT = 40;

/** Inserts facilities, rooms and moderators with fixed ids. Safe to run again. */
export async function seed(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const [i, f] of FACILITIES.entries()) {
      await client.query(
        "INSERT INTO facilities (id, name, tz) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING",
        [i + 1, f.name, f.tz],
      );
    }
    // Rooms 1-4 belong to facility 1, rooms 5-8 to facility 2, and so on.
    await client.query(
      `INSERT INTO rooms (id, facility_id, name)
       SELECT n, 1 + (n - 1) / $1::int, 'Room ' || (1 + (n - 1) % $1::int)
       FROM generate_series(1, $1::int * $2::int) n
       ON CONFLICT (id) DO NOTHING`,
      [ROOMS_PER_FACILITY, FACILITIES.length],
    );
    await client.query(
      `INSERT INTO moderators (id, name)
       SELECT n, 'Moderator ' || n FROM generate_series(1, $1::int) n
       ON CONFLICT (id) DO NOTHING`,
      [MODERATOR_COUNT],
    );
    // Explicit ids do not advance the sequences, so move them past the seed rows.
    for (const table of ["facilities", "rooms", "moderators"]) {
      await client.query(
        `SELECT setval(pg_get_serial_sequence('${table}', 'id'), (SELECT max(id) FROM ${table}))`,
      );
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
