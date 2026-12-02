# Shared parameters for the owned native stack. Every value can be overridden by the caller;
# the defaults reproduce the original np-* stack exactly.
#   NATIVE_SCRATCH   scratch root (default: the original session scratchpad)
#   NATIVE_PREFIX    container/volume name prefix (default np)
#   NATIVE_STATE     state dir with .dbpw .jwtsec2 .svc .anon, pki/, harness/, evidence/ (default $NATIVE_SCRATCH/native-proofs2)
#   NATIVE_TREE      worktree mounted into the runner (default $NATIVE_SCRATCH/wt-np2)
#   NATIVE_BIN       directory with the postgrest binary (default $NATIVE_SCRATCH/e66-run/bin)
#   NATIVE_NODE_MODULES  node_modules mounted read-only into the runner (default $NATIVE_SCRATCH/wt-spot/node_modules)
#   NATIVE_RUNNER_IMAGE  runner image, Node 22 + psql (default e66c-runner:local)
#   NATIVE_EXTRA_ENV  extra NAME=value pairs passed to the runner (default none)
#   NATIVE_PG_CONFIG_ARGS extra postgres args before -c (default "-D /etc/postgresql")
S=${NATIVE_SCRATCH:-/tmp/claude-0/-home-user-gridex-ops-platform/e83e2cad-fc09-5338-b1a6-c24ca003ab97/scratchpad}
P=${NATIVE_PREFIX:-np}
N=${NATIVE_STATE:-$S/native-proofs2}
E_BIN=${NATIVE_BIN:-$S/e66-run/bin}
NATIVE_TREE=${NATIVE_TREE:-$S/wt-np2}
NATIVE_NODE_MODULES=${NATIVE_NODE_MODULES:-$S/wt-spot/node_modules}
NATIVE_RUNNER_IMAGE=${NATIVE_RUNNER_IMAGE:-e66c-runner:local}
NATIVE_PG_CONFIG_ARGS=${NATIVE_PG_CONFIG_ARGS--D /etc/postgresql}
