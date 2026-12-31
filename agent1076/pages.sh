#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
private=$PWD
cd /tmp/gridex-bild536
env -i PRIVATE_LOCAL="$private" HOME="$private/tmp" TMPDIR="$private/tmp" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL='' GIT_OPTIONAL_LOCKS=0 NODE_DISABLE_COMPILE_CACHE=1 flock -n /tmp/gridex-heavy820.lock python3 -IB "$private"/../pilot701/offline.py node --max-old-space-size=440 /tmp/gridex-bild536/node_modules/vitest/vitest.mjs run --configLoader runner --config "$private/pages.config.mjs" --reporter default __tests__/admin-system-health-dashboard.test.ts __tests__/admin-system-health-api-errors.test.ts __tests__/admin-remaining-pages-canonical-scope.test.ts
