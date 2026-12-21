// Proves that one request can be followed through traces, logs and metrics.
// Needs the local stack: npm run stack:up && npm run check:telemetry
const { randomBytes, randomInt } = require("node:crypto");
const { writeFileSync } = require("node:fs");

const APP = process.env.BASE ?? "http://localhost:3000";
const TEMPO = "http://localhost:3200";
const LOKI = "http://localhost:3100";
const PROMETHEUS = "http://localhost:9091";

/** Sends the same booking twice in one trace, giving one 201 and one 409. */
async function sendBookings(traceId) {
  const start = Date.UTC(2030, 0, 1) + randomInt(50_000) * 3_600_000; // a slot of its own
  const body = JSON.stringify({
    roomId: 32,
    moderatorId: 40,
    start: new Date(start).toISOString(),
    end: new Date(start + 3_600_000).toISOString(),
  });
  const statuses = [];
  for (let i = 0; i < 2; i++) {
    const res = await fetch(`${APP}/bookings`, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        traceparent: `00-${traceId}-${randomBytes(8).toString("hex")}-01`,
      },
    });
    statuses.push(res.status);
  }
  return statuses;
}

/** Telemetry arrives in batches, so ask again until it is there. */
async function poll(what, check) {
  for (let i = 0; i < 40; i++) {
    const result = await check().catch(() => undefined);
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${what} did not arrive within 20 seconds`);
}

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} returned ${res.status}`);
  return res.json();
}

async function findSpans(traceId) {
  const trace = await getJson(`${TEMPO}/api/traces/${traceId}`);
  const spans = trace.batches
    .flatMap((b) => b.scopeSpans)
    .flatMap((s) => s.spans)
    .sort((a, b) => Number(BigInt(a.startTimeUnixNano) - BigInt(b.startTimeUnixNano)))
    .map((s) => ({
      name: s.name,
      ms: Number(BigInt(s.endTimeUnixNano) - BigInt(s.startTimeUnixNano)) / 1e6,
    }));
  const requests = spans.filter((s) => s.name === "POST /bookings").length;
  return requests === 2 && spans.some((s) => s.name.startsWith("pg.query")) ? spans : undefined;
}

async function findLogs(traceId) {
  const query = `{service_name="focus-group-scheduler"} | trace_id="${traceId}"`;
  const url = `${LOKI}/loki/api/v1/query_range?query=${encodeURIComponent(query)}`;
  const lines = (await getJson(url)).data.result.flatMap((r) => r.values.map((v) => v[1]));
  return lines.includes("booking rejected") ? lines : undefined;
}

async function conflictCount() {
  const query = encodeURIComponent('sum(booking_failures_total{reason="conflict"})');
  const { data } = await getJson(`${PROMETHEUS}/api/v1/query?query=${query}`);
  return Number(data.result[0]?.value[1] ?? 0);
}

async function main() {
  const traceId = randomBytes(16).toString("hex");
  const before = await conflictCount();
  const statuses = await sendBookings(traceId);
  if (statuses.join() !== "201,409") throw new Error(`expected 201,409 but got ${statuses}`);

  const [spans, logs, conflicts] = await Promise.all([
    poll("trace", () => findSpans(traceId)),
    poll("logs", () => findLogs(traceId)),
    poll("metric", async () => {
      const now = await conflictCount();
      return now > before ? now : undefined;
    }),
  ]);
  const report = {
    measuredAt: new Date().toISOString(),
    traceId,
    statuses,
    spans,
    logs,
    conflicts,
  };
  writeFileSync("results/telemetry.json", JSON.stringify(report, null, 2) + "\n");
  console.log(`trace ${traceId}: ${spans.length} spans, ${logs.length} log lines`);
  for (const s of spans) console.log(`  ${s.ms.toFixed(2).padStart(7)} ms  ${s.name}`);
  console.log(`conflict counter: ${before} -> ${conflicts}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
