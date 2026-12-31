#!/bin/bash
set -eu
umask 077
cd "$(dirname "$0")"
exec env -i PATH="/usr/bin:/bin" LANG="C.UTF-8" HOME="$PWD" TZ=UTC /usr/bin/python3 -IB ../pilot701/offline.py /opt/codex/runtimes/codex-primary-runtime/dependencies/node/bin/node receipt-check.cjs
