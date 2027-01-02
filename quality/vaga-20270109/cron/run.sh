#!/usr/bin/env bash
# PostgreSQL 17 + pg 8.16.3, a local test database, loopback only.
set -euo pipefail
dir="$(mktemp -d /dev/shm/gridex-cron-XXXXXXXX)"
trap 'if [[ -f "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m immediate -w stop; fi; rm -rf -- "$dir"' EXIT
ln -s "${GRIDEX_PG_MODULES:?absolute path to node_modules with pg}" "$dir/node_modules"
umask 077
openssl rand -hex 32 > "$dir/pass"
GOMAXPROCS=2 node quality/vaga-20270109/cron/bundle.cjs "$dir/routes.cjs"
initdb -D "$dir/data" --no-sync --pwfile="$dir/pass" --auth-local=reject --auth-host=scram-sha-256 --username=postgres --encoding=UTF8 --locale=C
pg_ctl -D "$dir/data" -l "$dir/server.log" -o "-h 127.0.0.1 -p 54893 -k '' -F -c shared_buffers=32MB -c max_connections=60 -c max_locks_per_transaction=1024" -w start || { tail -12 "$dir/server.log"; exit 1; }
export GRIDEX_CRON_DATABASE="$dir" GRIDEX_LOCAL_CRON_LOAD=1
export MALLOC_ARENA_MAX=2 RAYON_NUM_THREADS=1
export NODE_OPTIONS="--max-old-space-size=640 --require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs"
node_modules/.bin/vitest run --config quality/vaga-20270109/cron/vite.config.ts --maxWorkers=1 --disableConsoleIntercept --pool=forks
