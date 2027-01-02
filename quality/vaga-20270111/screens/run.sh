#!/usr/bin/env bash
# PostgreSQL 17 on loopback only. No project database or service credentials.
set -euo pipefail
umask 077
dir="$(mktemp -d /dev/shm/gridex-screens-XXXXXXXX)"
trap 'if [[ -f "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m immediate -w stop; fi; rm -rf -- "$dir"' EXIT
ln -s "${GRIDEX_PG_MODULES:?absolute path to node_modules with pg}" "$dir/node_modules"
openssl rand -hex 32 > "$dir/pass"
initdb -D "$dir/data" --no-sync --pwfile="$dir/pass" --auth-local=reject --auth-host=scram-sha-256 --username=postgres --encoding=UTF8 --locale=C
pg_ctl -D "$dir/data" -l "$dir/server.log" -o "-h 127.0.0.1 -p 54895 -k '' -F -c timezone=UTC -c wal_level=minimal -c max_wal_senders=0 -c max_wal_size=256MB -c min_wal_size=32MB -c jit=off -c autovacuum=off -c shared_buffers=16MB -c maintenance_work_mem=16MB -c max_connections=60 -c max_locks_per_transaction=1024" -w start
export GRIDEX_SCREEN_DATABASE="$dir" GRIDEX_SCREEN_TIMES=1
export RAYON_NUM_THREADS=1 GOMAXPROCS=1
pattern="5000 kunder"
memory=680
if [[ "${GRIDEX_FILTER_CHECK:-}" == "1" ]]; then
  pattern="Kundkortets filter"
  memory=1200
elif [[ "${GRIDEX_SCREEN_OPERATORS:-}" == "1" ]]; then
  pattern="tio handläggare"
  memory=1400
fi
export NODE_OPTIONS="--max-old-space-size=$memory --require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs"
node_modules/.bin/vitest run --pool=threads --reporter=verbose --maxWorkers=1 --config quality/vaga-20270111/screens/vite.config.ts -t "$pattern"
