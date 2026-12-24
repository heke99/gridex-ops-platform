#!/usr/bin/env bash
# CI runner for .github/workflows/native-proofs.yml. Disposable local stack only.
# usage: native-proofs-ci-run.sh <outdir> <vitest config> [vitest args...]
# Always exits 0 after vitest; scripts/native-proofs-ci-receipt.py judges the result.
set -euo pipefail
( while sleep 5; do if grep -qE '^psql:.*ERROR' "$RUNNER_TEMP/native-proofs-replay.log" 2>/dev/null; then grep -E '^psql:.*ERROR|^(CONTEXT|DETAIL|HINT):|^PL/pgSQL' "$RUNNER_TEMP/native-proofs-replay.log" | cut -c1-500 | head -20 > /dev/stderr; break; fi; done ) &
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

code=0
npx vitest run --config "$cfg" \
  --reporter=default --reporter=junit --reporter=json \
  --outputFile.junit="$out/native-junit.xml" \
  --outputFile.json="$out/native-results.json" \
  "$@" > "$out/native.log" 2>&1 || code=$?
echo "$code" > "$out/vitest-exit"
docker rm -f native-proofs-mail > /dev/null 2>&1 || true
exit 0
