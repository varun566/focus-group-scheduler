# Human steps

These need your accounts, your money, your judgment, or real time passing. Steps 1
and 3 to 6 are done. Steps 2, 7 and 8 are not.

## 1. Push to GitHub (done 2026-12-21)

The repository is public, and all three CI jobs passed on the [first push](https://github.com/varun566/focus-group-scheduler/actions/runs/50899544920).

## 2. Collect 10 nights of flake results

The nightly job runs at 07:00 UTC on the default branch. Each night is 50 runs of each suite.

1. Done 2026-12-21: a [run started by hand](https://github.com/varun566/focus-group-scheduler/actions/runs/50900381986) had 0 flaky tests in 50 runs of each suite.
   It proves that the job works. It does not count as one of the 10 nights.
2. After 10 nights, read the results: `gh run list --workflow nightly-flakes.yml`. Each run has a
   `flakes.json` in its artifacts.
3. If the job opens an issue, write the root cause in it, fix it, and add both to the README.

You can say "0% across 500 runs" only after 10 clean nights.

## 3. Deploy to AWS (done 2026-12-21)

Steps 3 to 6 stay here in case you want to repeat them. Turn off any VPN first, because only your own
address is let in and a VPN can change it. A project from AWS's new sign-up is tied to one region, so
set `region` in `terraform.tfvars` to match it.

This costs money by the hour (load balancer, RDS, Fargate, public IPs), so plan to do steps 3 to 6 in
one sitting. You need the AWS CLI (`brew install awscli`), signed in to your own account.

```bash
cd infra
cp terraform.tfvars.example terraform.tfvars   # set allowed_cidrs to your own address
terraform init
terraform apply -target=aws_ecr_repository.app
```

Build and push the image. The tasks run on ARM, which is what an Apple Silicon Mac builds:

```bash
REPO=$(terraform output -raw ecr_repository_url)
aws ecr get-login-password | docker login --username AWS --password-stdin "${REPO%%/*}"
docker build --platform linux/arm64 -t "${REPO}:latest" .. && docker push "${REPO}:latest"
```

Create everything else. RDS takes several minutes:

```bash
terraform apply
export BASE=$(terraform output -raw url)
curl "$BASE/readyz"
```

`/readyz` must return `{"status":"ready"}`. If it does not, read the `/ecs/focus-group-scheduler/app` log
group first.

## 4. Measure latency on ECS (done 2026-12-21)

Run this from the repository root. It is the spec's benchmark: 50 requests per second for 5 minutes.

```bash
docker run --rm -v "$PWD/load:/load:ro" -e BASE="$BASE" -e DURATION=5m grafana/k6 run --quiet /load/steady.js | tail -1 | tee results/latency-ecs.json
```

- `latencyMs.p95` is your number. It includes the trip from your computer to AWS.
- Compare it with X-Ray (CloudWatch > X-Ray traces, service `focus-group-scheduler`, last 5 minutes)
  and with the load balancer's `TargetResponseTime` p95. Both leave out your internet connection, so
  they should be lower.
- Write all three in the README. If the p95 is above 150 ms, report that number.

## 5. Alarm drill (done 2026-12-21)

1. Keep traffic running in a second terminal, at a low rate:

   ```bash
   docker run --rm -v "$PWD/load:/load:ro" -e BASE="$BASE" -e RATE=2 -e DURATION=40m grafana/k6 run --quiet /load/steady.js
   ```

2. Stop the database and note the time. This takes a few minutes to finish:

   ```bash
   aws rds stop-db-instance --db-instance-identifier focus-group-scheduler
   ```

3. Watch the alarms. `high-5xx-rate` should go to ALARM, and so should `booking-failure-spike`:

   ```bash
   aws cloudwatch describe-alarms --query 'MetricAlarms[].[AlarmName,StateValue,StateUpdatedTimestamp]' --output table
   ```

4. Follow `docs/runbooks/high-5xx-rate.md` as if you did not know the cause. Correct the runbook wherever
   it was wrong or unclear.
5. Start the database, and note when the alarms return to OK:

   ```bash
   aws rds start-db-instance --db-instance-identifier focus-group-scheduler
   ```

6. Save screenshots of the alarm history and one failed trace in X-Ray.

## 6. Destroy the stack (done 2026-12-21)

```bash
terraform -chdir=infra destroy
```

Then check in the AWS console that no RDS instance or load balancer is left.

## 7. Run parallel agents and review their work

The resume says that you ran agents in separate worktrees and reviewed every diff. This repository was
built by one agent, one phase at a time, so that has not happened yet. These two tasks touch different
files:

```bash
git worktree add ../sched-moderators -b feat/moderator-schedule && (cd ../sched-moderators && claude)
git worktree add ../sched-https -b feat/https-listener && (cd ../sched-https && claude)
```

- `feat/moderator-schedule`: add `GET /moderators/:id/schedule`, with tests.
- `feat/https-listener`: add an optional ACM certificate and an HTTPS listener in `infra/`, with a
  Terraform test.

For each branch, read the whole diff, run the tests yourself, open a pull request and fill in **Verified**
and **Not verified** honestly. Bring these pull requests to the interview.

## 8. Update the resume

Replace every target with the number you measured. The README's results table has the local ones.
