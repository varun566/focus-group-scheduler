// Local failure drill: stop the database, see the 5xx alarm condition become true,
// start the database again and see the app recover without a restart.
// This uses Prometheus and a 30 second window. The CloudWatch drill on AWS is a
// separate, manual step in HUMAN_STEPS.md.
const { execFileSync } = require("node:child_process");
const { writeFileSync } = require("node:fs");

const APP = "http://localhost:3000";
const REQUESTS = "http_server_request_duration_seconds_count";
const ERROR_RATE = `sum(rate(${REQUESTS}{http_response_status_code=~"5.."}[30s])) / sum(rate(${REQUESTS}[30s]))`;
const THRESHOLD = 0.01;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const compose = (...args) =>
  execFileSync("docker", ["compose", ...args], { encoding: "utf8", stdio: "pipe" }).trim();
const appStartedAt = () =>
  execFileSync("docker", ["inspect", "-f", "{{.State.StartedAt}}", compose("ps", "-q", "app")], {
    encoding: "utf8",
  }).trim();

async function query(promql) {
  const url = `http://localhost:9091/api/v1/query?query=${encodeURIComponent(promql)}`;
  const { data } = await (await fetch(url)).json();
  return Number(data.result[0]?.value[1] ?? 0);
}

let nextHour = Date.UTC(2040, 0, 1) + (Date.now() % 1e9) * 3_600; // a free slot every time
async function book() {
  const start = (nextHour += 3_600_000);
  const res = await fetch(`${APP}/bookings`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      roomId: 31,
      moderatorId: 39,
      start: new Date(start).toISOString(),
      end: new Date(start + 3_600_000).toISOString(),
    }),
  });
  return res.status;
}

/** Waits for a condition and returns how many seconds that took. */
async function secondsUntil(what, condition) {
  const start = Date.now();
  while (Date.now() - start < 90_000) {
    if (await condition()) return (Date.now() - start) / 1000;
    await sleep(500);
  }
  throw new Error(`timed out waiting for: ${what}`);
}

async function main() {
  const statuses = {};
  let running = true;
  const traffic = (async () => {
    while (running) {
      const count = (status) => (statuses[status] = (statuses[status] ?? 0) + 1);
      void book().then(count, () => count("no response"));
      await sleep(200);
    }
  })();
  const startedAt = appStartedAt();
  const errorsBefore = await query('sum(booking_failures_total{reason="error"})');

  await sleep(8_000);
  const errorRateBefore = await query(ERROR_RATE);
  try {
    console.log("stopping the database");
    compose("stop", "db");
    const secondsToAlarm = await secondsUntil(
      "error rate above threshold",
      async () => (await query(ERROR_RATE)) > THRESHOLD,
    );
    const live = (await fetch(`${APP}/healthz`)).status;
    const ready = (await fetch(`${APP}/readyz`)).status;
    await sleep(5_000); // one more metric export

    console.log("starting the database");
    compose("start", "db");
    const secondsToRecover = await secondsUntil("a booking to work", async () => {
      return (await book()) === 201;
    });
    const secondsToClear = await secondsUntil(
      "error rate back to normal",
      async () => (await query(ERROR_RATE)) <= THRESHOLD,
    );
    const errors = (await query('sum(booking_failures_total{reason="error"})')) - errorsBefore;
    const result = {
      measuredAt: new Date().toISOString(),
      environment: "local Docker stack with Prometheus, not CloudWatch",
      condition: `5xx rate above ${THRESHOLD * 100}% over 30 seconds`,
      errorRateBefore,
      secondsToAlarm,
      duringOutage: { healthz: live, readyz: ready },
      secondsToRecover,
      secondsToClear,
      bookingFailuresWithReasonError: errors,
      appRestarted: appStartedAt() !== startedAt,
      responses: statuses,
    };
    writeFileSync("results/drill-local.json", JSON.stringify(result, null, 2) + "\n");
    console.log(JSON.stringify(result, null, 2));
  } finally {
    compose("start", "db"); // never leave the database stopped
    running = false;
    await traffic;
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
