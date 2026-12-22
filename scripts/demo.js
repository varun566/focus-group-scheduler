// A guided demo. Press Enter to go to the next step.
// Needs the local stack: npm run stack:up && npm run demo
const { randomBytes, randomInt } = require("node:crypto");
const { createInterface } = require("node:readline");

// Not "localhost": Node 18 can read that as ::1, where the app does not listen.
const APP = "http://127.0.0.1:3000";
const HOUR = 3_600_000;
const lines = createInterface({ input: process.stdin });
const nextLine = lines[Symbol.asyncIterator]();

async function step(title) {
  process.stdout.write("\n[Press Enter]");
  await nextLine.next();
  console.log(`\n=== ${title} ===`);
}

async function post(path, body = {}, headers = {}) {
  const res = await fetch(APP + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

let resent = 0;
/**
 * 500 connections at the same instant are sometimes too many for Docker's port
 * forwarding, and it drops a few. The key makes it safe to send those again.
 */
async function postWithRetry(path, body) {
  const key = { "idempotency-key": randomBytes(8).toString("hex") };
  for (let attempt = 1; ; attempt++) {
    try {
      return await post(path, body, key);
    } catch (e) {
      if (attempt === 5) throw e;
      resent++;
      await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
    }
  }
}

function show({ status, body }) {
  const detail = body.error ?? `booking ${body.id}, ${body.status}, ${body.startLocal}`;
  console.log(`  ${status}  ${detail}`);
}

/** 14:00 UTC on a random future day, so the demo can be run again and again. */
function freeSlot(roomId, moderatorId) {
  const start = Date.UTC(2027, 0, 4, 14) + randomInt(1_000) * 24 * HOUR;
  const time = (ms) => new Date(ms).toISOString();
  return { roomId, moderatorId, start: time(start), end: time(start + HOUR) };
}

function traceLink(traceId) {
  const query = { refId: "A", queryType: "traceql", query: traceId };
  const pane = { datasource: "tempo", queries: [query], range: { from: "now-1h", to: "now" } };
  const panes = encodeURIComponent(JSON.stringify({ a: pane }));
  return `http://localhost:3001/explore?schemaVersion=1&orgId=1&panes=${panes}`;
}

async function main() {
  const facilities = await (await fetch(`${APP}/facilities`)).json();
  console.log("Focus Group Session Scheduler");
  for (const f of facilities) console.log(`  ${f.name.padEnd(24)} ${f.timeZone}`);

  const slot = freeSlot(1, 1);
  await step("1. Book a room. The time is shown in the facility's own time zone");
  const first = await post("/bookings", slot, { "idempotency-key": `demo-${randomInt(1e9)}` });
  show(first);

  await step("2. Someone else asks for the same room at the same time");
  show(await post("/bookings", slot));

  await step("3. The network fails and the same request is sent 5 times. Only one booking is made");
  const key = { "idempotency-key": `demo-${randomInt(1e9)}` };
  const retry = freeSlot(2, 2);
  const copies = await Promise.all(Array.from({ length: 5 }, () => post("/bookings", retry, key)));
  copies.forEach(show);

  await step("4. Cancel the first booking, and the slot is free again");
  show(await post(`/bookings/${first.body.id}/cancel`));
  show(await post("/bookings", slot));

  await step("5. 500 people ask for one slot at the same moment");
  const contested = freeSlot(3, 3);
  const attempts = await Promise.all(
    Array.from({ length: 500 }, () => postWithRetry("/bookings", contested)),
  );
  const count = (status) => attempts.filter((a) => a.status === status).length;
  console.log(`  ${count(201)} got the room, ${count(409)} were told it is taken`);
  if (resent) console.log(`  ${resent} dropped connections were sent again safely`);

  await step("6. Follow one request through the system");
  const traceId = randomBytes(16).toString("hex");
  const traceparent = `00-${traceId}-${randomBytes(8).toString("hex")}-01`;
  show(await post("/bookings", freeSlot(4, 4), { traceparent }));
  console.log(`  Open this link after about 10 seconds:\n  ${traceLink(traceId)}`);
  console.log("\nEnd of the demo.");
}

main()
  .catch((e) => {
    console.error(`\nThe demo stopped: ${e.message}. Is the app running? Try: npm run stack:up`);
    process.exitCode = 1;
  })
  .finally(() => lines.close());
