#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SUPABASE="$ROOT/supabase"
MIGRATIONS="$SUPABASE/migrations"
SEED="$SUPABASE/seed.sql"
LEDGER="$ROOT/scripts/gridex-aud-003-main-ledger.json"
HISTORY="$ROOT/scripts/migration-history-manifest.json"
HISTORY_ADDITIONS="$ROOT/scripts/migration-history-manifest.additions.json"
HISTORY_RUNTIME_ADDITIONS="$ROOT/scripts/migration-history-manifest.runtime.additions.json"
FOUNDATION_PLAN="$ROOT/scripts/gridex-aud-003-legacy-foundation.json"
FOUNDATION_ADDITIONS="$ROOT/scripts/gridex-aud-003-legacy-foundation.additions.json"
FOUNDATION_ORDER="$ROOT/scripts/gridex-aud-003-foundation-order.json"
NONCANONICAL="$ROOT/scripts/gridex-aud-003-noncanonical-artifacts.json"
FINGERPRINT_SQL="$ROOT/scripts/gridex-aud-003-schema-fingerprint.sql"
POA_LIVE_PREREQUISITE="$SUPABASE/bootstrap/20260824_powers_of_attorney_legal_bundle_version_document_prerequisite.sql"
POA_LIVE_PREREQUISITE_SHA256="57a0d0ec161d53ec4c938af7621dac4d23d9cd7c867a32129ee9868f0589e753"
INBOUND_DEDUPE_REPLAY_PREREQUISITE="$SUPABASE/bootstrap/20260902_inbound_email_dedupe_replay_prerequisite.sql"
INBOUND_DEDUPE_REPLAY_PREREQUISITE_SHA256="f41a8afa81c8e8327e89ae6a1a6c57b22d3bc9d0b94ea3af8891fa0cecb23f2a"
INBOUND_EDIEL_PIPELINE_REPLAY_PREREQUISITE="$SUPABASE/bootstrap/20260902_inbound_ediel_pipeline_replay_prerequisite.sql"
INBOUND_EDIEL_PIPELINE_REPLAY_PREREQUISITE_SHA256="9c896c658e924b96e3598b0b103ff74fd01ca24e117f7901707cbf3dfb32b64e"
GRID_OWNER_NAME_KEY_REPLAY_PREREQUISITE="$SUPABASE/bootstrap/20260902_grid_owner_name_key_replay_prerequisite.sql"
GRID_OWNER_NAME_KEY_REPLAY_PREREQUISITE_SHA256="4cedc24155993c8e61616769ec02b712542d69cf5cd91d3aafe4fe016345316d"
WHITE_LABEL_HYGIENE_REPLAY_SHIM="$SUPABASE/bootstrap/20260902_white_label_admin_membership_hygiene_replay_shim.sql"
WHITE_LABEL_HYGIENE_REPLAY_SHIM_SHA256="73db4904c17a721b756dfa56efc4e38005f46ea8d1e40d6d05f2367ce44ccf38"
EXPECTED_FINGERPRINT="1a52e159d53934109039f5b94d67ea7a9e066be13a058e2971d60cc325ed509c"
HOLD="$(mktemp -d)"
LEDGER_MARKERS="$(mktemp -d)"
SEED_BACKUP="$(mktemp)"
FOUNDATION_EXEC="$(mktemp)"
TIMESTAMP_EXEC="$(mktemp)"
SOURCE_RESTORE_REQUIRED=0
LOCAL_STACK_START_ATTEMPTED=0
# Fixed names only. They say where a replay stopped, never what a command printed.
REPLAY_STEP=preflight
REPLAY_INPUT=""
REPLAY_START_RECEIPT="$(mktemp)"
# Bash has restored the caller's own output when the EXIT trap runs. Remember
# the private file that a sourcing workflow redirected this replay to.
REPLAY_LOG=""
if [[ -e /proc/self/fd/2 ]]; then REPLAY_LOG="$(readlink /proc/self/fd/2)" || REPLAY_LOG=""; fi
# Supautils <=3.2.2 crashes on actual EXECUTE-denied calls for hint roles.
# The vendor-fixed image preserves the real 42501 and every RLS/ACL test.
# https://github.com/supabase/supautils/issues/214#issuecomment-5312009974
REPLAY_POSTGRES_VERSION="17.6.1.155"
REPLAY_PG_VERSION_PATH="$SUPABASE/.temp/postgres-version"
REPLAY_PG_VERSION_BACKUP=""
REPLAY_PG_VERSION_PINNED=""
# Clean replay normally runs against the local Supabase stack. Where Docker is
# unavailable, GRIDEX_REPLAY_DB_URL points at an already-created empty local database
# that this script provisions with the Supabase-compatible surface instead. The
# migration ordering, checksum pinning and fingerprint below are identical in
# both modes; only how the empty database is obtained differs.
EXTERNAL_DB="${GRIDEX_REPLAY_DB_URL:-}"
SUPABASE_BOOTSTRAP="$ROOT/scripts/sql/gridex-supabase-compatible-bootstrap.sql"
if [[ -n "$EXTERNAL_DB" ]]; then
  DB_URL="$EXTERNAL_DB"
else
  DB_URL="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
fi

# The native catalog probe qualifies this actual clean stack. Its receipt stays
# with already-redacted/uploaded browser evidence, and cannot claim old OIDs.
if [[ -z "$EXTERNAL_DB" ]]; then
  export GRIDEX_NATIVE_DATABASE_PHASE=clean
  export GRIDEX_UTILTS_CATALOG_RECEIPT_PATH="$ROOT/e2e-artifacts/native/utilts-catalog-clean.json"
  unset GRIDEX_UTILTS_PREUPGRADE_CATALOG_PATH
  mkdir -p "$ROOT/e2e-artifacts/native"
fi

