import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBooking, type BookingRequest } from "../../src/bookings";
import { createDb, createPool, type Db } from "../../src/db";
import { createTestDatabase, dropTestDatabase, urlFor } from "../test-database";

// Real races need real commits on separate connections, so these tests cannot run
// inside one rolled-back transaction. They get their own database instead.
const name = `scheduler_test_race_${process.pid}`;
let pool: Pool;
let db: Db;
beforeAll(async () => {
  pool = createPool(await createTestDatabase(name));
  pool.on("error", () => {}); // one test cuts a connection on purpose
  db = createDb(pool);
});
afterAll(async () => {
  await pool.end();
  await dropTestDatabase(name);
});

function hour(n: number, roomId = 1, moderatorId = 1): BookingRequest {
  const start = Date.parse("2026-12-01T00:00:00Z") + n * 3_600_000;
  return {
    roomId,
    moderatorId,
    start: new Date(start).toISOString(),
    end: new Date(start + 3_600_000).toISOString(),
  };
}
function tally(results: { outcome: string }[]) {
  const counts: Record<string, number> = {};
  for (const r of results) counts[r.outcome] = (counts[r.outcome] ?? 0) + 1;
  return counts;
}

describe("concurrent requests", () => {
  it("lets exactly one of 20 attempts win a slot", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => createBooking(db, hour(0))));
    expect(tally(results)).toEqual({ created: 1, slot_taken: 19 });
  });

  it("gives every copy of a retried request the same booking", async () => {
    // Repeated because the losing copies reach the constraints at different moments.
    for (let i = 1; i <= 20; i++) {
      const results = await Promise.all(
        Array.from({ length: 10 }, () => createBooking(db, hour(i), `same-key-${i}`)),
      );
      expect(tally(results)).toEqual({ created: 1, replayed: 9 });
      expect(new Set(results.map((r) => "booking" in r && r.booking.id)).size).toBe(1);
    }
  });

  it("settles 50 contested slots without a single deadlock", async () => {
    const attempts = Array.from({ length: 2000 }, (_, i) => hour(100 + Math.floor(i / 40), 2, 2));
    const results = await Promise.all(attempts.map((a) => createBooking(db, a)));
    expect(tally(results)).toEqual({ created: 50, slot_taken: 1950 });
    // Postgres publishes its statistics when a connection closes, so use a new pool.
    await pool.end();
    pool = createPool(urlFor(name));
    pool.on("error", () => {});
    db = createDb(pool);
    const { rows } = await db.query<{ deadlocks: string }>(
      "SELECT deadlocks FROM pg_stat_database WHERE datname = current_database()",
    );
    expect(rows).toEqual([{ deadlocks: "0" }]);
  });
});

describe("connection reuse", () => {
  const backendPid = async () =>
    (await db.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;

  it("keeps the connection after a rejected booking", async () => {
    await createBooking(db, hour(500, 3, 3));
    const before = await backendPid();
    expect((await createBooking(db, hour(500, 3, 3))).outcome).toBe("slot_taken");
    expect(await backendPid()).toBe(before);
  });

  it("replaces the connection when the server ends it", async () => {
    const before = await backendPid();
    await expect(db.query("SELECT pg_terminate_backend(pg_backend_pid())")).rejects.toThrow();
    expect(await backendPid()).not.toBe(before);
  });
});
