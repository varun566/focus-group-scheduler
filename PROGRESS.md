# Progress

## Status

| Phase                         | State |
| ----------------------------- | ----- |
| 1 Schema                      | done  |
| 2 Booking API                 | done  |
| 3 Observability               | done  |
| 4 Testing, load and flakes    | done  |
| 5 AWS deployment and workflow | done  |

## Definition of Done

The spec has no section with this name, so this list comes from its "Done when" table,
phases and benchmark plan. "Human" items are explained in HUMAN_STEPS.md.

- [x] Exclusion constraints in place on room and moderator
- [x] `POST /bookings` returns 201 or 409
- [x] Idempotency keys make retries safe
- [x] Traces, metrics and logs visible locally, `trace_id` on request logs
- [x] A runbook for each of the 3 alarms
- [x] Vitest and Playwright pass, coverage at least 80%
- [x] k6 race: 5,000 attempts, 0 overlaps, 409 count recorded
- [x] Nightly flake workflow written, 50-run loop proven locally
- [x] Local latency and local failure drill measured
- [x] Terraform for VPC, ECS, ALB, RDS, Secrets Manager and 3 alarms validates
- [x] CI, PR template and README
- [x] Human: deploy to AWS, measure latency, run the alarm drill, destroy
- [x] 500 flake runs of each suite on GitHub, in 10 batches on one day
- [x] Parallel agents in worktrees, with PRs opened and merged
- [ ] Human: tick the Review boxes on both PRs after reading each diff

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
13. **The k6 race script uses `iterationInTest`.** The spec uses `__ITER`, which counts separately for
    each virtual user, so it would reach only about 10 of the 50 slots.
14. **The race can create at most 25 bookings, not 50.** In the spec's slots, 5 moderators are each
    asked to be in 2 rooms at the same hour, for 5 hours.
15. **"5,000 concurrent attempts" means 5,000 attempts, 500 at a time.** That is what the spec's k6
    options do.
16. **Tests that cannot share a transaction.** Playwright tests go through HTTP, and the concurrency
    tests need real commits. They get their own database, and each API test uses its own room and
    moderator.
17. **k6 runs inside the Docker network,** so port forwarding does not affect the numbers.
18. **The flake loop also covers Playwright,** and a missing or crashed run counts as a failure.
    Locally it can run in parallel (`JOBS=5`). The nightly job runs one at a time.
19. **RDS creates and stores the database password.** `manage_master_user_password` keeps it in Secrets
    Manager and out of the Terraform state.
20. **The load balancer is not open to everyone.** The API has no login, so `allowed_cidrs` has no
    default and refuses `0.0.0.0/0`.
21. **AWS runs only while it is being measured.** It uses credits by the hour, so the stack is destroyed after each test.
22. **One agent built phases 1 to 5, one phase at a time.** Two agents then worked in parallel worktrees on
    the HTTPS option and the moderator schedule.

23. **A calendar page, added after the plan was finished.** It is three static files served by the app, with no
    framework or build step. It uses the public API, plus a new `GET /moderators`. Browsers send about 6
    requests at a time, so its 500-request button is a demonstration. The race benchmark is the real
    concurrency test.

## Test results

- Phase 1: 11 of 11 Vitest tests pass. Lint and type check are clean.
- Phase 2: 45 of 45 Vitest tests pass, coverage 100% of lines and 92% of branches. Removing the room
  constraint, the row locks or the connection reuse each makes a test fail.
- Phase 3: 47 of 47 Vitest tests pass. `npm run check:telemetry` found one request in Tempo, Loki
  and Prometheus (`results/telemetry.json`). The ADOT collector ran the real configuration locally
  and produced the right CloudWatch records. Delivery to X-Ray and CloudWatch was confirmed later on AWS.
- Phase 4: 53 of 53 Vitest and 7 of 7 Playwright tests pass. 50 local runs of each suite had 0 flaky
  tests. The race had 0 overlaps in 4 of 4 runs, with no deadlocks.
- Phase 5: 56 of 56 Vitest and 7 of 7 Playwright tests pass. Terraform validates and 2 of 2 Terraform
  tests pass with a mock provider. The production image connected to a TLS-only Postgres with a trusted
  CA, and refused one with an unknown CA. Workflows pass actionlint.
- Final run from a fresh clone: lint, type check, 56 Vitest, 7 Playwright and 2 Terraform tests pass.
  Coverage is 100% of lines and 89% of branches. Race: 0 overlaps, 25 created, 4975 conflicts. Local p95:
  5.2 ms. Flaky tests: 0 in 50 runs of each suite. All results in `results/` come from this run.
- On GitHub: all three CI jobs pass ([run](https://github.com/varun566/focus-group-scheduler/actions/runs/50899544920)). The flake job, started by hand, had 0
  flaky tests in 50 runs of each suite and took about 9 minutes ([run](https://github.com/varun566/focus-group-scheduler/actions/runs/50900381986)). No scheduled
  night has run yet.
- AWS, us-east-2: deployed, measured, destroyed. p95 was 104 ms from a laptop at 50 requests per second for
  5 minutes, with 15,001 of 15,001 bookings created. X-Ray p95 was 9 ms. The load balancer's p95 was 117 ms
  in the first minute and about 10 ms after it. Stopping RDS made all 3 alarms fire, and all 3 cleared after
  it was started. The app was not restarted.
- After merging both parallel branches: 69 Vitest, 8 Playwright and 5 Terraform tests pass on `main`.
  Coverage is 100% of lines and 91% of branches.
- 500 runs of each suite on GitHub: 0 flaky out of 77 Vitest and 8 API tests, with the page added. An
  earlier 500, before the page, also had 0 (`results/flakes-500.json`).
- With the page added: 79 Vitest, 8 API and 15 browser tests pass. The browser tests run in CI, but are not
  part of the 500 flake runs.

## Open issues

- During the race, k6 sees a p95 between 0.65 and 1.4 s, while the app's own p95 is 67 ms. The rest is
  time before the app handles the request, as 500 clients connect to one process at once. At a
  steady 50 requests per second the p95 is about 5 ms.

- Two local runs out of about 450 each had one test time out after 5 s: the migration test, and the API test
  that sends one request 10 times. Postgres logged no lock wait, deadlock or error. A database connection
  that Docker Desktop accepts but never passes on would look the same, because the app gives up on a
  connection after 5 s. That is the likely cause, but it is not proven: 400 more local runs with every
  connection and query timed had no stall, and neither did 1,000 runs on GitHub, which has no Docker Desktop.

## Next step

Step 8 in HUMAN_STEPS.md.
