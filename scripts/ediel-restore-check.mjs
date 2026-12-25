// r4456: TR.12, TR.15, NY.54 (15.7b)
// Only a disconnected local database copy. No connection string or inherited PG settings.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// Only original digests and evidence coordinates cross the SQL boundary. Fail on
// RLS filtering instead of reporting a silently truncated set of companies.
export const snapshotSql = `
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL row_security = off;
SET LOCAL search_path = pg_catalog;
WITH evidence AS (
  SELECT m.company_id,m.environment,m.id message_id,'original' lane,
    encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') digest,
    m.immutable_payload_hash expected, m.status state,
    m.message_sent_at is not null risk,
    CASE WHEN EXISTS (
      SELECT 1 FROM gridex_ediel_wire_namespace.coverage c
      WHERE (c.company_id,c.environment,c.source_message_id)=(m.company_id,m.environment,m.id)
        AND c.payload_sha256=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
    ) OR EXISTS (
      SELECT 1 FROM gridex_ediel_wire_namespace.legacy_sources s
      WHERE (s.company_id,s.environment,s.source_message_id)=(m.company_id,m.environment,m.id)
        AND s.qualified AND s.keys_fingerprint=gridex_ediel_wire_namespace.keys_fingerprint_v1()
        AND s.payload_sha256=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
    ) THEN gridex_ediel_wire_namespace.keys(m.raw_payload) END ref
  FROM public.ediel_messages m WHERE m.direction='outbound'
  UNION ALL
  SELECT company_id,environment,ediel_message_id,'queue',null,immutable_payload_hash,status,
    sent_at is not null or locked_at is not null or current_send_attempt_id is not null
    or attempts>0 or send_attempt_count>0,null
  FROM public.ediel_outbox
  UNION ALL
  SELECT company_id,environment,message_id,'transport',null,binding->>'originalHash',classification,true,null
  FROM gridex_ediel_transport.attempts
  UNION ALL
  SELECT company_id,environment,message_id,'dispatch',null,binding->>'originalHash',null,true,null
  FROM gridex_outbound_dispatch.attempts
  UNION ALL
  SELECT company_id,environment,message_id,'dispatch_result',null,null,facts->>'classification',true,null
  FROM gridex_outbound_dispatch.events WHERE kind='provider_result'
  UNION ALL
  SELECT company_id,environment,source_message_id,'number',null,first_payload_sha256,null,false,
    jsonb_build_object('sender',sender_namespace,'application',application_namespace,'kind',reference_kind,'value',wire_reference)
  FROM gridex_ediel_wire_namespace.reservations
  UNION ALL
  SELECT m.company_id,k.environment,k.source_message_id,'number',null,k.payload_sha256,null,false,
    jsonb_build_object('sender',k.sender_namespace,'application',k.application_namespace,'kind',k.reference_kind,'value',k.wire_reference)
  FROM gridex_ediel_wire_namespace.legacy_keys k
  JOIN public.ediel_messages m ON m.id=k.source_message_id AND m.direction='outbound' AND m.environment=k.environment
  WHERE k.keys_fingerprint=gridex_ediel_wire_namespace.keys_fingerprint_v1()
    AND k.payload_sha256=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
)
SELECT to_jsonb(evidence) AS record FROM evidence;
ROLLBACK;`

const check = ok => { if (!ok) throw Error('restore_input_invalid') }
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
const mask = (kind, value) => value == null ? null : createHash('sha256').update(JSON.stringify([kind,value])).digest('hex').slice(0,20)
const series = (env, k) => JSON.stringify([env,k.sender,k.application,k.kind,k.value])
const keyTypes = ['UNB','UNH','BGM','IDE','DM']
function validate(entry) {
  check(uuid(entry.companyId) && uuid(entry.messageId) && sha(entry.sha256) && ['test','production'].includes(entry.environment))
  check(['wal_accepted','transport_accepted','counterparty_reply','wal_not_sent','unknown'].includes(entry.proof))
  check(Array.isArray(entry.keys))
  for (const k of entry.keys) {
    check(keyTypes.includes(k.kind) && [k.sender,k.application,k.value].every(v => typeof v === 'string' && v.length <= 256))
    check(k.sender.trim() && k.value.trim() && (k.kind !== 'UNB' || k.application === '') && (k.kind !== 'UNH' || k.application.trim()))
  }
}

/** Journal proofs are verified by the operator before import. No absence of
 * evidence, stale lock, or rejection of one attempt establishes non-delivery. */
