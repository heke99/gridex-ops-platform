set -eu
umask 077
cd "$(dirname "$0")"
sha256sum --status -c frozen.sha256
for step in normal other negative; do
 env -i HOME="$PWD/tmp" TMPDIR="$PWD/tmp" LANG=C.UTF-8 TZ=UTC PATH=/workspace/gridex-kontroll/runtime/node_modules/node/bin:/usr/bin:/bin NODE_DISABLE_COMPILE_CACHE=1 GIT_ALLOW_PROTOCOL='' GIT_OPTIONAL_LOCKS=0 GIT_NO_LAZY_FETCH=1 python3 -IB ../pilot701/offline.py node --max-old-space-size=280 verify.cjs "$step"
done
sha256sum --status -c frozen.sha256
