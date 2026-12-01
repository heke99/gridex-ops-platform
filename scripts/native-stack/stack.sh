#!/usr/bin/env bash
# usage: stack2.sh <replayed-volume>: np-db(54322) + PostgREST(54320) + GoTrue(9999) + storage-api(5000) + gateway(54321) + GreenMail, one netns, network none
set -e
S=/tmp/claude-0/-home-user-gridex-ops-platform/e83e2cad-fc09-5338-b1a6-c24ca003ab97/scratchpad; E=$S/e66-run; N=$S/native-proofs2
PW=$(cat $N/.dbpw); JWT=$(cat $N/.jwtsec2)
docker rm -f np-mail np-storage np-gotrue np-rest np-db >/dev/null 2>&1 || true
docker volume rm np-pgdata np-storagefiles >/dev/null 2>&1 || true; docker volume create np-pgdata >/dev/null; docker volume create np-storagefiles >/dev/null
docker run --rm --network none -v $1:/from:ro -v np-pgdata:/to node:22-bookworm-slim sh -c 'cp -a /from/. /to/'
docker run -d --name np-db --network none -e POSTGRES_PASSWORD=unused -v np-pgdata:/var/lib/postgresql/data public.ecr.aws/supabase/postgres:17.6.1.084 postgres -D /etc/postgresql -c listen_addresses=127.0.0.1 -c port=54322 >/dev/null
for i in $(seq 1 30); do sleep 2; docker exec np-db pg_isready -h 127.0.0.1 -p 54322 -q && break; done; sleep 4
cat > $N/native-status.json <<J
{"API_URL":"http://127.0.0.1:54321","SERVICE_ROLE_KEY":"$(cat $N/.svc)","ANON_KEY":"$(cat $N/.anon)"}
J
chmod 600 $N/native-status.json
docker run -d --name np-rest --network container:np-db -v $E/bin:/bin5:ro -v $N/harness:/harness:ro -e PGRST_DB_URI='postgres://authenticator@127.0.0.1:54322/postgres?sslmode=disable' -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET="$JWT" -e PGRST_SERVER_HOST=127.0.0.1 -e PGRST_SERVER_PORT=54320 --entrypoint sh node:22-bookworm-slim -c '/bin5/postgrest & exec node /harness/adapter2.mjs' >/dev/null
docker run -d --name np-gotrue --network container:np-db -e GOTRUE_API_HOST=127.0.0.1 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL=http://127.0.0.1:54321 -e GOTRUE_DB_DRIVER=postgres -e GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin:$PW@127.0.0.1:54322/postgres" -e GOTRUE_SITE_URL=http://127.0.0.1:3000 -e GOTRUE_JWT_SECRET=$JWT -e GOTRUE_JWT_EXP=3600 -e GOTRUE_JWT_AUD=authenticated -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated -e GOTRUE_JWT_ADMIN_ROLES=service_role -e GOTRUE_DISABLE_SIGNUP=false -e GOTRUE_MAILER_AUTOCONFIRM=true -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true supabase/gotrue:v2.188.1 >/dev/null
docker run -d --name np-storage --network container:np-db -v np-storagefiles:/var/lib/storage -e SERVER_HOST=127.0.0.1 -e SERVER_PORT=5000 -e ANON_KEY=$(cat $N/.anon) -e SERVICE_KEY=$(cat $N/.svc) -e AUTH_JWT_SECRET=$JWT -e JWT_SECRET=$JWT -e DATABASE_URL="postgres://supabase_storage_admin:$PW@127.0.0.1:54322/postgres" -e DATABASE_POOL_URL="postgres://supabase_storage_admin:$PW@127.0.0.1:54322/postgres" -e POSTGREST_URL=http://127.0.0.1:54320 -e PGRST_JWT_SECRET=$JWT -e STORAGE_BACKEND=file -e FILE_STORAGE_BACKEND_PATH=/var/lib/storage -e TENANT_ID=local -e REGION=local -e GLOBAL_S3_BUCKET=local -e FILE_SIZE_LIMIT=52428800 -e ENABLE_IMAGE_TRANSFORMATION=false -e DB_INSTALL_ROLES=false -e MULTI_TENANT=false supabase/storage-api:v1.54.1 >/dev/null
sleep 12
$N/mail-up.sh >/dev/null 2>&1 || true
echo STACK2_UP
