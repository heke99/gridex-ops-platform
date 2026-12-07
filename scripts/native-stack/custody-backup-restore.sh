#!/usr/bin/env bash
# CUSTODY01.05: two isolated instances. A = running $NATIVE_PREFIX stack, B = ${NATIVE_PREFIX}b.
# 1 seed on A; 2 online pg_basebackup (stream WAL) + storage archive with and without xattrs while A keeps running;
# 3 start B from the backup only; restore files without xattrs -> verify (expects reads to fail);
# 4 restore files with xattrs -> verify (expects identical bytes). B is removed afterwards.
set -e
. "$(dirname "${BASH_SOURCE[0]}")/env.sh"
R="$(dirname "${BASH_SOURCE[0]}")/run-native.sh"; B=${P}b
bash "$R" custody-seed scripts/native-proofs.config.ts scripts/custody-backup-seed-native.test.ts
docker volume rm $B-backup >/dev/null 2>&1 || true; docker volume create $B-backup >/dev/null
docker run --rm --network container:$P-db -v $B-backup:/backup public.ecr.aws/supabase/postgres:17.6.1.084 \
  sh -c 'pg_basebackup -h 127.0.0.1 -p 54322 -U supabase_admin -D /backup/pgdata -Fp -X stream -c fast && chown -R 101:102 /backup/pgdata 2>/dev/null; true'
docker run --rm --network none -v $P-storagefiles:/s:ro -v $B-backup:/backup node:22-bookworm-slim sh -c 'cd /s && tar --xattrs --xattrs-include="*" -cf /backup/storage-xattrs.tar . && tar --no-xattrs -cf /backup/storage-plain.tar . && tar --xattrs -tvf /backup/storage-xattrs.tar >/dev/null'
docker volume rm $B-pgsrc >/dev/null 2>&1 || true; docker volume create $B-pgsrc >/dev/null
docker run --rm --network none -v $B-backup:/backup:ro -v $B-pgsrc:/to node:22-bookworm-slim sh -c 'cp -a /backup/pgdata/. /to/'
NATIVE_PREFIX=$B bash "$(dirname "${BASH_SOURCE[0]}")/stack.sh" $B-pgsrc >/dev/null
for mode in no-xattrs full; do
  docker run --rm --network none -v $B-storagefiles:/s -v $B-backup:/backup:ro node:22-bookworm-slim sh -c "rm -rf /s/* && cd /s && if [ $mode = full ]; then tar --xattrs --xattrs-include='*' -xpf /backup/storage-xattrs.tar; else tar --no-xattrs -xpf /backup/storage-plain.tar; fi"
  echo $mode > $N/custody-phase.txt
  NATIVE_PREFIX=$B bash "$R" custody-verify-$mode scripts/native-proofs.config.ts scripts/custody-backup-verify-native.test.ts
done
docker rm -f $B-mail $B-storage $B-gotrue $B-rest $B-db >/dev/null 2>&1 || true
docker volume rm $B-pgdata $B-storagefiles $B-backup $B-pgsrc >/dev/null 2>&1 || true
