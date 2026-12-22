import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app";
import type { Db } from "../../src/db";
import { useTransaction } from "../transaction";

const db = useTransaction();
let app: ReturnType<typeof buildApp>;
beforeEach(() => {
  app = buildApp(db);
});
afterEach(() => app.close());

const slot = {
  roomId: 1,
  moderatorId: 1,
  start: "2026-12-01T14:00:00Z",
  end: "2026-12-01T15:00:00Z",
};
function book(body: object = slot, key?: string) {
  return app.inject({
    method: "POST",
    url: "/bookings",
    payload: body,
    headers: key ? { "idempotency-key": key } : {},
  });
}
async function countBookings() {
  const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM bookings");
  return rows[0]?.n;
}

describe("POST /bookings", () => {
  it("returns 201 with UTC times and the facility's local times", async () => {
    const res = await book();
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      roomId: 1,
      moderatorId: 1,
      status: "confirmed",
      start: "2026-12-01T14:00:00.000Z",
      timeZone: "America/New_York",
      startLocal: "2026-12-01T09:00:00-05:00",
      endLocal: "2026-12-01T10:00:00-05:00",
    });
  });

  it("returns 409 when the room is taken", async () => {
    await book();
    const res = await book({ ...slot, moderatorId: 2 });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "slot_taken" });
  });

  it("returns 409 when the moderator is busy at another facility", async () => {
    await book();
    expect((await book({ ...slot, roomId: 32 })).statusCode).toBe(409);
  });

  it.each([
    ["a missing field", { roomId: 1 }],
    ["a time without an offset", { ...slot, start: "2026-12-01T14:00:00" }],
    ["an end before the start", { ...slot, end: "2026-12-01T13:00:00Z" }],
    ["a zero-length booking", { ...slot, end: slot.start }],
    ["the year 0", { ...slot, start: "0000-01-01T14:00:00Z" }],
    ["a leap second, which Date cannot parse", { ...slot, end: "2026-12-31T23:59:60Z" }],
    ["an id too large for Postgres", { ...slot, roomId: 3_000_000_000 }],
  ])("returns 400 for %s", async (_name, body) => {
    const res = await book(body);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: "invalid_request" });
  });

  it("returns 422 for a room that does not exist", async () => {
    const res = await book({ ...slot, roomId: 999 });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: "unknown_room_or_moderator" });
  });
});

describe("idempotency keys", () => {
  it("returns the original booking when a request is retried", async () => {
    const first = await book(slot, "key-1");
    const retry = await book(slot, "key-1");
    expect(retry.statusCode).toBe(201);
    expect(retry.json()).toEqual(first.json());
    expect(first.headers["idempotent-replayed"]).toBeUndefined();
    expect(retry.headers["idempotent-replayed"]).toBe("true");
    expect(await countBookings()).toBe(1);
  });

  it("treats equal instants with different offsets as the same request", async () => {
    await book(slot, "key-1");
    const retry = await book(
      { ...slot, start: "2026-12-01T09:00:00-05:00", end: "2026-12-01T10:00:00-05:00" },
      "key-1",
    );
    expect(retry.statusCode).toBe(201);
  });

  it("rejects a key reused for a different request", async () => {
    await book(slot, "key-1");
    const res = await book({ ...slot, roomId: 2, moderatorId: 2 }, "key-1");
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: "idempotency_key_reused" });
  });

  it("does not store a key for a rejected booking, so it can be tried again", async () => {
    const other = (await book()).json<{ id: string }>();
    expect((await book(slot, "key-1")).statusCode).toBe(409);
    await app.inject({ method: "POST", url: `/bookings/${other.id}/cancel` });
    expect((await book(slot, "key-1")).statusCode).toBe(201);
  });
});

