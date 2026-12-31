#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
mkdir -p tmp
if ! test -L node_modules; then ln -s /tmp/gridex-bild536/node_modules node_modules; fi
if test -f inputs.sha256; then sha256sum --quiet -c inputs.sha256; fi
mode="${1:-memory}"
if test "$mode" = 'retention'; then
 cases=(__tests__/ops-api-contract-retention-guard-forward.test.ts)
elif test "$mode" = 'memory'; then
 cases=(__tests__/contract-contact-order.test.ts __tests__/offer-switch-start.test.ts __tests__/r4456-contract-early-start.test.ts __tests__/r4456-early-start-request.test.ts __tests__/signature-email-dispatch.test.ts __tests__/signature-public-url.test.ts __tests__/takeover-stockholm-calendar-defaults.test.ts)
else
 echo 'Select memory or retention' >&2
 exit 2
fi
cd work
env -i HOME="$PWD/../tmp" TMPDIR="$PWD/../tmp" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL='' GIT_OPTIONAL_LOCKS=0 python3 -IB ../../pilot701/offline.py node --max-old-space-size=440 /tmp/gridex-bild536/node_modules/vitest/vitest.mjs run --configLoader runner --config ../vitest.config.mjs "${cases[@]}"
