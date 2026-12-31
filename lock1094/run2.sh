#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
sha256sum --status -c <<'SOURCES'
03ebf2c599604b64525cda91edb5609db26c6d8d96918f6237a37a1de54efc51  ../confirmed930/confirmation-preview.sql
5e4ee020d67fee8f2aae354ddb0df29989361317d3a627a4a42f974771bef959  ../mail914/files.sha256
69d28eedeb83c411c90f41a9b4f7f6a0c63d771586ceea84805f34b6db6ad3ca  ../contact923/files.sha256
SOURCES
for path in ../mail914 ../contact923 ../owner905 ../z03912; do (cd "$path" && sha256sum --status -c files.sha256); done
exec env -i PATH=/usr/bin:/bin LANG=C.UTF-8 TZ=UTC HOME="$PWD" python3 -IB ../pilot701/offline.py python3 -IB probe2.py --private
