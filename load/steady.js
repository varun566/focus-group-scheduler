// Booking latency at a steady 50 requests per second.
// Local: npm run bench:latency. For ECS, see HUMAN_STEPS.md (DURATION=5m).
import exec from "k6/execution";
import http from "k6/http";
import { check } from "k6";

const HOUR = 3_600_000;

export const options = {
  scenarios: {
    steady: {
      executor: "constant-arrival-rate",
      rate: Number(__ENV.RATE || 50),
      timeUnit: "1s",
      duration: __ENV.DURATION || "60s",
      preAllocatedVUs: 50,
      maxVUs: 200,
    },
  },
  thresholds: {
    http_req_duration: ["p(95)<150"],
    http_req_failed: ["rate<0.01"],
    dropped_iterations: ["count==0"],
  },
  summaryTrendStats: ["med", "p(95)", "p(99)", "max"],
};

// Every request books a free slot, so this measures the full insert path. Each run
// starts at a different date, so a second run does not collide with the first.
export function setup() {
  const block = Math.floor(Date.now() / 60_000) % 5000;
  return { base: Date.UTC(2030, 0, 1) + block * 20 * 24 * HOUR };
}

export default function ({ base }) {
  const n = exec.scenario.iterationInTest;
  const start = base + Math.floor(n / 32) * HOUR;
  const res = http.post(
    `${__ENV.BASE}/bookings`,
    JSON.stringify({
      roomId: 1 + (n % 32),
      moderatorId: 1 + (n % 32),
      start: new Date(start).toISOString(),
      end: new Date(start + HOUR).toISOString(),
    }),
    { headers: { "Content-Type": "application/json" } },
  );
  check(res, { created: (r) => r.status === 201 });
}

export function handleSummary(data) {
  const latency = data.metrics.http_req_duration.values;
  const summary = {
    requests: data.metrics.http_reqs.values.count,
    requestsPerSecond: data.metrics.http_reqs.values.rate,
    created: data.metrics.checks.values.passes,
    notCreated: data.metrics.checks.values.fails,
    dropped: data.metrics.dropped_iterations?.values.count ?? 0,
    durationSeconds: data.state.testRunDurationMs / 1000,
    latencyMs: {
      median: latency.med,
      p95: latency["p(95)"],
      p99: latency["p(99)"],
      max: latency.max,
    },
  };
  return { stdout: JSON.stringify(summary) + "\n" };
}