export function checkRestore(snapshot, journal) {
  check(instant(journal.stop) && Array.isArray(journal.entries))
  const groups = new Map(), owners = new Map(), identities = new Map(), used = new Map()
  function group(company, environment, message) {
    const key = JSON.stringify([company,environment,message])
    if (!groups.has(key)) {
      groups.set(key, { key, company, environment, message, rows: [], journal: [], refs: new Map() })
      identities.set(message, (identities.get(message) ?? 0) + 1)
    }
    return groups.get(key)
  }
  function owner(index, key, scopedId) {
    if (!index.has(key)) index.set(key,new Set())
    index.get(key).add(scopedId)
  }
  for (const row of snapshot) {
    const g = group(row.company_id,row.environment,row.message_id)
    g.rows.push(row)
    if (row.lane === 'original') {
      for (const k of row.ref ?? []) owner(used,series(g.environment,k),g.key)
    } else if (row.ref) {
      const key = series(g.environment,row.ref)
      g.refs.set(key,row.ref)
      owner(owners,key,g.key)
      owner(used,key,g.key)
    }
  }
  journal.entries.forEach((entry,i) => {
    validate(entry)
    const g = group(entry.companyId,entry.environment,entry.messageId)
    g.journal.push({ ...entry, number: i+1 })
    for (const k of entry.keys) owner(used,series(g.environment,k),g.key)
  })
  const messages = [], missingNumbers = []
  const summary = { sent: 0, unsent: 0, unclear: 0 }
  for (const g of groups.values()) {
    const rows = g.rows, entries = g.journal
    const base = rows.find(r => r.lane === 'original')
    const reasons = new Set()
    if (!base || !sha(base.digest)) reasons.add('original_missing')
    if (identities.get(g.message) !== 1 || !uuid(g.company)) reasons.add('scope_conflict')
    if (rows.some(r => r.expected != null && r.expected !== base?.digest)
      || entries.some(e => e.sha256 !== base?.digest)) reasons.add('hash_unverified')
    // Bind every source independently to the full original. Two partial lists
    // must not combine to qualify an assertion of non-delivery.
    const expected = new Map((base?.ref ?? []).map(k => [series(g.environment,k),k]))
    const exact = keys => keys.length === expected.size && new Set(keys).size === keys.length && keys.every(k => expected.has(k))
    if (!expected.size || !exact([...g.refs.keys()]) ||
      entries.some(e => !exact(e.keys.map(k => series(g.environment,k))))) reasons.add('keys_unverified')
    const refs = new Map([...expected,...g.refs])
    for (const entry of entries) for (const k of entry.keys) refs.set(series(g.environment,k),k)
    const senders = [...new Set([...refs.values()].filter(k => k.kind === 'UNB').map(k => k.sender))]
    const scope = { company: mask('company',g.company), environment: ['test','production'].includes(g.environment) ? g.environment : null,
      sender: senders.length === 1 ? mask('sender',senders[0]) : null, message: mask('message',g.message) }
    if ([...g.refs.values()].filter(k => k.kind === 'UNB').length !== 1) reasons.add('sender_unverified')
    for (const [key,k] of refs) {
      if (used.get(key).size > 1) reasons.add('number_conflict')
      if (!owners.get(key)?.has(g.key)) {
        reasons.add('number_missing')
        missingNumbers.push({ ...scope, kind: keyTypes.includes(k.kind) ? k.kind : null, seriesOwner: mask('sender',k.sender),
          application: mask('application',k.application), number: mask('number',k.value),
          occupied: owners.has(key), entries: entries.filter(e => e.keys.some(r => series(g.environment,r) === key)).map(e => e.number) })
      }
    }
    const proof = new Set(entries.map(e => e.proof))
    const negative = proof.has('wal_not_sent')
    const positive = ['wal_accepted','transport_accepted','counterparty_reply'].some(p => proof.has(p))
    if (positive && negative) reasons.add('proof_conflict')
    if (!entries.length || proof.has('unknown')) reasons.add('proof_incomplete')
    if (negative && (entries.some(e => e.through !== journal.stop) || rows.some(r => r.risk ||
      (['original','queue'].includes(r.lane) && !['draft','queued','prepared'].includes(r.state))))) reasons.add('non_delivery_unverified')
    const outcomes = rows.filter(r => ['transport','dispatch_result'].includes(r.lane))
    if (outcomes.length > 1 || outcomes.some(r => r.state !== 'accepted')
      || rows.filter(r => r.lane === 'dispatch').length !== outcomes.filter(r => r.lane === 'dispatch_result').length
      || rows.some(r => ['partial','unknown','uncertain'].includes(r.state))) reasons.add('transport_unresolved')
    const verdict = reasons.size ? 'unclear' : positive ? 'sent' : negative ? 'unsent' : 'unclear'
    summary[verdict]++
    messages.push({ ...scope, verdict, entries: entries.map(e => e.number), reasons: [...reasons].sort() })
  }
  const order = (a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b))
  const totals = new Map()
  for (const { company, environment, sender, verdict } of messages) {
    const key = JSON.stringify([company,environment,sender])
    if (!totals.has(key)) totals.set(key, { company,environment,sender,sent:0,unsent:0,unclear:0 })
    totals.get(key)[verdict]++
  }
  return { summary, groups: [...totals.values()].sort(order), messages: messages.sort(order), missingNumbers: missingNumbers.sort(order) }
}

export function readSnapshot(socket, port, database, user) {
  check(/^\/[A-Za-z0-9_./-]+$/.test(socket) && /^\d{1,5}$/.test(port) && Number(port) > 0 && Number(port) <= 65535)
  check([database,user].every(v => /^[a-zA-Z_][a-zA-Z_0-9-]*$/.test(v)))
  const result = spawnSync('psql', ['-X','-qAt','-w','-v','ON_ERROR_STOP=1','-h',socket,'-p',port,'-U',user,'-d',database],
    { input: snapshotSql, encoding: 'utf8', env: { PATH: process.env.PATH, PGCLIENTENCODING: 'UTF8', PGPASSFILE: '/dev/null',
      PGOPTIONS: '-c default_transaction_read_only=on' }, maxBuffer: 256 * 1024 * 1024 })
  check(result.status === 0)
  return result.stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [socket,port,database,user,file] = process.argv.slice(2)
    check(process.argv.length === 7)
    const journal = JSON.parse(readFileSync(file, 'utf8'))
    const report = checkRestore(readSnapshot(socket, port, database, user), journal)
    process.stdout.write(JSON.stringify(report, null, 2) + '\n')
  } catch {
    process.stderr.write('Avstämningen kunde inte slutföras. Kontrollera lokal kopia, läsrättigheter och journalformat.\n')
    process.exitCode = 1
  }
}
