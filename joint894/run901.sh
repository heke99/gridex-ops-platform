#!/bin/bash
set -eu
umask 077
cd "$(dirname "$0")"
exec 8>>/tmp/gridex-heavy820.lock; flock 8
exec env -i HOME="$PWD" LANG=C.UTF-8 TZ=UTC TMPDIR="$PWD" NODE_DISABLE_COMPILE_CACHE=1 PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin \
  python3 -IB ../pilot701/offline.py node --max-old-space-size=440 joint901.cjs
