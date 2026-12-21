# booking-failure-spike

Fires when `booking_failures` is above 100 in 5 minutes. The threshold is a starting guess. Set it
again once there is real traffic to compare with.

## Symptom

Many bookings are not being created. The metric has a `reason`:

- `conflict`: the slot was taken and the client got a 409. The system is working as designed, but
  something is asking for the same slots again and again.
- `error`: the booking failed unexpectedly and the client got a 500.

## Where to look

1. **Which reason.** Graph `booking_failures` by `reason` in the `FocusGroupScheduler` namespace.
2. **If it is `error`,** `high-5xx-rate` is probably firing too. Follow that runbook.
3. **If it is `conflict`,** find the busiest slots in Logs Insights:

   ```
   filter msg = "booking rejected"
   | stats count(*) as attempts by roomId, moderatorId, start
   | sort attempts desc | limit 20
   ```

## Likely causes and fixes

| Evidence                                      | Cause                                | Fix                                                                                  |
| --------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------ |
| One slot, a steady stream of attempts         | A client retries every 409           | Fix the client. A 409 is final, so it should offer another time.                     |
| Many slots, one moderator                     | A moderator is assigned to two sites | Correct the assignments, or cancel the wrong bookings.                               |
| Many slots, right after a schedule was opened | Real demand                          | No fix needed. Think about raising the threshold.                                    |
| Conflicts on slots that look free             | A long booking that covers them      | Look at `GET /facilities/<id>/schedule?date=...`, then cancel it if it is a mistake. |

Cancel a booking, which frees its slot straight away:

```bash
curl -X POST http://<alb>/bookings/<id>/cancel
```

Do not delete rows or drop the exclusion constraints to make the alarm stop. The constraints are what
prevents double bookings.

## Confirm the fix

The metric falls below the threshold and a booking on a free slot returns 201.
