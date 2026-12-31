#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"/work
env -i NODE_DISABLE_COMPILE_CACHE=1 HOME="$PWD/../tmp" TMPDIR="$PWD/../tmp" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL='' GIT_OPTIONAL_LOCKS=0 python3 -IB ../../pilot701/offline.py node --max-old-space-size=300 /tmp/gridex-bild536/node_modules/vitest/vitest.mjs run --configLoader runner --config ../vitest.config.mjs --reporter verbose __tests__/switch-account-check.test.ts
