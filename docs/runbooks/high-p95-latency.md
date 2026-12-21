# high-p95-latency

Fires when the p95 response time at the load balancer is above 150 ms.

## Symptom

Bookings still work but feel slow. The error rate may be normal.

## Where to look

1. **A slow trace.** In X-Ray, filter with `responsetime > 0.15` and open one trace. See which span
   takes the time:
   - `pg-pool.connect`: waiting for a free connection.
   - `pg.query:WITH` (the booking insert): waiting for a lock, or the database is slow.
   - Neither: the app itself is short of CPU.
2. **Database.** Check `CPUUtilization`, `CPUCreditBalance` and `DatabaseConnections` in RDS. A
   `db.t4g.micro` slows down sharply once its CPU credits are used up.
3. **Tasks.** Check `CPUUtilization` for the ECS service.
4. **Locks.** While it is slow, run this on the database:

   ```sql
   SELECT pid, pg_blocking_pids(pid) AS blocked_by, now() - query_start AS waiting, query
   FROM pg_stat_activity WHERE cardinality(pg_blocking_pids(pid)) > 0;
   ```

## Likely causes and fixes

| Evidence                                      | Cause                                      | Fix                                                                                    |
| --------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------- |
| Long `pg-pool.connect` spans                  | Pool too small for the traffic             | Raise `DB_POOL_MAX`, but keep tasks x pool below `max_connections`.                    |
| Inserts that take almost exactly 1 second     | Deadlocks, broken after `deadlock_timeout` | Some code writes bookings without locking the room, then the moderator. Fix the order. |
| Many inserts waiting on one room or moderator | A burst on one slot, queued on purpose     | Usually clears by itself. Find the client that keeps retrying.                         |
| CPU credits near zero                         | Database too small                         | Use a larger instance class.                                                           |
| High task CPU                                 | Too few tasks                              | Raise `desired_count`.                                                                 |

## Confirm the fix

The p95 stays below 150 ms for 5 minutes and new traces show short database spans.
