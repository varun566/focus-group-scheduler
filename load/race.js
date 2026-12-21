// 5,000 attempts on 50 contested slots, 500 at a time.
import exec from "k6/execution";
import http from "k6/http";
import { check } from "k6";
import { Counter } from "k6/metrics";

const created = new Counter("bookings_created");
const conflicts = new Counter("bookings_conflict");
const unexpected = new Counter("bookings_unexpected");

export const options = {
  scenarios: { race: { executor: "shared-iterations", vus: 500, iterations: 5000 } },
  thresholds: { bookings_unexpected: ["count==0"] },
  summaryTrendStats: ["med", "p(95)", "p(99)", "max"],
};
// A 409 is a correct answer here, so k6 must not count it as a failed request.
http.setResponseCallback(http.expectedStatuses(201, 409));

export default function () {
  // __ITER counts per virtual user and would only reach about 10 of the 50 slots.
  const slot = exec.scenario.iterationInTest % 50;
  const hour = 9 + Math.floor(slot / 10);
  const at = (h) => `2026-12-01T${String(h).padStart(2, "0")}:00:00Z`;
  const res = http.post(
    `${__ENV.BASE}/bookings`,
    JSON.stringify({
      roomId: 1 + (slot % 10),
      moderatorId: 1 + (slot % 5),
      start: at(hour),
      end: at(hour + 1),
    }),
    { headers: { "Content-Type": "application/json" } },
  );
  if (res.status === 201) created.add(1);
  else if (res.status === 409) conflicts.add(1);
  else unexpected.add(1);
  check(res, { "201 or 409": (r) => r.status === 201 || r.status === 409 });
}

export function handleSummary(data) {
  const count = (name) => data.metrics[name]?.values.count ?? 0;
  const latency = data.metrics.http_req_duration.values;
  const summary = {
    attempts: count("iterations"),
    concurrentClients: data.metrics.vus_max.values.max,
    created: count("bookings_created"),
    conflicts: count("bookings_conflict"),
    unexpected: count("bookings_unexpected"),
    durationSeconds: data.state.testRunDurationMs / 1000,
    latencyMs: { median: latency.med, p95: latency["p(95)"], p99: latency["p(99)"] },
  };
  return { stdout: JSON.stringify(summary) + "\n" };
}
