# Focus Group Session Scheduler

A Node.js and TypeScript service that books focus group rooms and moderators at 8 facilities, each in its
own time zone. PostgreSQL makes double bookings impossible, even when many people ask for the same slot
at the same moment.

**Status:** tested locally and on AWS. The AWS stack was deployed, measured and destroyed on 2026-12-21, so
there is no public URL. Remaining work is in [HUMAN_STEPS.md](HUMAN_STEPS.md).

## Results

Rows marked AWS were measured on one Fargate task and a `db.t4g.micro` in us-east-2. All other rows were
measured on an Apple M4 Pro with the Docker stack in this repository.

| Check                                         | Target         | Measured                                                                      | Source                                           |
| --------------------------------------------- | -------------- | ----------------------------------------------------------------------------- | ------------------------------------------------ |
| Double bookings in 5,000 attempts             | 0              | 0                                                                             | [race.json](results/race.json)                   |
| Race responses                                | only 201 / 409 | 25 created, 4,975 conflicts, 0 other                                          | [race.json](results/race.json)                   |
| p95 booking latency, 50 requests/s, local     | under 150 ms   | 5.2 ms (3,001 bookings in 60 s)                                               | [latency-local.json](results/latency-local.json) |
| p95 booking latency, 50 requests/s, AWS       | under 150 ms   | 104 ms from a laptop, 9 ms in X-Ray (15,001 bookings in 5 min)                | [latency-ecs.json](results/latency-ecs.json)     |
| Flaky tests, 50 local runs of each suite      | 0              | 0 of 63 tests                                                                 | [flakes.json](results/flakes.json)               |
| Flaky tests, 500 runs of each suite on GitHub | 0              | 0 of 85 tests, in 10 batches on one day                                       | [flakes-500.json](results/flakes-500.json)       |
| Database outage, local                        | recovers       | error rate over 1% after 9.1 s, bookings work 0.5 s after the database starts | [drill-local.json](results/drill-local.json)     |
| Database outage, AWS                          | alarms fire    | all 3 fired, the first 2 min after bookings failed; no app restart            | [drill-aws.json](results/drill-aws.json)         |

The race makes 5,000 attempts, 500 at a time. It can create 25 bookings at most, because its 50 slots ask
each of 5 moderators to be in two rooms at once.

## Run it

You need Docker and Node.js 22.

```bash
npm ci
npm run stack:up          # page and API :3000, Postgres :5433, Grafana :3001
npm run check:telemetry   # follows one request through traces, logs and metrics
```

Open <http://localhost:3000> for the calendar. Click a slot to book it, click a booking to cancel it or to try
booking it again, and use the two buttons to send 500 requests for one slot or one request 5 times. **Reset demo** deletes every
booking. It exists only with `ALLOW_RESET=true`, which the local Docker stack sets and AWS does not. The page
is plain HTML and JavaScript in [public](public) and only calls the API below.

```bash
curl -X POST localhost:3000/bookings \
  -H 'content-type: application/json' -H 'idempotency-key: demo-1' \
  -d '{"roomId":1,"moderatorId":1,"start":"2027-03-01T14:00:00Z","end":"2027-03-01T15:00:00Z"}'
```

Send it again and you get the same booking. Send it with another key and you get a 409.

| Command                 | What it does                                                               |
| ----------------------- | -------------------------------------------------------------------------- |
| `npm run test:coverage` | Unit and integration tests. Fails below 80% coverage.                      |
| `npm run test:api`      | Playwright API tests against a real server                                 |
| `npm run test:ui`       | Playwright tests of the page. First run `npx playwright install chromium`. |
| `npm run bench:race`    | 5,000 attempts on 50 slots, then counts overlaps                           |
| `npm run bench:latency` | 50 requests per second for 60 seconds                                      |
| `npm run demo`          | A guided demo. Press Enter for each step.                                  |
| `npm run drill`         | Stops the database and checks detection and recovery                       |
| `npm run test:flakes`   | Both suites 50 times. Set `JOBS=5` to run five at once.                    |
| `npm run stack:down`    | Stops everything                                                           |

