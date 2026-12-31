#!/bin/bash
set -eu
umask 077
cd "$(dirname "$0")/b"
export NODE_PATH=/tmp/signed659-Wy2cQJ5A/b/node_modules
export TMPDIR="$PWD/../run" HOME="$PWD/../run" XDG_CACHE_HOME="$PWD/../run" XDG_CONFIG_HOME="$PWD/../run" NODE_DISABLE_COMPILE_CACHE=1
exec python3 -IB /tmp/xml489-eHsS4wqe/offline.py python3 -IB ../rules.py node /tmp/signed659-Wy2cQJ5A/b/node_modules/vitest/vitest.mjs run --config vitest.config.mjs "$@"
