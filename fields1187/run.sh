set -eu
umask 077
cd "$(dirname "$0")"
sha256sum --status -c <<'END'
7078a25ef3df6c45a4c96e49340338f9e6077f6a8f1b3d6364e9db2bfa94cfc9  ../pilot701/offline.py
END
env -i HOME="$PWD" TMPDIR="$PWD" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin NODE_DISABLE_COMPILE_CACHE=1 GIT_OPTIONAL_LOCKS=0 python3 -IB ../pilot701/offline.py node --max-old-space-size=320 fields.cjs
