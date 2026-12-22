#!/usr/bin/env bash
# Runs both suites RUNS times and compares the results. JOBS runs go in parallel,
# each with its own database (and its own port for the API suite).
set -euo pipefail
cd "$(dirname "$0")/.."
RUNS=${RUNS:-50}
export JOBS=${JOBS:-1}

rm -rf results/raw && mkdir -p results/raw
# "|| true": a failing run must not stop the loop. The summary step judges it.
seq "$RUNS" | xargs -P "$JOBS" -I{} sh -c \
  'npx vitest run --reporter=json --outputFile=results/raw/run-{}.json >/dev/null 2>&1 || true'
seq "$RUNS" | xargs -P "$JOBS" -I{} sh -c \
  'API_TEST_PORT=$((4200 + {})) PLAYWRIGHT_JSON_OUTPUT_NAME=results/raw/pw-run-{}.json \
   npx playwright test --project=api --reporter=json --output=test-results/{} >/dev/null 2>&1 || true'
node scripts/summarize-flakes.js results/raw/ "$RUNS"
