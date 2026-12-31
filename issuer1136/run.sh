#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
sha256sum --status -c inputs.sha256
cat __tests__/ediel-issuer-review-server.test.ts disconnect.inc > __tests__/receipt.test.ts
exec env -i HOME="$PWD" TMPDIR="$PWD" NODE_DISABLE_COMPILE_CACHE=1 LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin python3 -IB ../pilot701/offline.py node --max-old-space-size=245 /tmp/gridex-maintenance870/node_modules/vitest/vitest.mjs run --config vitest.config.mjs --reporter=verbose __tests__/receipt.test.ts
