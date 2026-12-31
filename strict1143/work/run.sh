#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
sha256sum --status -c <<< "7078a25ef3df6c45a4c96e49340338f9e6077f6a8f1b3d6364e9db2bfa94cfc9  ../../pilot701/offline.py"
exec env -i HOME="$PWD" TMPDIR="$PWD" NODE_DISABLE_COMPILE_CACHE=1 LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin python3 -IB ../../pilot701/offline.py node --max-old-space-size=245 /tmp/gridex-bild536/node_modules/vitest/vitest.mjs run --config vitest.config.mjs --reporter=verbose __tests__/customer-data-task-strict.test.ts
