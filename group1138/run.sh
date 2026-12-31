#!/bin/bash
set -euo pipefail
umask 077
cd -- "$(dirname "$0")"
sha256sum --status -c inputs.sha256
env -i HOME="$PWD" TMPDIR="$PWD" TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin NODE_DISABLE_COMPILE_CACHE=1 python3 -IB ../pilot701/offline.py node --max-old-space-size=96 probe.cjs
