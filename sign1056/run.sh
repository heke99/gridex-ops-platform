#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
python3 -IB prepare.py
mkdir -p tmp work/lib/ediel/rules
test -L work/lib/ediel/rules/generated || ln -s /tmp/gridex-bild536/lib/ediel/rules/generated work/lib/ediel/rules/generated
function offline_run () {
 env -i HOME="$PWD/tmp" TMPDIR="$PWD/tmp" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL='' GIT_OPTIONAL_LOCKS=0 python3 -IB ../pilot701/offline.py node --max-old-space-size=440 "$@"
}
offline_run pdf.cjs
cd work
env -i HOME="$PWD/../tmp" TMPDIR="$PWD/../tmp" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin python3 -IB ../../pilot701/offline.py node --max-old-space-size=440 /tmp/gridex-bild536/node_modules/vitest/vitest.mjs run --config ../vitest.config.mjs
