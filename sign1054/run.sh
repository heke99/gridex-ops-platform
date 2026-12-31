#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
python3 -IB prepare.py
mkdir -p tmp
if ! test -L node_modules; then ln -s /tmp/gridex-bild536/node_modules node_modules;fi
cd work
env -i HOME="$PWD/../tmp" TMPDIR="$PWD/../tmp" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin python3 -IB ../../pilot701/offline.py python3 -IB ../../start939/rules.py node --max-old-space-size=440 /tmp/gridex-bild536/node_modules/vitest/vitest.mjs run --config ../vitest.config.mjs
