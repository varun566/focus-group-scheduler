# Progress

## Status

| Phase                         | State       |
| ----------------------------- | ----------- |
| 1 Schema                      | done        |
| 2 Booking API                 | not started |
| 3 Observability               | not started |
| 4 Testing, load and flakes    | not started |
| 5 AWS deployment and workflow | not started |

## Definition of Done

The spec has no section with this name, so this list comes from its "Done when" table,
phases and benchmark plan. "Human" items are explained in HUMAN_STEPS.md.

- [x] Exclusion constraints in place on room and moderator
- [ ] `POST /bookings` returns 201 or 409
- [ ] Idempotency keys make retries safe
- [ ] Traces, metrics and logs visible locally, `trace_id` on request logs
- [ ] A runbook for each of the 3 alarms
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

## Test results

- Phase 1: 11 of 11 Vitest tests pass. Lint and type check are clean.

## Open issues

None.

## Next step

Phase 2: booking API.