cleanup(){
  local gridex_replay_exit=$?
  set +e
  # Opt-in fixed metadata only; preserve the original EXIT cleanup and status.
  if [[ "${GRIDEX_CAPTURE_ERROR_BOUNDARY:-0}" == 1 && "$gridex_replay_exit" != 0 && -n "${RUNNER_TEMP:-}" ]]; then
    local gridex_replay_source=unknown gridex_replay_line=0
    local gridex_replay_context="${GRIDEX_CAPTURE_REPLAY_SOURCE:-${BASH_SOURCE[1]:-}}"
    if [[ "$gridex_replay_context" == "$ROOT/scripts/gridex-aud-003-clean-replay.sh" || "$gridex_replay_context" == scripts/gridex-aud-003-clean-replay.sh ]]; then
      gridex_replay_source=scripts/gridex-aud-003-clean-replay.sh
      gridex_replay_line="${GRIDEX_CAPTURE_REPLAY_LINE:-${BASH_LINENO[0]:-0}}"
    fi
    python3 - "$gridex_replay_exit" "$gridex_replay_line" "$gridex_replay_source" <<'PY_CAPTURE_ERROR_BOUNDARY'
import json, os, sys
try:
    code, line = int(sys.argv[1]), int(sys.argv[2])
    source = sys.argv[3] if sys.argv[3] == 'scripts/gridex-aud-003-clean-replay.sh' else 'unknown'
    if not 1 <= code <= 255:
        raise ValueError('invalid exit')
    if not 0 <= line <= 1000000:
        line = 0
    directory = os.open(os.environ['RUNNER_TEMP'], os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        descriptor = os.open('staff-schema-capture-error-boundary.json', os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=directory)
        with os.fdopen(descriptor, 'w') as stream:
            json.dump({'exit_code': code, 'source': source, 'source_line': line}, stream, separators=(',', ':'))
            stream.write('\n')
    finally:
        os.close(directory)
except (OSError, ValueError, KeyError):
    pass  # Diagnostics never prevent the existing cleanup.
PY_CAPTURE_ERROR_BOUNDARY
  fi
  # A replay that fails must say why. The callers keep its output in a private
  # file, so an early failure otherwise leaves neither a reason nor an artifact.
  if [[ "$gridex_replay_exit" != 0 && -n "${REPLAY_STEP:-}" && "$REPLAY_STEP" != complete ]]; then
    python3 - "$gridex_replay_exit" "$REPLAY_STEP" "${REPLAY_INPUT##*/}" "${REPLAY_START_RECEIPT:-}" "$ROOT" "${REPLAY_LOG:-}" <<'PY_REPLAY_FAILURE_REASON'
import json, os, pathlib, re, shutil, stat, subprocess, sys
code, step, source, receipt_path, root, output = sys.argv[1:]
def fixed(value, pattern, fallback):
    return value if re.fullmatch(pattern, value) else fallback
fields = [('step', fixed(step, r'[a-z_]{1,40}', 'unknown')), ('exit_code', fixed(code, r'[0-9]{1,3}', 'unknown'))]
if fixed(source, r'[A-Za-z0-9_.-]{1,160}', ''):
    fields.append(('input', source))
if step == 'start':
    try:
        receipt = json.loads(pathlib.Path(receipt_path).read_text())
        fields += [('cause', fixed(str(receipt['cause']), r'[a-z_]{1,40}', 'unknown')),
                   ('attempts', fixed(str(receipt['attempts']), r'[1-3]', 'unknown'))]
    except (OSError, ValueError, KeyError, TypeError):
        fields.append(('cause', 'unknown'))
line = '[GRIDEX-REPLAY-FAILURE] ' + ' '.join(f'{name}={value}' for name, value in fields)
print(line, file=sys.stderr, flush=True)
try:
    summary = os.environ.get('GITHUB_STEP_SUMMARY')
    if summary:
        with open(summary, 'a') as stream:
            stream.write('`' + line + '`\n')
except OSError:
    pass
runner_temp = os.environ.get('RUNNER_TEMP')
if not runner_temp:
    raise SystemExit(0)
evidence = pathlib.Path(runner_temp) / 'gridex-replay-failure'
try:
    # Never follow or reuse a path that this failure did not create.
    os.mkdir(evidence, 0o700)
    (evidence / 'reason.txt').write_text(line + '\n')
except OSError:
    raise SystemExit(0)
# The log leaves the private file only as a bounded tail that the existing
# credential redaction has completed. Without redaction only the reason remains.
log = pathlib.Path(receipt_path + '.replay-tail')
try:
    source_log = os.open(output, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(source_log, 'rb') as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise OSError
        size = os.fstat(stream.fileno()).st_size
        stream.seek(max(0, size - 262144))
        if size > 262144:
            stream.readline()
        with open(os.open(log, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'wb') as tail:
            tail.write(b''.join(stream.read().splitlines(keepends=True)[-300:]))
    subprocess.run([sys.executable, root + '/scripts/gridex-redact-native-evidence.py',
        '--root', str(log), '--line-records', str(log)], stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL, timeout=60, check=True)
    shutil.move(log, evidence / 'replay-tail.log')
except (OSError, subprocess.SubprocessError):
    pass
finally:
    log.unlink(missing_ok=True)
PY_REPLAY_FAILURE_REASON
  fi
  if [[ -z "${EXTERNAL_DB:-}" && "$LOCAL_STACK_START_ATTEMPTED" == 1 ]]; then
    supabase stop --no-backup >/dev/null 2>&1 || true
  fi
  if [[ -n "${REPLAY_PG_VERSION_PINNED:-}" ]]; then
    if [[ -n "${REPLAY_PG_VERSION_BACKUP:-}" ]]; then
      mv "$REPLAY_PG_VERSION_BACKUP" "$REPLAY_PG_VERSION_PATH"
    else
      rm -f "$REPLAY_PG_VERSION_PATH"
    fi
  fi
  if [[ "$SOURCE_RESTORE_REQUIRED" == 1 ]]; then
    rm -f "$MIGRATIONS"/*.sql
    cp -a "$HOLD"/. "$MIGRATIONS"/ 2>/dev/null || true
    cp "$SEED_BACKUP" "$SEED" 2>/dev/null || true
  fi
  rm -rf "$HOLD" "$LEDGER_MARKERS" "$SEED_BACKUP" "$FOUNDATION_EXEC" "$TIMESTAMP_EXEC" "${REPLAY_START_RECEIPT:-}"
}
if [[ "${GRIDEX_CAPTURE_ERROR_BOUNDARY:-0}" == 1 ]]; then
  unset GRIDEX_CAPTURE_REPLAY_SOURCE GRIDEX_CAPTURE_REPLAY_LINE
  set -E
  # Retain only the first failure's location, never the command or its data.
  trap 'if [[ -z "${GRIDEX_CAPTURE_REPLAY_SOURCE:-}" ]]; then GRIDEX_CAPTURE_REPLAY_SOURCE="${BASH_SOURCE[0]:-}"; GRIDEX_CAPTURE_REPLAY_LINE="$LINENO"; fi' ERR
fi
trap cleanup EXIT

# The local database ports lie in Linux' ephemeral range, so an ordinary outgoing
# connection on the runner can hold 54322 when Docker binds it. Reserve them early.
if [[ -z "$EXTERNAL_DB" && "${GITHUB_ACTIONS:-}" == true ]]; then
  sudo -n sysctl -qw net.ipv4.ip_local_reserved_ports=54320-54329 \
    || echo '[GRIDEX-REM-002 replay] could not reserve the local database ports' >&2
fi
if [[ -z "$EXTERNAL_DB" ]]; then command -v supabase >/dev/null; else test -f "$SUPABASE_BOOTSTRAP"; fi
command -v psql >/dev/null
command -v python3 >/dev/null
if [[ -n "$EXTERNAL_DB" ]]; then
  # The verified URL controls both the read-only probe and all replay SQL.
  unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGSERVICE PGSERVICEFILE PGOPTIONS
  DB_URL="$(python3 "$ROOT/scripts/gridex-clean-replay-external-preflight.py")"
fi
for required in "$FINGERPRINT_SQL" "$FOUNDATION_ORDER" "$NONCANONICAL" "$POA_LIVE_PREREQUISITE" "$INBOUND_DEDUPE_REPLAY_PREREQUISITE" "$INBOUND_EDIEL_PIPELINE_REPLAY_PREREQUISITE" "$GRID_OWNER_NAME_KEY_REPLAY_PREREQUISITE" "$WHITE_LABEL_HYGIENE_REPLAY_SHIM"; do
  test -f "$required" || { echo "missing replay provenance input: $required" >&2; exit 1; }
done
ACTUAL_POA_LIVE_PREREQUISITE_SHA256="$(sha256sum "$POA_LIVE_PREREQUISITE" | awk '{print $1}')"
if [[ "$ACTUAL_POA_LIVE_PREREQUISITE_SHA256" != "$POA_LIVE_PREREQUISITE_SHA256" ]]; then
  echo "verified POA live-schema prerequisite checksum drift: $ACTUAL_POA_LIVE_PREREQUISITE_SHA256 != $POA_LIVE_PREREQUISITE_SHA256" >&2
  exit 1
fi
ACTUAL_INBOUND_DEDUPE_REPLAY_PREREQUISITE_SHA256="$(sha256sum "$INBOUND_DEDUPE_REPLAY_PREREQUISITE" | awk '{print $1}')"
if [[ "$ACTUAL_INBOUND_DEDUPE_REPLAY_PREREQUISITE_SHA256" != "$INBOUND_DEDUPE_REPLAY_PREREQUISITE_SHA256" ]]; then
  echo "verified inbound dedupe replay prerequisite checksum drift: $ACTUAL_INBOUND_DEDUPE_REPLAY_PREREQUISITE_SHA256 != $INBOUND_DEDUPE_REPLAY_PREREQUISITE_SHA256" >&2
  exit 1
fi
ACTUAL_INBOUND_EDIEL_PIPELINE_REPLAY_PREREQUISITE_SHA256="$(sha256sum "$INBOUND_EDIEL_PIPELINE_REPLAY_PREREQUISITE" | awk '{print $1}')"
if [[ "$ACTUAL_INBOUND_EDIEL_PIPELINE_REPLAY_PREREQUISITE_SHA256" != "$INBOUND_EDIEL_PIPELINE_REPLAY_PREREQUISITE_SHA256" ]]; then
  echo "verified inbound EDIEL pipeline replay prerequisite checksum drift: $ACTUAL_INBOUND_EDIEL_PIPELINE_REPLAY_PREREQUISITE_SHA256 != $INBOUND_EDIEL_PIPELINE_REPLAY_PREREQUISITE_SHA256" >&2
  exit 1
fi
ACTUAL_GRID_OWNER_NAME_KEY_REPLAY_PREREQUISITE_SHA256="$(sha256sum "$GRID_OWNER_NAME_KEY_REPLAY_PREREQUISITE" | awk '{print $1}')"
if [[ "$ACTUAL_GRID_OWNER_NAME_KEY_REPLAY_PREREQUISITE_SHA256" != "$GRID_OWNER_NAME_KEY_REPLAY_PREREQUISITE_SHA256" ]]; then
  echo "verified grid-owner name-key replay prerequisite checksum drift: $ACTUAL_GRID_OWNER_NAME_KEY_REPLAY_PREREQUISITE_SHA256 != $GRID_OWNER_NAME_KEY_REPLAY_PREREQUISITE_SHA256" >&2
  exit 1
fi
ACTUAL_WHITE_LABEL_HYGIENE_REPLAY_SHIM_SHA256="$(sha256sum "$WHITE_LABEL_HYGIENE_REPLAY_SHIM" | awk '{print $1}')"
if [[ "$ACTUAL_WHITE_LABEL_HYGIENE_REPLAY_SHIM_SHA256" != "$WHITE_LABEL_HYGIENE_REPLAY_SHIM_SHA256" ]]; then
  echo "verified white-label hygiene replay shim checksum drift: $ACTUAL_WHITE_LABEL_HYGIENE_REPLAY_SHIM_SHA256 != $WHITE_LABEL_HYGIENE_REPLAY_SHIM_SHA256" >&2
  exit 1
fi

cp -a "$MIGRATIONS"/. "$HOLD"/
cp "$SEED" "$SEED_BACKUP"
# Both backups must be complete before cleanup may replace original sources.
SOURCE_RESTORE_REQUIRED=1
rm -f "$MIGRATIONS"/*.sql
: > "$SEED"

# GRIDEX-REM-002 replay model:
# 1) execute the checksum-pinned reconstructed legacy foundation in explicit order;
# 2) substitute only checksum-pinned derived bootstrap artifacts for their exact historical sources;
# 3) allow explicitly marked prerequisite extractions to execute early while preserving full source replay;
# 4) exclude only explicitly classified, checksum-bound noncanonical repository artifacts;
# 5) execute every remaining timestamped repository migration deterministically, inserting declared
#    interleaved bootstrap artifacts at their exact verified boundaries;
# 6) restore the checksum-pinned, verified-live POA document binding immediately before the first
#    timestamped migration that consumes it; this reconciles live schema provenance without rewriting
#    the already-applied 20260824140830 migration;
# 7) reconstruct the checksum-pinned inbound dedupe columns sourced from the historical non-ledger
#    20260615 migration immediately before 20260902093000 consumes raw_message_sha256;
# 8) reconstruct the source-defined Batch 7A inbound parser relations immediately before the recovered
#    20260902096000 tenant-attribution migration carries company ownership down the inbound pipeline;
# 9) reconstruct only gridex_grid_owner_name_key immediately before 20260902100000 hardens it;
#    the full canonical 20260902100045 source still replays later and remains authoritative;
# 10) when canonical clean replay intentionally lacks white_label_platform_memberships, create a
#    fail-closed helper only while 20260902100500 applies privilege hygiene, then remove that shim;
# 11) recreate the observed dev ledger only through Supabase CLI-owned no-op markers.
python3 - "$HISTORY" "$HISTORY_ADDITIONS" "$HISTORY_RUNTIME_ADDITIONS" "$FOUNDATION_PLAN" "$FOUNDATION_ADDITIONS" "$FOUNDATION_ORDER" "$NONCANONICAL" "$SUPABASE" "$HOLD" "$FOUNDATION_EXEC" "$TIMESTAMP_EXEC" <<'PY'
import hashlib,json,pathlib,re,sys
history_path=pathlib.Path(sys.argv[1])
history_add_path=pathlib.Path(sys.argv[2])
history_runtime_add_path=pathlib.Path(sys.argv[3])
plan_path=pathlib.Path(sys.argv[4])
plan_add_path=pathlib.Path(sys.argv[5])
order_path=pathlib.Path(sys.argv[6])
noncanonical_path=pathlib.Path(sys.argv[7])
supabase=pathlib.Path(sys.argv[8])
hold=pathlib.Path(sys.argv[9])
foundation_out=pathlib.Path(sys.argv[10])
timestamp_out=pathlib.Path(sys.argv[11])

history=json.loads(history_path.read_text())
history_add=json.loads(history_add_path.read_text()) if history_add_path.exists() else {'files':{}}
history_runtime_add=json.loads(history_runtime_add_path.read_text()) if history_runtime_add_path.exists() else {'files':{}}
plan=json.loads(plan_path.read_text())
plan_add=json.loads(plan_add_path.read_text()) if plan_add_path.exists() else {'foundation':[],'derivedBootstrap':{},'interleaved':[]}
order=json.loads(order_path.read_text())
noncanonical=json.loads(noncanonical_path.read_text())
checksums={}
checksum_sources={}
for manifest_path,data in ((history_path,history),(history_add_path,history_add),(history_runtime_add_path,history_runtime_add)):
    for filename,checksum in data.get('files',{}).items():
        if filename in checksums and checksums[filename] != checksum:
            raise SystemExit(f'conflicting migration checksum registrations: {filename} ({checksum_sources[filename]}, {manifest_path.name})')
        if filename not in checksums:
            checksums[filename]=checksum
            checksum_sources[filename]=manifest_path.name
allowed={k:sorted(v) for k,v in (history.get('allowedLegacyCollisions') or {}).items()}
derived={}
for descriptors in (plan.get('derivedBootstrap') or {},plan_add.get('derivedBootstrap') or {}):
    for rel,meta in descriptors.items():
        if not isinstance(meta,dict):
            raise SystemExit(f'invalid derived bootstrap descriptor: {rel}')
        previous=derived.get(rel,{})
        for key in ('source','sourceKind','artifactSha256','sourceSha256','execution'):
            if key in previous and key in meta and previous[key]!=meta[key]:
                raise SystemExit(f'conflicting derived bootstrap identity: {rel}: {key}')
        derived[rel]={**previous,**meta}
declared=set([*(plan.get('foundation') or []),*(plan_add.get('foundation') or [])])
foundation=order.get('foundation') or []
interleaved=plan_add.get('interleaved') or []

if not foundation or len(set(foundation)) != len(foundation):
    raise SystemExit('canonical foundation order is empty or contains duplicates')
if set(foundation) != declared:
    missing=sorted(declared-set(foundation)); extra=sorted(set(foundation)-declared)
    raise SystemExit(f'canonical foundation order does not match declared foundation; missing={missing}, extra={extra}')

def digest(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def resolve(rel):
    p=pathlib.Path(rel)
    return (hold/p.name) if rel.startswith('migrations/') else (supabase/p)
def pinned_source(path):
    expected=checksums.get(path.name)
    if not expected: raise SystemExit(f'migration source is not checksum-pinned: {path.name}')
    actual=digest(path)
    if actual != expected: raise SystemExit(f'migration checksum mismatch {path.name}: {actual} != {expected}')
def validate_derived(rel):
    actual=resolve(rel)
    if not actual.exists(): raise SystemExit(f'missing derived bootstrap artifact: {rel}')
    meta=derived.get(rel)
    if not meta: raise SystemExit(f'derived bootstrap metadata missing: {rel}')
    if not meta.get('artifactSha256') or digest(actual) != meta['artifactSha256']:
        raise SystemExit(f'derived bootstrap checksum drift: {rel}')
    if meta.get('sourceKind') == 'verified_live_schema':
        if not meta.get('projectId') or not meta.get('capturedAt') or not meta.get('signatures'):
            raise SystemExit(f'verified live-schema evidence is incomplete: {rel}')
        if re.search(r'\$[A-Za-z0-9_]*\$(?!;)[ \t]*\n[ \t]*(?:revoke|grant|create)\b', actual.read_text(), re.I):
            raise SystemExit(f'verified live-schema function is missing a statement terminator: {rel}')
        return actual,None,meta
    source_rel=meta.get('source')
    source=resolve(source_rel) if source_rel else None
    if not source or not source.exists(): raise SystemExit(f'derived bootstrap source missing: {source_rel}')
    pinned_source(source)
    if meta.get('sourceSha256') is not None and digest(source) != meta['sourceSha256']:
        raise SystemExit(f'derived bootstrap original-source pin mismatch: {rel}')
    return actual,source,meta

def should_skip_timestamp_source(source,meta):
    return source is not None and re.match(r'^\d{14}_.+\.sql$',source.name) and not bool(meta.get('preserveSourceReplay',False))

foundation_paths=[]
skip_timestamp_names=set()
for rel in foundation:
    actual=resolve(rel)
    if not actual.exists(): raise SystemExit(f'missing foundation input: {rel}')
    if rel in derived:
        actual,source,meta=validate_derived(rel)
        if should_skip_timestamp_source(source,meta): skip_timestamp_names.add(source.name)
    else:
        pinned_source(actual)
        if rel.startswith('migrations/') and re.match(r'^\d{14}_.+\.sql$',actual.name):
            skip_timestamp_names.add(actual.name)
    foundation_paths.append(actual)

interleaved_paths=[]
for item in interleaved:
    rel=item.get('path','')
    after=str(item.get('afterLedgerVersion',''))
    before=str(item.get('beforeLedgerVersion',''))
    if rel in declared: raise SystemExit(f'interleaved artifact is also declared foundation: {rel}')
    if not re.fullmatch(r'\d{14}',after) or not re.fullmatch(r'\d{14}',before) or after >= before:
        raise SystemExit(f'invalid interleaved boundary for {rel}: {after}..{before}')
    actual,source,meta=validate_derived(rel)
    if should_skip_timestamp_source(source,meta): skip_timestamp_names.add(source.name)
    interleaved_paths.append((actual,after,before))

# A derived input at its original timestamp needs no artificial next migration
# boundary. Preserve source names separately from the executed artifact paths.
source_position_paths={}
interleaved_names={item.get('path','') for item in interleaved}
for rel,meta in derived.items():
    mode=meta.get('execution')
    if mode not in (None,'sourcePosition'):
        raise SystemExit(f'unknown derived replay execution: {rel}')
    if mode!='sourcePosition': continue
    if not rel.startswith('bootstrap/') or rel in declared or rel in interleaved_names or meta.get('sourceKind')!='timestampedMigration' or meta.get('preserveSourceReplay') is not False:
        raise SystemExit(f'ambiguous derived source-position declaration: {rel}')
    actual,source,meta=validate_derived(rel)
    if source is None or not re.fullmatch(r'migrations/\d{14}_[^/]+\.sql',str(meta.get('source',''))):
        raise SystemExit(f'derived source-position input must name a timestamped migration: {rel}')
    if source.name in source_position_paths or source.name in skip_timestamp_names:
        raise SystemExit(f'ambiguous derived source-position input: {source.name}')
    source_position_paths[source.name]=actual

excluded=set()
artifacts=noncanonical.get('artifacts') or []
if not artifacts: raise SystemExit('noncanonical artifact contract is empty')
for item in artifacts:
    rel=item.get('path','')
    expected=item.get('sha256','')
    status=item.get('status','')
    reason=item.get('reason','')
    evidence=item.get('evidence') or []
    if status != 'merged_repository_artifact_not_deployed' or not reason or not evidence:
        raise SystemExit(f'incomplete noncanonical classification: {rel}')
    if not rel.startswith('migrations/'):
        raise SystemExit(f'noncanonical artifact must be a migration path: {rel}')
    actual=resolve(rel)
    if not actual.exists(): raise SystemExit(f'noncanonical artifact missing: {rel}')
    pinned_source(actual)
    if not re.fullmatch(r'[0-9a-f]{64}',expected) or digest(actual) != expected or checksums.get(actual.name) != expected:
        raise SystemExit(f'noncanonical artifact checksum mismatch: {rel}')
    if actual.name in skip_timestamp_names or actual.name in source_position_paths:
        raise SystemExit(f'noncanonical artifact overlaps foundation/substitution: {rel}')
    excluded.add(actual.name)

files=[]; collisions={}
for path in hold.iterdir():
    if path.is_file() and re.match(r'^\d{14}_.+\.sql$',path.name):
        pinned_source(path)
        collisions.setdefault(path.name[:14],[]).append(path.name)
        if path.name not in skip_timestamp_names and path.name not in excluded:
            files.append(path)
for version,names in collisions.items():
    if len(names)>1 and sorted(names) != allowed.get(version,[]):
        raise SystemExit(f'unapproved migration version collision {version}: {sorted(names)}')
files.sort(key=lambda p:p.name)
if not set(source_position_paths).issubset({p.name for p in files}):
    raise SystemExit('derived source-position original is absent from executable history')

versions={p.name[:14] for p in files}
execution=[(p.name,source_position_paths.get(p.name,p)) for p in files]
for actual,after,before in sorted(interleaved_paths,key=lambda row: row[2]):
    if after not in versions or before not in versions:
        raise SystemExit(f'interleaved boundary missing from canonical timestamped history for {actual.name}: {after}..{before}')
    idx=next((i for i,(name,p) in enumerate(execution) if re.match(r'^\d{14}_',name) and name[:14] == before),None)
    if idx is None: raise SystemExit(f'interleaved before-boundary not executable: {before}')
    prior_versions=[name[:14] for name,p in execution[:idx] if re.match(r'^\d{14}_',name)]
    if after not in prior_versions: raise SystemExit(f'interleaved after-boundary not reached before {before}: {after}')
    execution.insert(idx,(actual.name,actual))

foundation_out.write_text(''.join(str(p)+'\n' for p in foundation_paths))
timestamp_out.write_text(''.join(str(p)+'\n' for name,p in execution))
print(f'[GRIDEX-REM-002 replay] preflight: {len(foundation_paths)} foundation inputs, {len(skip_timestamp_names)+len(source_position_paths)} substitutions, {len(excluded)} noncanonical exclusions, {len(interleaved_paths)} interleaved artifacts, {len(source_position_paths)} source-position artifacts, {len(files)} canonical timestamped files')
PY

python3 - "$LEDGER" "$LEDGER_MARKERS" <<'PY'
import json,pathlib,sys
ledger=json.loads(pathlib.Path(sys.argv[1]).read_text()); out=pathlib.Path(sys.argv[2])
entries=ledger.get('entries',[])
if not entries: raise SystemExit('official dev ledger snapshot is empty')
last=None
for e in entries:
    version=str(e['version']); name=e['name']
    if not name or len(version)!=14 or not version.isdigit(): raise SystemExit(f'invalid official ledger entry: {e}')
    if last is not None and version <= last: raise SystemExit(f'official ledger is not strictly ordered: {version} after {last}')
    last=version
    (out/f'{version}_{name}.sql').write_text('-- GRIDEX-REM-002 local ledger marker.\nselect 1;\n')
PY
if [[ -z "$EXTERNAL_DB" ]]; then
  cp "$LEDGER_MARKERS"/*.sql "$MIGRATIONS"/
  # Supabase CLI owns the official ledger from the beginning so later governance
  # migrations can inspect it. Marker migrations are no-op SQL and carry exactly
  # the checksum-pinned dev-ledger versions verified below.
  # Only this already-disposable local stack uses the image override. A
  # linked/production project is not upgraded and no database GUC is changed.
  python3 -c 'import pathlib,tomllib; assert tomllib.loads(pathlib.Path("supabase/config.toml").read_text())["db"]["major_version"] == 17'
  if [[ -L "$REPLAY_PG_VERSION_PATH" ]]; then
    echo "refusing symlinked local PostgreSQL version pin" >&2; exit 1
  fi
  if [[ -e "$REPLAY_PG_VERSION_PATH" ]]; then
    test -f "$REPLAY_PG_VERSION_PATH"
    REPLAY_PG_VERSION_BACKUP="$(mktemp)"
    cp -p "$REPLAY_PG_VERSION_PATH" "$REPLAY_PG_VERSION_BACKUP"
  fi
  mkdir -p "$SUPABASE/.temp"
  REPLAY_PG_VERSION_PINNED=1
  printf '%s' "$REPLAY_POSTGRES_VERSION" > "$REPLAY_PG_VERSION_PATH"
  echo "local_replay_postgres_image=$REPLAY_POSTGRES_VERSION"
  LOCAL_STACK_START_ATTEMPTED=1
  REPLAY_STEP=start
  # The existing Python owner hook runs the same start argv and restores
  # blocking stdout/stderr before any owner SQL or later replay C client.
  # Qualify the same empty local platform for every CURRENT clean consumer.
  # The original shell/EXIT trap keeps the stack alive through its consumers.
  # Only the independent owner SQL is pinned here: no clean/helper hash cycle.
  python3 - "$ROOT/scripts/sql/gridex-local-storage-owner-bootstrap.sql" "$REPLAY_START_RECEIPT" <<'PY_GRIDEX_LOCAL_STORAGE_OWNER'
import hashlib,json,os,pathlib,re,subprocess,sys,tempfile,time
def output_blocking_state():
    try:
        return [os.get_blocking(1), os.get_blocking(2)]
    except OSError:
        raise SystemExit('local_storage_blocking_output_state_unavailable')

def restore_blocking_output(before, boundary):
    # File status flags belong to the shared open-file description. A child
    # changing them can affect later C clients in the original replay shell.
    try:
        after = [os.get_blocking(1), os.get_blocking(2)]
        os.set_blocking(1, True)
        os.set_blocking(2, True)
        restored = [os.get_blocking(1), os.get_blocking(2)]
        if restored != [True, True]:
            raise OSError
        # Only fixed labels and booleans; never argv, paths, URLs or CLI output.
        receipt = ('[GRIDEX-OUTPUT-BLOCKING-V1] ' + json.dumps({
            'boundary': boundary, 'beforeCLI': before, 'afterCLI': after,
            'afterRestoration': restored,
        }, separators=(',', ':')) + '\n').encode('ascii')
        while receipt:
            written = os.write(2, receipt)
            if written <= 0:
                raise OSError
            receipt = receipt[written:]
    except OSError:
        raise SystemExit('local_storage_blocking_output_postcondition_failed')

# Only the start of the empty local stack may run again, and only when the CLI's
# own last error is a download, an occupied port or a health check. The replay
# has applied nothing yet. A failed SQL statement never matches.
START_FAILURES = (
    ('sql_failed', False, r'^psql:|SQLSTATE|At statement:'),
    ('image_pull', True, r'^failed to (?:pull docker image|display json stream): '),
    ('port_in_use', True, r'^failed to start docker container .*(?:port is already allocated|address already in use)'),
    ('container_start', False, r'^failed to (?:start|create) docker container'),
    ('unhealthy', True, r'^\S+ container is not (?:ready|running): '),
    ('container_exit', False, r'^error running container: '),
    ('database_connection', False, r'^failed to connect to postgres'),
    ('docker_unavailable', False, r'Cannot connect to the Docker daemon|^failed to inspect docker image: '),
    ('wrapper_refused', False, r'^local_storage_'),
)
RETRY_WAITS = (5, 15)

# Lines that belong to the error above them. Any other line is an error of its own.
START_ERROR_DETAILS = re.compile(r'^(?:$|\^+$|(?:LINE \d+|DETAIL|HINT|CONTEXT|QUERY): |Try (?:rerunning|configuring) )')

def start_failure(output):
    text = re.sub(r'\x1b\[[0-?]*[ -/]*[@-~]', '', output.decode('utf-8', 'replace'))
    # Only the final error decides. An earlier failure, such as a download that
    # was tried again and succeeded, says nothing about why the start stopped.
    lines = [line.strip() for line in text.splitlines()]
    last = next((i for i in reversed(range(len(lines))) if not START_ERROR_DETAILS.search(lines[i])), None)
    if last is None:
        return 'unknown', False
    line = re.sub(r'^\W*error:\s+', '', lines[last], flags=re.I)
    for cause, retry, pattern in START_FAILURES:
        if re.search(pattern, line):
            return cause, retry
    # The failed statement itself may be printed after its position.
    if any(re.match(r'At statement: \d+', line) for line in lines):
        return 'sql_failed', False
    return 'unknown', False

def start_once():
    before_start_output = output_blocking_state()
    try:
        # A file, not a pipe: a process that outlives the CLI cannot hold this up.
        with tempfile.TemporaryFile() as stream:
            def forward():
                chunk = os.pread(stream.fileno(), 65536, forward.sent)
                while chunk:
                    view = memoryview(chunk)
                    while view:
                        view = view[os.write(1, view):]
                    forward.sent += len(chunk)
                    chunk = os.pread(stream.fileno(), 65536, forward.sent)
            forward.sent = 0
            try:
                child = subprocess.Popen(['supabase','start','-x',
                    'studio,imgproxy,mailpit,edge-runtime,logflare,vector'],stdout=stream,stderr=subprocess.STDOUT)
            except OSError:
                raise SystemExit('local_storage_start_invocation_failed')
            while True:
                finished = child.poll() is not None
                forward()
                if finished:
                    break
                time.sleep(0.2)
            size = os.fstat(stream.fileno()).st_size
            return child.returncode, os.pread(stream.fileno(), 65536, max(0, size - 65536))
    finally:
        restore_blocking_output(before_start_output, 'current_clean_start')

attempt = 0
while True:
    attempt += 1
    start_code, start_output = start_once()
    if start_code == 0:
        break
    cause, retry = start_failure(start_output)
    pathlib.Path(sys.argv[2]).write_text(json.dumps({'cause': cause, 'attempts': attempt}))
    note = f'[GRIDEX-REM-002 replay] local start attempt {attempt} failed: cause={cause}'
    if retry and attempt <= len(RETRY_WAITS):
        # The next attempt needs an empty stack: this project's own stop must succeed.
        try:
            stopped = subprocess.run(['supabase','stop','--no-backup'],stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,timeout=120,check=False).returncode == 0
        except (OSError,subprocess.TimeoutExpired):
            stopped = False
        if stopped:
            wait = RETRY_WAITS[attempt-1]
            print(note + f'; clean retry in {wait}s', flush=True)
            if os.environ.get('GITHUB_STEP_SUMMARY'):
                try:
                    with open(os.environ['GITHUB_STEP_SUMMARY'],'a') as summary:
                        summary.write('`' + note + '; retried`\n')
                except OSError:
                    pass
            time.sleep(wait)
            continue
        note += '; own stack could not be stopped, no retry'
    print(note, flush=True)
    raise SystemExit(128-start_code if start_code<0 else start_code)
pathlib.Path(sys.argv[2]).write_text(json.dumps({'cause': 'storage_owner_bootstrap', 'attempts': attempt}))
owner_sql=pathlib.Path(sys.argv[1])
if owner_sql.is_symlink() or not owner_sql.is_file() or hashlib.sha256(owner_sql.read_bytes()).hexdigest()!='c01914b7343bb6d84729ccf96b6ff442e78bf46dcd96b563d7f137d970db18c0':
    raise SystemExit('local_storage_owner_sql_source_unknown')
try:
    version=subprocess.run(['supabase','--version'],capture_output=True,text=True,timeout=15,check=False)
except (OSError,subprocess.TimeoutExpired):
    raise SystemExit('local_storage_official_cli_version_unavailable')
if version.returncode!=0 or version.stdout.strip()!='2.101.0':
    raise SystemExit('local_storage_official_cli_version_unknown')
# Existing official disposable-local password, not fetched credentials. Clear
# PG overrides and ignore psqlrc; target/identity never comes from external URL.
owner_env={k:v for k,v in os.environ.items() if not k.startswith('PG')}
owner_env['PGPASSWORD']='postgres'
owner_env['PGCONNECT_TIMEOUT']='5'
try:
    result=subprocess.run(['psql','-X','-q','-w','-h','127.0.0.1','-p','54322',
        '-U','supabase_storage_admin','-d','postgres','-v','ON_ERROR_STOP=1',
        '-f',str(owner_sql)],env=owner_env,check=False,timeout=45)
except (OSError,subprocess.TimeoutExpired):
    raise SystemExit('local_storage_owner_bootstrap_invocation_failed')
raise SystemExit(128-result.returncode if result.returncode<0 else result.returncode)
PY_GRIDEX_LOCAL_STORAGE_OWNER
else
  # No Supabase CLI here, so there is no CLI-owned ledger to reproduce. The
  # official ledger is deliberately left untouched: writing it by hand would
  # make the verification below assert rows this script had just invented.
  # External mode therefore carries NO ledger provenance and is a diagnostic
  # replay of the schema only.
  echo "[GRIDEX-REM-002 replay] provisioning Supabase-compatible surface on the external database"
  REPLAY_STEP=external_bootstrap
  psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f "$SUPABASE_BOOTSTRAP"
fi
REPLAY_STEP=migrations

apply_sql(){
  local file="$1"
  test -f "$file" || { echo "missing replay source $file" >&2; exit 1; }
  REPLAY_INPUT="$file"
  echo "[GRIDEX-REM-002 replay] applying ${file#$ROOT/}"
  if [[ "${file##*/}" == 20261001000500_ediel_artifact_retention_decision_and_purge.sql ]]; then
    psql "$DB_URL" -XAtq -v ON_ERROR_STOP=1 -f "$ROOT/scripts/sql/ediel-retention-replay-role-diagnostic.sql"
  fi
  psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f "$file"
}
while IFS= read -r file; do apply_sql "$file"; done < "$FOUNDATION_EXEC"
poa_live_prerequisite_applied=false
inbound_dedupe_replay_prerequisite_applied=false
inbound_ediel_pipeline_replay_prerequisite_applied=false
grid_owner_name_key_replay_prerequisite_applied=false
white_label_hygiene_boundary_reached=false
white_label_hygiene_replay_shim_applied=false
while IFS= read -r file; do
  if [[ "$(basename "$file")" == 20260824140830_* ]]; then
    apply_sql "$POA_LIVE_PREREQUISITE"
    poa_live_prerequisite_applied=true
  fi
  if [[ "$(basename "$file")" == 20260902093000_* ]]; then
    apply_sql "$INBOUND_DEDUPE_REPLAY_PREREQUISITE"
    inbound_dedupe_replay_prerequisite_applied=true
  fi
  if [[ "$(basename "$file")" == 20260902096000_* ]]; then
    apply_sql "$INBOUND_EDIEL_PIPELINE_REPLAY_PREREQUISITE"
    inbound_ediel_pipeline_replay_prerequisite_applied=true
  fi
  if [[ "$(basename "$file")" == 20260902100000_* ]]; then
    apply_sql "$GRID_OWNER_NAME_KEY_REPLAY_PREREQUISITE"
    grid_owner_name_key_replay_prerequisite_applied=true
  fi
  if [[ "$(basename "$file")" == 20260902100500_* ]]; then
    white_label_hygiene_boundary_reached=true
    if [[ "$(psql "$DB_URL" -X -At -v ON_ERROR_STOP=1 -c "select case when to_regclass('public.white_label_platform_memberships') is null and to_regprocedure('public.gridex_user_has_white_label_admin_membership(uuid)') is null then 'yes' else 'no' end")" == "yes" ]]; then
      apply_sql "$WHITE_LABEL_HYGIENE_REPLAY_SHIM"
      white_label_hygiene_replay_shim_applied=true
    fi
    apply_sql "$file"
    if [[ "$white_label_hygiene_replay_shim_applied" == true ]]; then
      psql "$DB_URL" -X -v ON_ERROR_STOP=1 -c "drop function if exists public.gridex_user_has_white_label_admin_membership(uuid);"
    fi
    continue
  fi
  apply_sql "$file"
done < "$TIMESTAMP_EXEC"
REPLAY_STEP=verification
REPLAY_INPUT=""
if [[ "$poa_live_prerequisite_applied" != true ]]; then
  echo "verified POA live-schema prerequisite boundary was not reached before 20260824140830" >&2
  exit 1
fi
if [[ "$inbound_dedupe_replay_prerequisite_applied" != true ]]; then
  echo "verified inbound dedupe replay prerequisite boundary was not reached before 20260902093000" >&2
  exit 1
fi
if [[ "$inbound_ediel_pipeline_replay_prerequisite_applied" != true ]]; then
  echo "verified inbound EDIEL pipeline replay prerequisite boundary was not reached before 20260902096000" >&2
  exit 1
fi
if [[ "$grid_owner_name_key_replay_prerequisite_applied" != true ]]; then
  echo "verified grid-owner name-key replay prerequisite boundary was not reached before 20260902100000" >&2
  exit 1
fi
if [[ "$white_label_hygiene_boundary_reached" != true ]]; then
  echo "verified white-label hygiene replay boundary was not reached at 20260902100500" >&2
  exit 1
fi

if [[ -n "$EXTERNAL_DB" ]]; then
  echo "[GRIDEX-REM-002 replay] external mode: NO ledger provenance. The CLI-owned official ledger is not reproduced and not verified; this run proves schema reconstruction only and must not be cited as canonical provenance."
else
python3 - "$LEDGER" "$DB_URL" <<'PY'
import json,subprocess,sys
ledger=json.load(open(sys.argv[1])); db=sys.argv[2]
expected=[(str(e['version']),e['name']) for e in ledger['entries']]
out=subprocess.check_output(['psql',db,'-X','-At','-c',"select version::text||E'\\t'||name from supabase_migrations.schema_migrations order by version::text;"],text=True)
actual=[tuple(line.split('\t',1)) for line in out.splitlines() if line]
if actual != expected:
    print('official ledger mismatch after Supabase CLI marker replay',file=sys.stderr); print('expected:',expected,file=sys.stderr); print('actual:',actual,file=sys.stderr); raise SystemExit(1)
print(f'[GRIDEX-REM-002 replay] Supabase CLI ledger verified: {len(actual)} official rows')
PY
fi

psql "$DB_URL" -X -v ON_ERROR_STOP=1 <<'SQL'
select
  to_regclass('public.companies') is not null as companies_ok,
  to_regclass('public.metering_permissions') is not null as metering_permissions_ok,
  to_regclass('public.price_plans') is not null as price_plans_ok,
  to_regclass('public.price_plan_versions') is not null as price_plan_versions_ok,
  to_regclass('public.contract_products') is not null as contract_products_ok,
  to_regclass('public.contract_product_versions') is not null as contract_product_versions_ok,
  to_regclass('public.contract_price_options') is not null as contract_price_options_ok,
  to_regclass('public.contract_price_option_area_prices') is not null as contract_price_option_area_prices_ok,
  to_regclass('public.portfolios') is not null as portfolios_ok,
  to_regclass('public.portfolio_monthly_settlements') is not null as portfolio_monthly_settlements_ok,
  to_regclass('public.integration_api_clients') is not null as integration_api_clients_ok,
  to_regclass('public.website_customer_applications') is not null as website_customer_applications_ok,
  to_regclass('public.canonical_migration_manifest') is not null as canonical_migration_manifest_ok,
  to_regprocedure('public.gridex_contract_platform_readiness(uuid)') is not null as contract_platform_readiness_ok,
  to_regprocedure('public.gridex_contract_platform_readiness_internal_v1(uuid)') is not null as contract_platform_readiness_internal_ok,
  jsonb_typeof(public.gridex_contract_platform_readiness_internal_v1(gen_random_uuid())) = 'object' as contract_platform_readiness_internal_executes_ok,
  to_regclass('public.ediel_message_intents') is not null as ediel_message_intents_ok,
  to_regclass('public.company_capabilities') is not null as company_capabilities_ok;
SQL
ACTUAL_FINGERPRINT="$(psql "$DB_URL" -X -At -v ON_ERROR_STOP=1 -f "$FINGERPRINT_SQL" | tr -d '[:space:]')"
if [[ "$ACTUAL_FINGERPRINT" != "$EXPECTED_FINGERPRINT" ]]; then
  echo "[GRIDEX-REM-002 replay] schema fingerprint mismatch" >&2
  echo "expected=$EXPECTED_FINGERPRINT" >&2
  echo "actual=$ACTUAL_FINGERPRINT" >&2
  exit 1
fi
echo "[GRIDEX-REM-002 replay] schema fingerprint verified: $ACTUAL_FINGERPRINT"
# The historical August migration seeds readiness before subsequent canonical
# functions and RLS policies exist. Refresh from real catalog evidence only
# after every checksum-pinned replay input has applied; never force a ready bit.
REPLAY_MIGRATION_VERSION="$(python3 - "$TIMESTAMP_EXEC" <<'PY'
import pathlib,re,sys
names=[pathlib.Path(line).name for line in pathlib.Path(sys.argv[1]).read_text().splitlines()]
print(max(name[:14] for name in names if re.match(r'^\d{14}_',name)))
PY
)"
psql "$DB_URL" -X -v ON_ERROR_STOP=1 -v replay_migration_version="$REPLAY_MIGRATION_VERSION" \
  -f "$ROOT/scripts/sql/gridex-replay-refresh-runtime-readiness.sql"
echo '[GRIDEX-REM-002 replay] PASS: empty local Supabase -> verified reconstructed foundation -> canonical checksum-pinned history -> CLI-owned observed dev ledger'
REPLAY_STEP=complete
