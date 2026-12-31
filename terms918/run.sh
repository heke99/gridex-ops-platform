#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
sha256sum -c --status <<< '7078a25ef3df6c45a4c96e49340338f9e6077f6a8f1b3d6364e9db2bfa94cfc9  ../pilot701/offline.py'
(cd ../z03916 && sha256sum --status -c files.sha256)
git -C ../claim888 show 75b659c47d3d8d66a7e65bc20f0a041cb54a0c98:supabase/schema.sql | env -i HOME="$PWD" LANG=C.UTF-8 TZ=UTC PATH=/usr/bin:/bin python3 -IB ../pilot701/offline.py python3 -IB verify.py
