#!/usr/bin/env bash
# Tillfällig databas för det lokala avslutsprovet. Ingen anslutning till projektets databas.
set -euo pipefail
umask 077
here="$(cd "$(dirname "$0")" && pwd)"
dir="$(mktemp -d /dev/shm/gridex-journey-XXXXXXXX)"
file="$(mktemp --suffix=.test.ts __tests__/pg17-XXXXXXXX)"
trap 'rm -f -- "$file"; if [[ -f "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m immediate -w stop; fi; rm -rf -- "$dir"' EXIT
node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))' > "$dir/pass"
initdb -D "$dir/data" --no-sync --pwfile="$dir/pass" --auth-local=reject --auth-host=scram-sha-256 --username=postgres --encoding=UTF8 --locale=C >/dev/null
pg_ctl -D "$dir/data" -l "$dir/server.log" -o "-h 127.0.0.1 -p 54879 -k '' -F -c timezone=UTC -c shared_buffers=16MB -c max_connections=12 -c max_locks_per_transaction=1024" -w start
export GRIDEX_JOURNEY_PG="$dir"
case "${1:-}" in
  "") suite=__tests__/r4456-z18v-two-companies.test.ts ;;
  --billing) suite=__tests__/r4456-two-company-chain.test.ts ;;
  *) exit 2 ;;
esac
cat "$here/pg17.inc" "$suite" > "$file"
NODE_OPTIONS="--max-old-space-size=1200 --require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" node_modules/.bin/vitest run --reporter=verbose --maxWorkers=1 --testTimeout=180000 --hookTimeout=180000 "$file"
