# Progress

## Status

| Phase                         | State       |
| ----------------------------- | ----------- |
| 1 Schema                      | done        |
| 2 Booking API                 | done        |
| 3 Observability               | done        |
| 4 Testing, load and flakes    | not started |
| 5 AWS deployment and workflow | not started |

## Definition of Done

The spec has no section with this name, so this list comes from its "Done when" table,
phases and benchmark plan. "Human" items are explained in HUMAN_STEPS.md.

- [x] Exclusion constraints in place on room and moderator
- [x] `POST /bookings` returns 201 or 409
- [x] Idempotency keys make retries safe
- [x] Traces, metrics and logs visible locally, `trace_id` on request logs
- [x] A runbook for each of the 3 alarms
- [ ] Vitest and Playwright pass, coverage at least 80%
- [ ] k6 race: 5,000 attempts, 0 overlaps, 409 count recorded
- [ ] Nightly flake workflow written, 50-run loop proven locally
- [ ] Local latency and local failure drill measured
- [ ] Terraform for VPC, ECS, ALB, RDS, Secrets Manager and 3 alarms validates
- [ ] CI, PR template and README
- [ ] Human: deploy to AWS, measure latency, run the alarm drill, destroy
- [ ] Human: 10 nights of flake runs (500 runs)
- [ ] Human: parallel agents in worktrees, with diffs reviewed and PRs opened

## Decisions

1. **Missing spec sections.** The instructions mention a Section 0, a Definition of Done and a
   minimum coverage. The PDF has none of them. The working rules came from the instructions, the
   Definition of Done is above, and the coverage minimum is set to 80%.
2. **No answer key.** The data rules about detection logic and seeded gap files do not apply here.
   All data is synthetic and comes from `src/seed.ts`.
3. **Own repository.** The project has its own git repository, like its sibling projects.
4. **Extra CHECK constraints.** An empty range overlaps nothing, so it would pass both exclusion
   constraints. The table rejects empty and unbounded ranges, and unknown statuses.
5. **A booking is the session.** The spec's schema has no sessions table, so none was added.
6. **Port 5433.** The local database avoids 5432, which is often already in use.

7. **Connections survive a 409.** node-postgres `pool.query()` closes its connection after any
   error. With the spec's code every 409 opened a new connection, and 5,000 attempts used up the
   local ports. `createDb` in `src/db.ts` discards a connection only when it is broken. The same
   5,000 attempts at the database layer went from 3.1 s to 0.13 s.
8. **Row locks fix the order of waiting.** With the spec's plain insert, a burst on a new slot could
   deadlock, and Postgres needs 1 s to notice. Copies of one request could also get a 409 for their
   own booking (12 of 5,000 in an experiment). The insert now locks the room row, then the
   moderator row, in the same statement. The exclusion constraints still guarantee correctness.
9. **Status codes the spec leaves open.** A replayed request returns 201 with an
   `idempotent-replayed` header. A key reused for a different request, or an unknown room or
   moderator, returns 422. Bad input returns 400.
10. **Past times are accepted.** The spec's race script uses fixed dates that are already past.
11. **Latency and 5xx alarms use load balancer metrics.** They cover requests that never reach the
    app. Only the booking failure alarm needs the app's own metric.
12. **Telemetry is off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set,** so the app and tests run
    without a collector.

## Test results

- Phase 1: 11 of 11 Vitest tests pass. Lint and type check are clean.
- Phase 2: 45 of 45 Vitest tests pass, coverage 100% of lines and 92% of branches. Removing the room
  constraint, the row locks or the connection reuse each makes a test fail.
- Phase 3: 47 of 47 Vitest tests pass. `npm run check:telemetry` found one request in Tempo, Loki
  and Prometheus (`results/telemetry.json`). The ADOT collector ran the real configuration locally
  and produced the right CloudWatch records. Delivery to X-Ray and CloudWatch is not tested yet.

## Open issues

None.

## Next step

Phase 4: testing, load and flakes.
