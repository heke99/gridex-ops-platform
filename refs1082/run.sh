#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
mkdir -p tmp out/node_modules/server-only
# Next substitutes its server-only/empty.js for this marker in server components.
ln -sfn "$PWD/node_modules/next/dist/compiled/server-only/empty.js" out/node_modules/server-only/index.js
env -i HOME="$PWD/tmp" TMPDIR="$PWD/tmp" TZ=UTC NODE_DISABLE_COMPILE_CACHE=1 PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin python3 -IB ../pilot701/offline.py bash -euc '
node --max-old-space-size=280 node_modules/typescript/bin/tsc --target es2022 --module commonjs --moduleResolution node --jsx react-jsx --esModuleInterop --strict --skipLibCheck --types react,react-dom,node --noEmitOnError --outDir out *.tsx
node --test --test-reporter spec out/*.test.js'
