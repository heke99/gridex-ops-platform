#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
sha256sum --quiet -c hashes.txt
python3 -IB lock/vectors.py
exec env -i HOME="$PWD/tmp" TMPDIR="$PWD/tmp" NODE_DISABLE_COMPILE_CACHE=1 LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin python3 -IB ../pilot701/offline.py node --max-old-space-size=295 /tmp/gridex-bild536/node_modules/vitest/vitest.mjs run --config lock/compare.config.mjs --reporter=verbose
