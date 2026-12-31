#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
exec 8>>/tmp/gridex-heavy820.lock; flock 8
cd "${1:?}"
env -i HOME="$PWD" TMPDIR="$PWD" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin   python3 -IB ../../pilot701/offline.py python3 -IB ../rules.py node --max-old-space-size=440 /tmp/gridex-legacy722/node_modules/vitest/vitest.mjs run --config ../vitest.config.mjs
