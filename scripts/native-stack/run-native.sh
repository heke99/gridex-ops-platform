#!/usr/bin/env bash
# usage: run-native.sh <label> <config.ts|-> <test files...>  (runs in runner container sharing np-db netns; logs in evidence/)
S=/tmp/claude-0/-home-user-gridex-ops-platform/e83e2cad-fc09-5338-b1a6-c24ca003ab97/scratchpad; N=$S/native-proofs2
label=$1; cfg=$2; shift 2
tree=${NATIVE_TREE:-$S/wt-np2}
cfgarg=""; [ "$cfg" != "-" ] && cfgarg="--config $cfg"
cmd="cd /work/native && env -i HOME=/tmp PATH=/usr/local/bin:/usr/bin:/bin TZ=UTC GRIDEX_NATIVE_STATUS=/harness/native-status.json NODE_EXTRA_CA_CERTS=/harness/pki/ca.pem GRIDEX_MAIL_HOST=127.0.0.1 node node_modules/vitest/vitest.mjs run --no-cache --pool=forks --maxWorkers=1 $cfgarg $*"
echo "$cmd" > $N/evidence/$label.cmd
docker run --rm --network container:np-db -v $tree:/work/native -v $S/wt-spot/node_modules:/work/native/node_modules:ro -v $N:/harness:ro e66c-runner:local sh -c "$cmd" > $N/evidence/$label.log 2>&1
echo "exit $?" >> $N/evidence/$label.log
sed 's/\x1b\[[0-9;]*m//g' $N/evidence/$label.log | grep -E 'Tests |Test Files|^exit'