The benchmarks clear the bookings in the local database first.

## API

| Request                                  | Answers                                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `POST /bookings`                         | 201 created or replayed, 409 slot taken, 400 bad input, 422 unknown room or moderator, or a reused key |
| `GET /bookings/:id`                      | 200, 404                                                                                               |
| `POST /bookings/:id/cancel`              | 200, 404. The slot is free again at once.                                                              |
| `GET /facilities`                        | Facilities and their rooms                                                                             |
| `GET /moderators`                        | Moderators                                                                                             |
| `GET /facilities/:id/schedule?date=`     | One day in the facility's time zone. The default is today there.                                       |
| `GET /moderators/:id/schedule?date=&tz=` | One day of a moderator's bookings at all facilities, 400, 404. The defaults are today and `UTC`.       |
| `GET /healthz`, `GET /readyz`            | Process is up, database is reachable                                                                   |

## How it works

```mermaid
flowchart LR
  client[Client] --> alb[Load balancer] --> app[Fastify app]
  app --> db[(PostgreSQL 16<br/>exclusion constraints)]
  app -- OTLP --> adot[ADOT collector]
  adot --> xray[X-Ray traces]
  adot --> cw[CloudWatch metrics]
  alb -- 5xx and latency --> cw
  cw --> alarms[3 alarms, each with a runbook]
```

**No double bookings.** Two exclusion constraints on `bookings` reject a confirmed booking whose time
overlaps another one in the same room or with the same moderator. The app turns that error into a 409.
There is no "check, then insert" step in the app that could go wrong. The constraints cover only
confirmed bookings, so canceling one frees its slot.

**Safe retries.** A repeated request with the same `idempotency-key` returns the original booking. The
same key with a different request returns 422.

**Time zones.** Times are stored as instants and must arrive with an offset, so 01:30 on the night the
clocks go back is never ambiguous. Facility time is used only for display and for deciding where a
facility's day starts and ends, including days of 23 and 25 hours. A moderator
works in several zones, so `tz` sets the day for their schedule: `UTC` or a name such as
`America/New_York`. Offsets and short names such as `CET` are rejected.

**Observability.** Every request is one trace with its database spans, and each log line of the request
carries the `trace_id`. The runbooks are in [docs/runbooks](docs/runbooks).

## Two problems the tests found

1. **Every 409 closed a database connection.** node-postgres `pool.query()` throws away its connection
   after any error, even a constraint violation. Under load the client ran out of ports. The app now
   keeps healthy connections (`createDb` in [src/db.ts](src/db.ts)). In a database-only test, 5,000
   attempts went from 3.1 s to 0.13 s.
2. **Bursts on a new slot could deadlock.** Two inserts could each write a row, then wait for the other
   for a full second. Retries of one request could also get a 409 for their own booking. The insert now
   locks the room, then the moderator, so requests queue in one order
   ([src/bookings.ts](src/bookings.ts)). The constraints still guarantee correctness, and the locks only
   prevent the waiting.

## Limits

- There is no login, so Terraform refuses to open the load balancer to the whole internet.
- All facilities, rooms and moderators are synthetic, from [src/seed.ts](src/seed.ts).
- The load balancer uses plain HTTP by default, because HTTPS needs a domain name. Setting `certificate_arn` to an existing ACM certificate turns on HTTPS, which has not been tried on AWS yet.
- On a Mac with Docker Desktop, 2 of about 450 later runs of the suites each had one test stall for 5 seconds and time out. The cause is not proven. See [PROGRESS.md](PROGRESS.md).
- When 500 clients connect at the same instant, some wait about a second before the app gets to them.

More detail is in [PROGRESS.md](PROGRESS.md), including every decision that differs from the build plan.
