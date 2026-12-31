#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
sha256sum --status -c <<'EXPECTED'
7078a25ef3df6c45a4c96e49340338f9e6077f6a8f1b3d6364e9db2bfa94cfc9  ../pilot701/offline.py
2612573e1bb00e7d61abe291a4d8006702ee287dcc8f7e62e5a52bc2cbd205a1  work/app/admin/platform/go-live/first-z03-actions.ts
a35f4f1eb4a01e967ecdc30c73ff464b6c256a8527f0cdd97fba3de1e9e98529  work/__tests__/first-z03-owner-ui.test.ts
EXPECTED
cd work
env -i HOME="$PWD/../tmp" TMPDIR="$PWD/../tmp" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin NODE_DISABLE_COMPILE_CACHE=1 python3 -IB ../../pilot701/offline.py node --max-old-space-size=270 /tmp/gridex-bild536/node_modules/vitest/vitest.mjs run --configLoader runner --config ../vitest.config.mjs --reporter verbose __tests__/first-z03-owner-ui.test.ts __tests__/first-z03-platform-selection.test.ts
