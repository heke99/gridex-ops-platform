set -eu
offline() {
  env -i HOME="$PWD" TMPDIR="$PWD" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin python3 -IB ../pilot701/offline.py node --max-old-space-size=440 "$@"
}
offline node_modules/typescript/bin/tsc -p tsconfig.json >types.log 2>&1 || { head types.log; exit 1; }
offline node_modules/vitest/vitest.mjs run --config vitest.config.mjs probe.test.ts --reporter=verbose >run.log 2>&1 || { head -27 run.log;exit 1; }
tail -15 run.log