describe("reading and canceling", () => {
  it("frees the slot when a booking is canceled", async () => {
    const { id } = (await book()).json<{ id: string }>();
    const canceled = await app.inject({ method: "POST", url: `/bookings/${id}/cancel` });
    expect(canceled.json()).toMatchObject({ id, status: "canceled" });
    expect((await book()).statusCode).toBe(201);
    const old = await app.inject(`/bookings/${id}`);
    expect(old.json()).toMatchObject({ id, status: "canceled" });
  });

  it("returns 404 for bookings and facilities that do not exist", async () => {
    expect((await app.inject("/bookings/999999")).statusCode).toBe(404);
    expect((await app.inject("/facilities/99/schedule")).statusCode).toBe(404);
    const cancel = await app.inject({ method: "POST", url: "/bookings/999999/cancel" });
    expect(cancel.statusCode).toBe(404);
  });

  it("lists 8 facilities with 4 rooms each", async () => {
    const facilities = (await app.inject("/facilities")).json<{ rooms: unknown[] }[]>();
    expect(facilities).toHaveLength(8);
    expect(facilities.every((f) => f.rooms.length === 4)).toBe(true);
  });
});

describe("GET /facilities/:id/schedule", () => {
  const scheduled = async (url: string) =>
    (await app.inject(url)).json<{ date: string; bookings: { start: string }[] }>();

  it("uses the facility's day, not the UTC day", async () => {
    // 03:00 UTC on December 2 is still the evening of December 1 in New York.
    await book({ ...slot, start: "2026-12-02T03:00:00Z", end: "2026-12-02T04:00:00Z" });
    expect((await scheduled("/facilities/1/schedule?date=2026-12-01")).bookings).toHaveLength(1);
    expect((await scheduled("/facilities/1/schedule?date=2026-12-02")).bookings).toHaveLength(0);
  });

  it("returns 400 for the year 0", async () => {
    const res = await app.inject("/facilities/1/schedule?date=0000-01-01");
    expect(res.statusCode).toBe(400);
  });

  it("defaults to today at the facility, using the frozen clock", async () => {
    // NOW is 12:00 UTC on December 1, which is 02:00 the same day in Honolulu.
    expect((await scheduled("/facilities/7/schedule")).date).toBe("2026-12-01");
  });

  it("covers all 25 hours of the day daylight saving time ends", async () => {
    // Local midnight to midnight in New York is 04:00 UTC to 05:00 UTC the next day.
    await book({ ...slot, start: "2026-11-01T04:00:00Z", end: "2026-11-01T05:00:00Z" });
    await book({ ...slot, start: "2026-11-02T04:00:00Z", end: "2026-11-02T05:00:00Z" });
    await book({ ...slot, start: "2026-11-02T05:00:00Z", end: "2026-11-02T06:00:00Z" });
    const { bookings } = await scheduled("/facilities/1/schedule?date=2026-11-01");
    expect(bookings.map((b) => b.start)).toEqual([
      "2026-11-01T04:00:00.000Z",
      "2026-11-02T04:00:00.000Z",
    ]);
  });
});

