#!/bin/bash
set -euo pipefail
umask 077
cd -- "$(dirname "$0")"
sha256sum --status -c <<< '7078a25ef3df6c45a4c96e49340338f9e6077f6a8f1b3d6364e9db2bfa94cfc9  ../pilot701/offline.py'
sha256sum --quiet -c mirror-final.sha256
env -i HOME="$PWD" LANG=C.UTF-8 TZ=UTC GIT_OPTIONAL_LOCKS=0 GIT_ALLOW_PROTOCOL='' GIT_NO_LAZY_FETCH=1 PATH=/opt/codex/runtimes/codex-primary-runtime/dependencies/node/bin:/usr/bin:/bin python3 -IB ../pilot701/offline.py python3 -IB launch-mirror-final.py "$@"
