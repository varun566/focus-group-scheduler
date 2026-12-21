# high-5xx-rate

Fires when more than 1% of requests return a 5xx over 5 minutes.

## Symptom

Clients get `500 {"error":"internal_error"}` from the app, or 502, 503 or 504 from the load balancer.
A 409 is a normal answer and never counts here.

## Where to look

1. **App or load balancer?** In CloudWatch, compare `HTTPCode_Target_5XX_Count` (the app answered)
   with `HTTPCode_ELB_5XX_Count` (no healthy task answered).
2. **App logs.** In Logs Insights, on the `/ecs/focus-group-scheduler/app` log group:

   ```
   fields @timestamp, trace_id, err.code, err.message
   | filter level >= 50
   | sort @timestamp desc | limit 50
   ```

3. **One trace.** Open a `trace_id` from those logs in X-Ray. A slow or failed `pg.connect` or
   `pg-pool.connect` span means the database cannot be reached. A failed `pg.query` span means it
   was reached and refused the query.
4. **Readiness.** `curl http://<alb>/readyz` runs a query. `/healthz` does not, so `/healthz` working
   while `/readyz` fails points at the database.

## Likely causes and fixes

| Evidence                                            | Cause                        | Fix                                                                                                |
| --------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------- |
| `ECONNREFUSED`, `ENOTFOUND` or a connection timeout | Database down or unreachable | Check the RDS status and events. Check that the RDS security group allows the task security group. |
| `28P01` password authentication failed              | The password was rotated     | Force a new deployment, so that tasks read the current secret.                                     |
| `53300` too many connections                        | Too many tasks or pools      | Lower `DB_POOL_MAX` or the number of tasks.                                                        |
| Started right after a deploy                        | Bad release                  | Point the service at the previous task definition revision.                                        |
| Only load balancer 5xx                              | No healthy tasks             | Read the stopped reason in the ECS service events.                                                 |

Force a new deployment:

```bash
aws ecs update-service --cluster focus-group-scheduler --service focus-group-scheduler --force-new-deployment
```

## Confirm the fix

`/readyz` returns 200, a test booking returns 201 or 409, and the alarm goes back to OK. In the AWS
drill that took 8 minutes after `/readyz` recovered. `high-p95-latency` fires too during a database
outage, because requests wait for a connection timeout. The app opens new database connections by itself, so it needs no restart once the
database is back.
