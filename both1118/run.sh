#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
sha256sum --status -c <<'EXPECTED'
7078a25ef3df6c45a4c96e49340338f9e6077f6a8f1b3d6364e9db2bfa94cfc9  ../pilot701/offline.py
024031afb5b7caddbaea18e00a41ad7fed81a4f44fc4e5bf0fe8229525e98a0f  ../first1076/v2/work/lib/email/sendCompanyEmail.ts
07f6d00792df2faade902a112cc455792459a4b01e47b734b9e3452772f42b19  ../first1076/v2/work/__tests__/signed-contract-blocked-mail.test.ts
EXPECTED
t=work/__tests__/signed-contract-blocked-mail.test.ts
cmp -n "$(stat -c %s ../first1076/v2/$t)" ../first1076/v2/$t $t
cd work
env -i HOME="$PWD/../tmp" TMPDIR="$PWD/../tmp" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin NODE_DISABLE_COMPILE_CACHE=1 python3 -IB ../../pilot701/offline.py node --max-old-space-size=290 /tmp/gridex-bild536/node_modules/vitest/vitest.mjs run --configLoader runner --config ../vitest.config.mjs --reporter verbose __tests__/signed-contract-blocked-mail.test.ts
