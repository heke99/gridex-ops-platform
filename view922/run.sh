#!/bin/bash
umask 077
set -eu
cd "$(dirname "$0")"
exec python3 -IB /tmp/xml489-eHsS4wqe/offline.py bash -eu -c '
export HOME="$PWD" TMPDIR="$PWD" NODE_DISABLE_COMPILE_CACHE=1
node --max-old-space-size=320 node_modules/typescript/bin/tsc --target es2022 --module commonjs --moduleResolution node --jsx react-jsx --esModuleInterop --strict --skipLibCheck --types react,react-dom,node --noEmitOnError --outDir out FirstSupplyReview.tsx examples.test.tsx
node --test --test-reporter spec out/examples.test.js
'
