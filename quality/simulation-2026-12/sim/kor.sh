#!/usr/bin/env bash
# Kör simuleringsfall bakom spärren i en separat arbetskopia: kor.sh <arbetskopia> <filfilter> [testnamn]
set -u; D=$(cd "$(dirname "$0")/.." && pwd); W=$1; F=$2; N=${3:-}
mkdir -p "$W/quality/simulation-2026-12/sim"; cp "$D"/sim/*.ts "$W/quality/simulation-2026-12/sim/"
cd "$W"; bash "$D/miljo/sim-exec.sh" node node_modules/vitest/vitest.mjs run --config quality/simulation-2026-12/sim/sim.config.ts "$F" ${N:+-t "$N"} 2>&1; R=$?
cp "$W"/quality/simulation-2026-12/bevis/*.json "$D/${SIM_BEVIS:-bevis-vag}/" 2>/dev/null; exit $R
