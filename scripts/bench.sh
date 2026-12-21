#!/usr/bin/env bash
# Runs one k6 benchmark against the local stack and saves the measured result.
# Usage: scripts/bench.sh race|latency
set -euo pipefail
cd "$(dirname "$0")/.."

compose() { docker compose --profile otel --profile load "$@"; }
sql() { compose exec -T db psql -U scheduler -qAtc "$1"; }
k6() { compose run --rm -T k6 run --quiet "$@" 2>/dev/null | tail -1; }

case "${1:-}" in
  race)
    sql "TRUNCATE bookings"
    result=$(k6 /load/race.js)
    overlaps=$(sql "SELECT count(*) FROM bookings a JOIN bookings b
      ON a.id < b.id AND a.status = 'confirmed' AND b.status = 'confirmed'
      AND (a.room_id = b.room_id OR a.moderator_id = b.moderator_id) AND a.during && b.during")
    rows=$(sql "SELECT count(*) FROM bookings WHERE status = 'confirmed'")
    node scripts/save-result.js race "$result" "{\"overlaps\": $overlaps, \"bookingsInDatabase\": $rows}"
    [ "$overlaps" = 0 ] || { echo "double bookings found" >&2; exit 1; }
    ;;
  latency)
    sql "TRUNCATE bookings"
    result=$(k6 -e "DURATION=${DURATION:-60s}" /load/steady.js)
    node scripts/save-result.js latency-local "$result" '{"targetP95Ms": 150}'
    ;;
  *)
    echo "usage: $0 race|latency" >&2
    exit 2
    ;;
esac
