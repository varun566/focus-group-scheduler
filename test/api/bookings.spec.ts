import { expect, test, type APIRequestContext } from "@playwright/test";

// These tests go through HTTP to a real server, so they cannot share a transaction
// with it. Instead each test uses a room and a moderator that no other test uses.
function slot(n: number, startHour = 14) {
  const at = (hour: number) => `2026-12-01T${hour}:00:00Z`;
  return { roomId: n, moderatorId: n, start: at(startHour), end: at(startHour + 1) };
}
const book = (request: APIRequestContext, data: object, key?: string) =>
  request.post("/bookings", { data, headers: key ? { "idempotency-key": key } : {} });

interface Booking {
  id: string;
}

test("book, get a conflict, cancel, then book again", async ({ request }) => {
  const first = await book(request, slot(1));
  expect(first.status()).toBe(201);
  const { id } = (await first.json()) as Booking;

  const conflict = await book(request, slot(1));
  expect(conflict.status()).toBe(409);
  expect(await conflict.json()).toEqual({ error: "slot_taken" });

  const canceled = await request.post(`/bookings/${id}/cancel`);
  expect(await canceled.json()).toMatchObject({ id, status: "canceled" });
  expect((await book(request, slot(1))).status()).toBe(201);
});

test("a moderator cannot be in two rooms at once", async ({ request }) => {
  expect((await book(request, slot(2))).status()).toBe(201);
  expect((await book(request, { ...slot(2), roomId: 3 })).status()).toBe(409);
  // Back to back is fine.
  expect((await book(request, { ...slot(2, 15), roomId: 3 })).status()).toBe(201);
});

test("only one of 25 simultaneous attempts gets the slot", async ({ request }) => {
  const responses = await Promise.all(Array.from({ length: 25 }, () => book(request, slot(4))));
  const statuses = responses.map((r) => r.status()).sort();
  expect(statuses).toEqual([201, ...Array<number>(24).fill(409)]);
});

test("simultaneous retries with one key make one booking", async ({ request }) => {
  const responses = await Promise.all(
    Array.from({ length: 10 }, () => book(request, slot(5), "api-retry-1")),
  );
  expect(responses.map((r) => r.status())).toEqual(Array<number>(10).fill(201));
  const bookings = (await Promise.all(responses.map((r) => r.json()))) as Booking[];
  expect(new Set(bookings.map((b) => b.id)).size).toBe(1);
});

test("a key cannot be reused for a different booking", async ({ request }) => {
  expect((await book(request, slot(6), "api-reuse-1")).status()).toBe(201);
  const reused = await book(request, slot(6, 18), "api-reuse-1");
  expect(reused.status()).toBe(422);
  expect(await reused.json()).toEqual({ error: "idempotency_key_reused" });
});

test("the schedule shows a booking in the facility's own time", async ({ request }) => {
  // Rooms 29 to 32 are at facility 8 in London, which is on UTC in December.
  await book(request, slot(29));
  const res = await request.get("/facilities/8/schedule?date=2026-12-01");
  expect(await res.json()).toMatchObject({
    timeZone: "Europe/London",
    bookings: [{ roomId: 29, startLocal: "2026-12-01T14:00:00+00:00" }],
  });
});

test("a moderator's schedule uses the zone in the request", async ({ request }) => {
  // Room 8 is in Chicago. 03:00 UTC on December 2 is still December 1 in New York.
  const late = { start: "2026-12-02T03:00:00Z", end: "2026-12-02T04:00:00Z" };
  expect((await book(request, { ...slot(8), ...late })).status()).toBe(201);
  const res = await request.get("/moderators/8/schedule?date=2026-12-01&tz=America/New_York");
  expect(res.status()).toBe(200);
  expect(await res.json()).toMatchObject({
    date: "2026-12-01",
    timeZone: "America/New_York",
    bookings: [{ roomId: 8, startLocal: "2026-12-01T21:00:00-06:00" }],
  });
});

test("bad input gets a 400", async ({ request }) => {
  const res = await book(request, { ...slot(7), start: "tomorrow" });
  expect(res.status()).toBe(400);
  expect(await res.json()).toMatchObject({ error: "invalid_request" });
});
