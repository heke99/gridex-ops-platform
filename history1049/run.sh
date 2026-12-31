#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
echo '7078a25ef3df6c45a4c96e49340338f9e6077f6a8f1b3d6364e9db2bfa94cfc9  ../pilot701/offline.py' | sha256sum --status -c
exec env -i HOME="$PWD" LANG=C.UTF-8 TZ=UTC PATH=/usr/local/bin:/usr/bin:/bin GIT_OPTIONAL_LOCKS=0 GIT_TERMINAL_PROMPT=0 NODE_DISABLE_COMPILE_CACHE=1 python3 -IB ../pilot701/offline.py python3 -IB verify.py
