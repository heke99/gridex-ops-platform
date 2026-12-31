#!/usr/bin/env bash
# 150 nätägare med tiden mätt, och två riktiga sessioner samtidigt, på en egen tom PostgreSQL 17.
# initdb, pg_ctl och postgres ska finnas i PATH och drivrutinen pg i PG_MODULES. Ingen TCP och ingen befintlig databas.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${PG_MODULES:?}"
out=$(mktemp -d /tmp/gridex-owner-routes-XXXXXX)
trap 'rm -rf "$out"' EXIT
export NATAGARE="${NATAGARE:-150}"
env -i HOME="$HOME" PATH="$PATH" LANG=C.UTF-8 CI="${CI:-}" NATAGARE="$NATAGARE" NODE_PATH="$PG_MODULES" OWNER_ROUTES_NATIVE=1 \
  NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" \
  node_modules/.bin/vitest run --config scripts/r4456-owner-routes-native.config.mts --maxWorkers=1 --hookTimeout=600000 \
  -t 'flyttar alla vägar från äldre registerrader|två sessioner' --reporter=verbose --reporter=junit --outputFile.junit="$out/junit.xml"
python3 - "$out/junit.xml" "$NATAGARE" <<'PY'
import sys, xml.etree.ElementTree as tree
wanted = ['flyttar alla vägar från äldre registerrader', 'två sessioner öppnar samma väg', 'två sessioner: en person stänger', 'två sessioner: två superadministratörer']
ran = [case.get('name') for case in tree.parse(sys.argv[1]).iter('testcase') if case.find('skipped') is None]
missing = [name for name in wanted if not any(name in case for case in ran)]
if missing: sys.exit('Alla prov kördes inte: %s' % missing)
print('%d prov kördes med %s nätägare' % (len(ran), sys.argv[2]))
PY

# Hela kedjan lägger först upp syntetiska mottagare och ett godkänt byte.
env -i HOME="$HOME" PATH="$PATH" LANG=C.UTF-8 CI="${CI:-}" NODE_PATH="$PG_MODULES" OWNER_ROUTES_NATIVE=1 \
  NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" \
  node_modules/.bin/vitest run --config scripts/r4456-owner-routes-native.config.mts --maxWorkers=1 --hookTimeout=600000 \
  __tests__/ediel-registry-send-chain.test.ts
