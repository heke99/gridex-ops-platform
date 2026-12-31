#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
env -i NODE_DISABLE_COMPILE_CACHE=1 HOME="$PWD/tmp" TMPDIR="$PWD/tmp" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin flock -w 80 /tmp/gridex-heavy820.lock python3 -IB ../../pilot701/offline.py node --max-old-space-size=460 /tmp/gridex-bild536/node_modules/typescript/bin/tsc --noEmit -p alltypes.json
