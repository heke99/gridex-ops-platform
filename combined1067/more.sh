#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
sha256sum --quiet -c inputs.sha256
echo '012a6917aed52c4a56f533aa0ecbf1d990f958e1ef9993814339831123c6a0c8  ../sign1056/pdf.cjs'|sha256sum --quiet -c
function run_isolated_local_node() {
 env -i HOME="$PWD/tmp" TMPDIR="$PWD/tmp" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL='' GIT_OPTIONAL_LOCKS=0 python3 -IB ../pilot701/offline.py node "$@"
}
if test "$1" = pdf; then
 run_isolated_local_node --max-old-space-size=440 pdf.cjs
elif test "$1" = types; then
 run_isolated_local_node --max-old-space-size=1250 types.cjs
else exit 2; fi
