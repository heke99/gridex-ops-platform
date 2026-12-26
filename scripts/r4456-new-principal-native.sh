#!/usr/bin/env bash
# r4456: 25.15. Runs scripts/r4456-new-principal-native.test.ts once on a new,
# empty PostgreSQL 17 with its own clock. initdb, pg_ctl and postgres must be in
# PATH, PG_MODULES must hold the driver pg and R4456_SIMULATED_ISSUER must be 0,
# 1 or 2. In 2 the meter values come from an unknown address. No TCP, no existing database. Fails unless every test ran.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${PG_MODULES:?}"
[[ "${R4456_SIMULATED_ISSUER:?}" =~ ^[012]$ ]]
[[ "$(postgres --version)" == *' 17.'* ]] || { echo 'PostgreSQL 17 krävs' >&2; exit 1; }

root=$(mktemp -d /tmp/gridex-new-principal-XXXXXX)
port=55432
finish() {
  pg_ctl -D "$root/data" -m immediate -w stop >/dev/null 2>&1 || true
  rm -rf "$root"
}
trap finish EXIT

printf 0 > "$root/seconds"
chmod 600 "$root/seconds"
cc -shared -fPIC -O2 -Wall -Werror -o "$root/clock.so" scripts/native-stack/test-clock.c -ldl
initdb -D "$root/data" -U postgres --no-locale -E UTF8 --auth-local=trust --auth-host=reject --no-sync >/dev/null
GRIDEX_TEST_CLOCK_FILE="$root/seconds" LD_PRELOAD="$root/clock.so" \
  pg_ctl -D "$root/data" -l "$root/postgres.log" -w -o "-h '' -k $root -p $port -F -c max_locks_per_transaction=256" start >/dev/null

code=0
env -i HOME="$HOME" PATH="$PATH" LANG=C.UTF-8 CI="${CI:-}" NEXT_TELEMETRY_DISABLED=1 npm_config_offline=true \
  NODE_PATH="$PG_MODULES" R4456_NATIVE_SOCKET="$root" R4456_NATIVE_PORT="$port" \
  R4456_SIMULATED_ISSUER="$R4456_SIMULATED_ISSUER" NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" \
  node_modules/.bin/vitest run --config scripts/r4456-new-principal-native.config.mts \
  --maxWorkers=1 --testTimeout=300000 --hookTimeout=600000 \
  --reporter=verbose --reporter=junit --outputFile.junit="$root/junit.xml" || code=$?
[[ "$code" == 0 ]] || { grep -E 'ERROR|FATAL|PANIC' "$root/postgres.log" | tail -20 >&2 || true; exit "$code"; }

python3 - "$root/junit.xml" "$R4456_SIMULATED_ISSUER" <<'PY'
import sys, xml.etree.ElementTree as tree
cases = list(tree.parse(sys.argv[1]).iter('testcase'))
bad = [case.get('name') for case in cases if any(case.find(tag) is not None for tag in ('skipped', 'failure', 'error'))]
# These steps run only here. A run without them proves nothing new.
steps = ['lämnar bara kundens Z03 till det simulerade nätbolaget', 'tar emot nätets bekräftelse från den simulerade brevlådan',
         'stoppar mätvärdena från en okänd adress före värden, underlag och utkast' if sys.argv[2] == '2'
         else 'tar emot första leveransdygnets kvartar och öppnar fakturaunderlaget']
missing = [step for step in steps if not any(step in case.get('name', '') for case in cases)]
if bad or missing:
    sys.exit('Alla prov kördes inte: %s' % (bad + missing))
print('%d prov kördes' % len(cases))
PY
