#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
env -i HOME="$PWD/tmp" TMPDIR="$PWD/tmp" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL='' GIT_OPTIONAL_LOCKS=0 python3 -IB ../pilot701/offline.py node --max-old-space-size=1250 types.cjs
