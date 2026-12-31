#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
base=$PWD
cd /tmp/gridex-maintenance870
printf '{"actors":[],"unidentified":[],"gridOwners":[],"snapshotHash":"%s"}' "$(printf "offline synthetic empty"|sha256sum|cut -d' ' -f1)" | env -i HOME="$base" TMPDIR="$base" NODE_PATH="$PWD/node_modules" NODE_DISABLE_COMPILE_CACHE=1 LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin python3 -IB "$base"/../pilot701/offline.py node --max-old-space-size=320 "$base"/app.cjs | python3 -IB -c 'import json,sys,collections; print(sys.stdin.readline().rstrip()); d=json.load(sys.stdin); print(len(d["records"]), collections.Counter((v["messageFamily"],v["subaddress"] is None) for row in d["records"] for v in row["routes"])); print(d["files"])'
