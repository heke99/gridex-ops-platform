#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
sha256sum --status -c <<'EXPECTED'
7078a25ef3df6c45a4c96e49340338f9e6077f6a8f1b3d6364e9db2bfa94cfc9  ../pilot701/offline.py
EXPECTED
cd work
env -i HOME="$PWD/../tmp" TMPDIR="$PWD/../tmp" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin NODE_DISABLE_COMPILE_CACHE=1 python3 -IB ../../pilot701/offline.py node --max-old-space-size=270 /tmp/gridex-bild536/node_modules/vitest/vitest.mjs run --configLoader runner --config ../vitest.config.mjs --reporter verbose __tests__/monthly-metering-windows.test.ts
