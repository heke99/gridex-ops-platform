#!/bin/bash
set -eu
set -o pipefail
umask 077
cd "$(dirname "$0")"
git -C /tmp/gridex-bild536 show 75b659c47d3d8d66a7e65bc20f0a041cb54a0c98:supabase/schema.sql | env -i NODE_PATH=/tmp/gridex-maintenance870/node_modules HOME="$PWD" LANG=C.UTF-8 TZ=UTC TMPDIR="$PWD" NODE_DISABLE_COMPILE_CACHE=1 PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin \
  python3 -IB ../pilot701/offline.py node --max-old-space-size=440 final.cjs
