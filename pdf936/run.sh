#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
sha256sum --status -c <<< '7078a25ef3df6c45a4c96e49340338f9e6077f6a8f1b3d6364e9db2bfa94cfc9  ../pilot701/offline.py'
python3 -IB patch.py | cmp - integration.patch
env -i PATH=/usr/bin:/bin LANG=C.UTF-8 TZ=UTC HOME="$PWD" python3 -IB ../pilot701/offline.py /opt/codex/runtimes/codex-primary-runtime/dependencies/node/bin/node types.cjs
exec env -i PATH=/usr/bin:/bin LANG=C.UTF-8 TZ=UTC HOME="$PWD" python3 -IB ../pilot701/offline.py /opt/codex/runtimes/codex-primary-runtime/dependencies/node/bin/node probe.cjs
