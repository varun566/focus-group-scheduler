import { describe, expect, it } from "vitest";
import { createPool } from "../../src/db";
import { migrate } from "../../src/migrate";
import { seed } from "../../src/seed";
import { createEmptyDatabase, dropTestDatabase } from "../test-database";
import { useTransaction } from "../transaction";

const db = useTransaction();

function insert(room: number, moderator: number, start: string, end: string) {
  return db.query<{ id: string }>(
    `INSERT INTO bookings (room_id, moderator_id, during)
     VALUES ($1, $2, tstzrange($3, $4)) RETURNING id`,
    [room, moderator, start, end],
  );
}
const at = (time: string) => `2026-12-01T${time}:00Z`;

describe("exclusion constraints", () => {
  it("rejects an overlapping booking in the same room", async () => {
    await insert(1, 1, at("09:00"), at("10:00"));
    await expect(insert(1, 2, at("09:30"), at("10:30"))).rejects.toMatchObject({
      code: "23P01",
      constraint: "bookings_room_id_during_excl",
    });
  });

  it("rejects an overlapping booking for the same moderator in another room", async () => {
    await insert(1, 1, at("09:00"), at("10:00"));
    await expect(insert(2, 1, at("09:59"), at("11:00"))).rejects.toMatchObject({
      code: "23P01",
      constraint: "bookings_moderator_id_during_excl",
    });
  });

  it("compares instants, not wall clock text", async () => {
    await insert(1, 1, "2026-12-01T09:00:00-05:00", "2026-12-01T10:00:00-05:00");
    await expect(insert(1, 2, at("14:30"), at("15:30"))).rejects.toMatchObject({ code: "23P01" });
  });

  it("allows back-to-back bookings", async () => {
    await insert(1, 1, at("09:00"), at("10:00"));
    await expect(insert(1, 1, at("10:00"), at("11:00"))).resolves.toBeDefined();
  });

  it("allows the same time in another room with another moderator", async () => {
    await insert(1, 1, at("09:00"), at("10:00"));
    await expect(insert(2, 2, at("09:00"), at("10:00"))).resolves.toBeDefined();
  });

  it("lets a canceled slot be booked again", async () => {
    const { rows } = await insert(1, 1, at("09:00"), at("10:00"));
    await db.query("UPDATE bookings SET status = 'canceled' WHERE id = $1", [rows[0]?.id]);
    await expect(insert(1, 1, at("09:00"), at("10:00"))).resolves.toBeDefined();
  });

  it("rejects an empty time range, which would overlap nothing", async () => {
    await expect(insert(1, 1, at("09:00"), at("09:00"))).rejects.toMatchObject({ code: "23514" });
  });
});

describe("seed and migrations", () => {
  it("creates 8 facilities, each with its own valid IANA time zone", async () => {
    const { rows } = await db.query<{ tz: string; known: boolean }>(
      `SELECT tz, EXISTS (SELECT 1 FROM pg_timezone_names n WHERE n.name = f.tz) AS known
       FROM facilities f`,
    );
    expect(rows).toHaveLength(8);
    expect(new Set(rows.map((r) => r.tz)).size).toBe(8);
    expect(rows.every((r) => r.known)).toBe(true);
  });

  it("migrates once when two instances start together, and can be run again", async () => {
    const name = `scheduler_test_migrate_${process.pid}`;
    const pool = createPool(await createEmptyDatabase(name));
    try {
      const results = await Promise.all([migrate(pool), migrate(pool)]);
      expect(results.flat()).toEqual(["001_schema.sql"]);
      expect(await migrate(pool)).toEqual([]);

      await seed(pool);
      await seed(pool);
      const { rows } = await pool.query("SELECT count(*)::int AS n FROM rooms");
      expect(rows).toEqual([{ n: 32 }]);
    } finally {
      await pool.end();
      await dropTestDatabase(name);
    }
  });

  it("leaves nothing behind when a migration fails", async () => {
    const name = `scheduler_test_rollback_${process.pid}`;
    const pool = createPool(await createEmptyDatabase(name));
    try {
      await pool.query("CREATE TABLE bookings (id int)"); // collides with the migration
      await expect(migrate(pool)).rejects.toMatchObject({ code: "42P07" });
      const { rows } = await pool.query("SELECT to_regclass('facilities') AS facilities");
      expect(rows).toEqual([{ facilities: null }]);
    } finally {
      await pool.end();
      await dropTestDatabase(name);
    }
  });

  it("rolls back completely when seeding fails", async () => {
    const name = `scheduler_test_seed_${process.pid}`;
    const pool = createPool(await createEmptyDatabase(name));
    try {
      await migrate(pool);
      await pool.query("DROP TABLE bookings, moderators");
      await expect(seed(pool)).rejects.toMatchObject({ code: "42P01" });
      const { rows } = await pool.query("SELECT count(*)::int AS n FROM facilities");
      expect(rows).toEqual([{ n: 0 }]);
    } finally {
      await pool.end();
      await dropTestDatabase(name);
    }
  });
});
