#!/usr/bin/env bash
# CI runner for .github/workflows/native-proofs.yml. Disposable local stack only.
# usage: native-proofs-ci-run.sh <outdir> <vitest config> [vitest args...]
# Always exits 0 after vitest; scripts/native-proofs-ci-receipt.py judges the result.
set -euo pipefail
out=$1; cfg=$2; shift 2
mkdir -p "$out"
date -u +%Y-%m-%dT%H:%M:%SZ > "$out/started-at"

# The replay owner keeps its EXIT cleanup trap. Replay/status output can contain
# disposable credentials and is never uploaded.
source scripts/gridex-aud-003-clean-replay.sh > "$RUNNER_TEMP/native-proofs-replay.log" 2>&1
set +E; trap - ERR
# The sourced replay keeps its substituted migration set in place until EXIT.
# Suites read the committed migration originals, so restore them now (the EXIT
# trap restores the same bytes again).
git checkout -q HEAD -- supabase/migrations supabase/seed.sql
git clean -fdq -- supabase/migrations
git diff --quiet HEAD -- supabase/migrations supabase/seed.sql

export GRIDEX_NATIVE_STATUS="$RUNNER_TEMP/native-proofs-status.json"
supabase status -o json > "$GRIDEX_NATIVE_STATUS"
m="$PWD/supabase/migrations"
export GRIDEX_EDIEL_CASE_RESTORATION_SQL="$m/20260923180557_restore_customer_case_events_atomic_status.sql"
export GRIDEX_STAFF_REPLAY_ACL_SQL="$m/20261004100320_staff_assertion_replay_least_privilege.sql"
export GRIDEX_STAFF_CUSTOMER_RETENTION_READ_SQL="$m/20261004205603_staff_customer_retention_read_prerequisite.sql"
export GRIDEX_STAFF_ATTACHMENT_CARRIER_SQL="$m/20261004205816_support_attachment_quarantine_carrier.sql"

# Loopback mail harness (scripts/native-stack/mail-up.sh pattern): throwaway CA,
# auth disabled as scripts/helpers/natMailFixture.ts expects, GreenMail SMTPS 3465 / IMAPS 3993 on 127.0.0.1, trusted only via NODE_EXTRA_CA_CERTS.
pki="$RUNNER_TEMP/native-proofs-pki"
bash scripts/native-stack/gen-pki.sh "$pki" > /dev/null 2>&1
docker rm -f native-proofs-mail > /dev/null 2>&1 || true
docker run -d --name native-proofs-mail --network host -v "$pki/server.p12:/home/greenmail/greenmail.p12:ro" \
  -e GREENMAIL_OPTS='-Dgreenmail.setup.test.all -Dgreenmail.auth.disabled -Dgreenmail.hostname=127.0.0.1 -Dgreenmail.tls.keystore.file=/home/greenmail/greenmail.p12 -Dgreenmail.tls.keystore.password=changeit -Dgreenmail.users=mailer:mailpw@localhost,second:secondpw@localhost' \
  greenmail/standalone:2.1.15@sha256:309ba544ea482e5d4265d09921cdab07c8dad2cc4481d715c9b8ff5d3f0a149f > /dev/null
for _ in $(seq 1 60); do
  (exec 3<>/dev/tcp/127.0.0.1/3993) 2>/dev/null && (exec 3<>/dev/tcp/127.0.0.1/3465) 2>/dev/null && break
  sleep 2
done
export NODE_EXTRA_CA_CERTS="$pki/ca.pem" GRIDEX_MAIL_HOST=127.0.0.1

db=$(docker ps --format '{{.Names}}' | grep -m1 '^supabase_db_')
q() { docker exec "$db" psql -U supabase_admin -d postgres -At -F ' | ' "$@"; }
q -c "alter system set track_functions='all'" -c "alter system set pg_stat_statements.track='all'" -c "select pg_reload_conf()"
z() { npx vitest run --config "$cfg" --reporter=default --reporter=json --outputFile.json="$out/$1.json" "$2" > "$out/$1.log" 2>&1 || true; sed 's/\x1b\[[0-9;]*m//g' "$out/$1.log" | grep -E "✓|×|FAIL|Tests |DIAG" | cut -c1-900 | tail -${3:-30}; }
stat() {
  echo "DIAG-FUNC $1"; q -c "select schemaname||'.'||funcname,calls,round(total_time)||' tot',round(self_time)||' self' from pg_stat_user_functions order by self_time desc limit 45" -c "select 'TOT',schemaname||'.'||funcname,calls,round(total_time)||' tot',round(total_time/calls)||' per' from pg_stat_user_functions order by total_time desc limit 45"
  echo "DIAG-STMT $1"; q -c "select round(max_exec_time)||' max',round(total_exec_time)||' tot',calls,shared_blks_hit,left(regexp_replace(query,'\s+',' ','g'),420) from extensions.pg_stat_statements order by total_exec_time desc limit 45"
  echo "DIAG-SIZE $1"; q -c "select schemaname||'.'||relname,n_live_tup,seq_scan,seq_tup_read,idx_scan from pg_stat_user_tables order by seq_tup_read desc limit 30"
}
reset() { q -c "select pg_stat_reset()" -c "select extensions.pg_stat_statements_reset()" > /dev/null; }
Z=scripts/ediel-at-z10m-supplier-acceptance-native.test.ts
z fyll scripts/ediel-at-z02-supplier-native.test.ts 4
z fyll2 scripts/ediel-at-z14vh-z15v-esco-native.test.ts 4
z fyll3 scripts/ediel-tr-05-recovery-native.test.ts 4
reset; z efter $Z; stat EFTER
echo DIAG-AVBRUTNA; q -c "select direction,count(*) from public.ediel_messages group by 1"; docker logs "$db" 2>&1 | grep -E -A14 'canceling statement|deadlock' | cut -c1-500 | tail -160
cp "$out/efter.json" "$out/native-results.json"; exit 0
