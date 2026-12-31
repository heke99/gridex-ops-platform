#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
sha256sum --status -c <<< 'dd4ac72a52f8cec809a63aaa417bd257cb9bd6c54b47bb14b53658cf2085bd91  ../mail917/files.sha256'
(cd ../mail917 && sha256sum --status -c files.sha256)
exec env -i PATH=/usr/bin:/bin LANG=C.UTF-8 TZ=UTC HOME="$PWD" python3 -IB ../pilot701/offline.py /opt/codex/runtimes/codex-primary-runtime/dependencies/node/bin/node probe.cjs
