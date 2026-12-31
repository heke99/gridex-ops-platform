#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
bash run.sh
exec env -i HOME="$PWD" LANG=C.UTF-8 PATH=/usr/bin:/bin python3 -IB ../pilot701/offline.py /opt/codex/runtimes/codex-primary-runtime/dependencies/node/bin/node /tmp/gridex-maintenance870/node_modules/typescript/bin/tsc --noEmit --target es2022 --strict --skipLibCheck --module Node16 --moduleResolution Node16 --typeRoots /tmp/gridex-maintenance870/node_modules/@types --types node lib/auth/signingOrigin.ts lib/customer-contracts/signingOrigin.ts
