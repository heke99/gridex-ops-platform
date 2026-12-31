#!/bin/bash
set -eu
umask 077
cd "$(dirname "$0")"
exec env -i HOME="$PWD" LANG=C.UTF-8 TZ=UTC PATH=/usr/bin:/bin RELEASE905_REPO="${RELEASE905_REPO:-/tmp/gridex-maintenance870}" python3 -IB ../pilot701/offline.py python3 -IB verify.py "$@"
