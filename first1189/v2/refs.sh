set -eu
umask 077
cd "$(dirname "$0")"
sha256sum --status -c <<< '7078a25ef3df6c45a4c96e49340338f9e6077f6a8f1b3d6364e9db2bfa94cfc9  ../../pilot701/offline.py'
env -i HOME="$PWD" LANG=C.UTF-8 TZ=UTC GIT_OPTIONAL_LOCKS=0 GIT_ALLOW_PROTOCOL='' GIT_NO_LAZY_FETCH=1 PATH=/opt/codex/runtimes/codex-primary-runtime/dependencies/node/bin:/usr/bin:/bin NODE_PATH=/tmp/gridex-bild536/node_modules python3 -IB ../../pilot701/offline.py node --max-old-space-size=58 references.cjs