describe("GET /moderators/:id/schedule", () => {
  const get = (query = "", id = 1) => app.inject(`/moderators/${id}/schedule${query}`);
  const starts = async (query: string) =>
    (await get(query)).json<{ bookings: { start: string }[] }>().bookings.map((b) => b.start);

  it("lists bookings at every facility by start, each in its facility's time", async () => {
    // Booked out of order. Room 32 is in London and room 1 is in New York.
    await book({ ...slot, start: "2026-12-01T18:00:00Z", end: "2026-12-01T19:00:00Z" });
    await book({ ...slot, roomId: 32 });
    const res = await get("?date=2026-12-01");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      date: "2026-12-01",
      timeZone: "UTC",
      bookings: [
        { roomId: 32, timeZone: "Europe/London", startLocal: "2026-12-01T14:00:00+00:00" },
        { roomId: 1, timeZone: "America/New_York", startLocal: "2026-12-01T13:00:00-05:00" },
      ],
    });
  });

  it("leaves out canceled bookings and other moderators", async () => {
    const { id } = (await book()).json<{ id: string }>();
    await app.inject({ method: "POST", url: `/bookings/${id}/cancel` });
    await book({ ...slot, moderatorId: 2 });
    expect(await starts("?date=2026-12-01")).toEqual([]);
  });

  it("uses the day in the requested zone, not the facility's day", async () => {
    // This is the evening of December 1 in New York, but December 2 in UTC.
    await book({ ...slot, start: "2026-12-02T03:00:00Z", end: "2026-12-02T04:00:00Z" });
    expect(await starts("?date=2026-12-01")).toHaveLength(0);
    expect(await starts("?date=2026-12-02")).toHaveLength(1);
    expect(await starts("?date=2026-12-01&tz=America/New_York")).toHaveLength(1);
  });

  it("shows a booking that crosses midnight on both days", async () => {
    await book({ ...slot, start: "2026-12-01T23:30:00Z", end: "2026-12-02T00:30:00Z" });
    expect(await starts("?date=2026-12-01")).toHaveLength(1);
    expect(await starts("?date=2026-12-02")).toHaveLength(1);
  });

  it("defaults to today in the requested zone, using the frozen clock", async () => {
    // NOW is 12:00 UTC on December 1, which is already December 2 in Kiritimati (UTC+14).
    expect((await get()).json()).toMatchObject({ date: "2026-12-01", timeZone: "UTC" });
    expect((await get("?tz=Pacific/Kiritimati")).json()).toMatchObject({
      date: "2026-12-02",
      timeZone: "Pacific/Kiritimati",
    });
  });

  it.each([
    // Local midnight to midnight in New York, as UTC hours.
    ["23", "2026-03-08", "2026-03-08T05", "2026-03-09T03", "2026-03-09T04"],
    ["25", "2026-11-01", "2026-11-01T04", "2026-11-02T04", "2026-11-02T05"],
  ])("covers exactly the %s hours of %s", async (_hours, date, first, last, nextDay) => {
    for (const hour of [first, last, nextDay]) {
      await book({ ...slot, start: `${hour}:00:00Z`, end: `${hour}:59:00Z` });
    }
    expect(await starts(`?date=${date}&tz=America/New_York`)).toEqual([
      `${first}:00:00.000Z`,
      `${last}:00:00.000Z`,
    ]);
  });

  it.each([
    ["an unknown zone", "?tz=Mars/Phobos"],
    ["an empty zone", "?tz="],
    ["an offset, which Postgres reads with the sign reversed", "?tz=%2B05:00"],
    ["an abbreviation, which Postgres reads without daylight saving time", "?tz=CET"],
    ["a date that does not exist", "?date=2026-02-30"],
    ["the year 0", "?date=0000-01-01"],
  ])("returns 400 for %s", async (_name, query) => {
    const res = await get(query);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: "invalid_request" });
  });

  it("returns 404 for a moderator that does not exist", async () => {
    const res = await get("", 999);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "not_found" });
  });
});

describe("the page", () => {
  it.each([
    ["/", "text/html", "<title>Focus Group Session Scheduler</title>"],
    ["/page.js", "text/javascript", "postBooking"],
    ["/style.css", "text/css", "#calendar"],
  ])("serves %s", async (url, type, content) => {
    const res = await app.inject(url);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain(type);
    expect(res.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(res.body).toContain(content);
  });

  it("lists every moderator to choose from", async () => {
    const moderators = (await app.inject("/moderators")).json<unknown[]>();
    expect(moderators).toHaveLength(40);
    expect(moderators[0]).toEqual({ id: 1, name: "Moderator 1" });
  });
});

describe("POST /reset", () => {
  it("does not exist unless it is turned on", async () => {
    await book();
    expect((await app.inject("/features")).json()).toEqual({ reset: false });
    expect((await app.inject({ method: "POST", url: "/reset" })).statusCode).toBe(404);
    expect(await countBookings()).toBe(1);
  });

  it("deletes every booking when it is turned on", async () => {
    const local = buildApp(db, undefined, true);
    await book();
    expect((await local.inject("/features")).json()).toEqual({ reset: true });
    expect((await local.inject({ method: "POST", url: "/reset" })).statusCode).toBe(200);
    expect(await countBookings()).toBe(0);
    expect((await book()).statusCode).toBe(201);
    await local.close();
  });
});

describe("health and failures", () => {
  const brokenDb: Db = { query: () => Promise.reject(new Error("secret host unreachable")) };

  it("stays live but not ready when the database is down", async () => {
    const broken = buildApp(brokenDb);
    expect((await broken.inject("/healthz")).statusCode).toBe(200);
    expect((await broken.inject("/readyz")).statusCode).toBe(500);
    expect((await app.inject("/readyz")).statusCode).toBe(200);
  });

  it("returns 500 without leaking the internal error", async () => {
    const res = await buildApp(brokenDb).inject({
      method: "POST",
      url: "/bookings",
      payload: slot,
    });
    expect(res.statusCode).toBe(500);
    expect(res.body).toBe('{"error":"internal_error"}');
  });
});
