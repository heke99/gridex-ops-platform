#!/usr/bin/env bash
# Endast den egna tillfälliga databasen. Inga anslutningsuppgifter från projektet.
set -euo pipefail
umask 077
dir="$(mktemp -d /dev/shm/gridex-spot-XXXXXXXX)"
trap 'if [[ -f "$dir/data/postmaster.pid" ]]; then pg_ctl -D "$dir/data" -m immediate -w stop; fi; rm -rf -- "$dir"' EXIT
node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))' > "$dir/pass"
initdb -D "$dir/data" --no-sync --pwfile="$dir/pass" --auth-local=reject --auth-host=scram-sha-256 --username=postgres --encoding=UTF8 --locale=C >/dev/null
pg_ctl -D "$dir/data" -l "$dir/server.log" -o "-h 127.0.0.1 -p 54876 -k '' -F -c shared_buffers=16MB -c max_connections=12 -c max_locks_per_transaction=1024" -w start
export GRIDEX_SPOT_DB="$dir" NODE_PATH="$PWD/node_modules"
node --require "$PWD/scripts/lib/unit-loopback-network-boundary.cjs" quality/vaga-20270113/spot.mjs
