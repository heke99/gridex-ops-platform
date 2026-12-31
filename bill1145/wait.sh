#!/bin/bash
set -euo pipefail
umask 077
cd -- "$(dirname "$0")"
sha256sum --status -c inputs.sha256
env -i HOME="$PWD" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin GIT_OPTIONAL_LOCKS=0 GIT_ALLOW_PROTOCOL='' GIT_NO_LAZY_FETCH=1 NODE_DISABLE_COMPILE_CACHE=1 flock -w 360 -E 75 /tmp/gridex-heavy820.lock python3 -IB ../pilot701/offline.py python3 -IB run.py run
