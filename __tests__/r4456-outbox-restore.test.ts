// r4456: TR.12, TR.15, NY.54 (15.7)
import { expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { checkRestore, snapshotSql } from '../scripts/ediel-restore-check.mjs'
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { isCaptured } from './helpers/forwardMigration'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { ruleEditionBlock } from './helpers/smodeDb'
import { prepareServiceRole } from './helpers/pgliteServiceClient'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const company = (n: number) => id(10 + n % 3)
const message = (n: number) => id(100 + n)
const outbox = (n: number) => id(200 + n)
const wire = (n: number, ref = n) =>
  `UNB+UNOC:3+41001:14+52001:14+261101:0800+I${ref}++23-DDQ-PRODAT++1++1'UNH+H${n}+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+B${n}+9+AB'UNT+3+H${n}'UNZ+1+I${ref}'`

// Fixture clock, independent of the duration of a dump or SLA configuration.
const restart = Date.now()
const at = (minutes: number) => new Date(restart + minutes * 60_000).toISOString()
const backup = at(-120)
const seed = async (db: PGlite, sql: string) => {
  await db.transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    await tx.exec(sql)
  })
}

async function queue(db: PGlite, n: number, time: string) {
  await seed(db, `insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,
    rule_profile_version_id,rule_pack_checksum,interchange_reference,created_at,updated_at)
    values('${message(n)}','${company(n)}','test','outbound','edifact','PRODAT','Z03','queued',$wire$${wire(n)}$wire$,
      '${id(9)}','synthetic','I${n}','${time}','${time}');
    insert into ediel_outbox(id,company_id,ediel_message_id,status,priority,lock_key,message_family,environment,created_at,queued_at,updated_at)
    values('${outbox(n)}','${company(n)}','${message(n)}','queued',${n},'key${n}','PRODAT','test','${time}','${time}','${time}')`)
  await db.query('select gridex_ediel_wire_namespace.reserve(m) from ediel_messages m where id=$1', [message(n)])
}

// Same transport sender across tenants. Only UNB is repeated, never UNH/BGM.
async function tryReuse(db: PGlite, ref: number) {
  await db.query(`select gridex_ediel_wire_namespace.reserve(jsonb_populate_record(null::public.ediel_messages,
    jsonb_build_object('id',$1::uuid,'company_id',$2::uuid,'environment','test','direction','outbound',
      'message_family','PRODAT','raw_payload',$3::text)))`, [message(5),company(5),wire(5, ref)])
}

async function deadlines(db: PGlite) {
  return (await db.query(`select id,status,due_at <= $1::timestamptz overdue from ediel_sla_timers order by id`, [at(0)])).rows
}

async function reservations(db: PGlite) {
  return (await db.query<{wire_reference: string}>(`select wire_reference from gridex_ediel_wire_namespace.reservations
    where environment='test' and reference_kind='UNB' order by wire_reference`)).rows.map(r => r.wire_reference)
}

async function claim(db: PGlite) {
  return db.transaction(async tx => {
    await tx.exec('set local role service_role')
    const row = (await tx.query<{result: { items: { id: string }[] | null; staleTransitionCount: number }}>(
      "select gridex_claim_ediel_outbox_progress_v1('test',null,10,'offline-probe','10 minutes') result"
    )).rows[0].result
    return { claimed: (row.items ?? []).map(item => item.id).sort(), stale: row.staleTransitionCount }
  })
}

const evidence = (n: number, proof: string) => ({
  companyId: company(n), messageId: message(n), environment: 'test',
  sha256: createHash('sha256').update(wire(n)).digest('hex'), proof,
  ...(proof === 'wal_not_sent' ? { through: at(0) } : {}),
  keys: [
    { sender: '41001', application: '', kind: 'UNB', value: 'I' + n },
    { sender: '41001', application: 'I' + n, kind: 'UNH', value: 'H' + n },
    { sender: '41001', application: '23-DDQ-PRODAT', kind: 'BGM', value: 'B' + n },
  ],
})
async function report(db: PGlite, old: boolean) {
  const snapshot = (await db.exec(snapshotSql)).flatMap(r => (r.rows as {record: unknown}[]).map(x => x.record))
  const journal = [evidence(1,'transport_accepted'), evidence(2,'unknown'), evidence(3,'wal_not_sent'), evidence(4,'wal_not_sent')]
  const check = (entries: unknown[]) => checkRestore(snapshot, { stop: at(0), entries })
  const result = check(journal)
  expect(result.summary).toEqual({ sent: 1, unsent: old ? 1 : 2, unclear: old ? 2 : 1 })
  expect(result.missingNumbers.map(r => r.kind).sort()).toEqual(old ? ['BGM','UNB','UNH'] : [])
  expect(new Set(result.messages.map(r => r.company)).size).toBe(3)
  expect(new Set(result.messages.map(r => r.sender)).size).toBe(1)
  expect(JSON.stringify(result)).not.toMatch(/"41001"|test@example|originalHash|23-DDQ|raw_payload/)
  expect(result.groups).toHaveLength(3)
  expect(check([]).summary.unsent).toBe(0)
  expect(check([evidence(3,'counterparty_reply')]).summary.sent).toBe(1)
  expect(check([evidence(3,'wal_accepted')]).summary.sent).toBe(1)
  expect(check([evidence(3,'wal_accepted'), evidence(3,'unknown')]).summary.sent).toBe(0)
  expect(check([evidence(3,'wal_accepted'), evidence(3,'transport_accepted')]).summary.sent).toBe(1)
  const transport = { company_id:company(1), environment:'test', message_id:message(1), lane:'dispatch_result', state:'accepted', risk:true }
  const both = checkRestore([...snapshot, transport, ...(old ? [{...transport, lane:'transport'}] : [])], { stop:at(0), entries:[journal[0]] })
  expect(both.summary.sent).toBe(0)
  expect(both.messages).toHaveLength(old ? 3 : 4)
  const rejected = checkRestore([...snapshot, { ...transport, lane:'transport', state:'all_rejected' }], {stop:at(0), entries:[journal[0]]})
  expect(rejected.summary.sent).toBe(0)
  for (const keys of [[], journal[2].keys.slice(0,1), [...journal[2].keys,journal[2].keys[0]]]) {
    expect(check([{...journal[2], keys}]).summary.unsent).toBe(0)
  }
  expect(check([{...journal[0], keys:[]}]).summary.sent).toBe(0)
  const truncated = snapshot.filter(r => (r as { ref?: {value?:string} }).ref?.value !== 'B3')
  const incomplete = checkRestore(truncated, { stop: at(0), entries: [{...journal[2], keys:journal[2].keys.slice(0,2)}] })
  expect(incomplete.summary.unsent).toBe(0)
  expect(incomplete.missingNumbers.map(r => r.kind)).toEqual(['BGM'])
  expect(check([{...journal[0], sha256: '0'.repeat(64)}]).summary.sent).toBe(0)
  expect(check([journal[0], evidence(1, 'wal_not_sent')]).summary.sent).toBe(0)
  expect(check([journal[0], evidence(1, 'wal_not_sent')]).summary.unsent).toBe(0)
  expect(check([evidence(2,'wal_not_sent')]).summary.unsent).toBe(0)
  expect(check([{ ...journal[2], through: at(-1) }]).summary.unsent).toBe(0)
  expect(check([{...journal[0], companyId: company(3)}]).summary.sent).toBe(0)
  const taken = check([{...journal[0],messageId:message(99), companyId:company(3)}])
  expect(taken.missingNumbers.map(r=>r.occupied)).toEqual([true,true,true])
  expect(() => check([{...journal[0],proof:'199001011234'}])).toThrow('restore_input_invalid')
  expect(check([{...journal[0], environment: 'production'}]).summary.sent).toBe(0)
  for (const key of [{...journal[0].keys[0], sender:'42002'}, {...journal[0].keys[1], application:'I99'},
    {...journal[0].keys[2], application:'other'}, {...journal[0].keys[2], sender:'42002'}]) {
    expect(check([{...journal[0], keys:[key]}]).missingNumbers).toHaveLength(1)
  }
  expect(check([journal[0], journal[0]]).summary.sent).toBe(1)
  expect(check([{...journal[0], keys:[{...journal[0].keys[2], value:'199001011234'}]}]).missingNumbers).toHaveLength(1)
  expect(JSON.stringify(check([{...journal[0], keys:[{...journal[0].keys[2], value:'199001011234'}]}]))).not.toContain('199001011234')
}

it('restores a two-hour-old database and probes the real claim without any transport', async () => {
  let db = await createFullCanonicalDatabase()
  try {
    // Som i drift: regelutgåvan och regelpaketen finns när migreringarna körs. Schemaexporten saknar raderna.
    await db.exec(ruleEditionBlock(readFileSync('supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql', 'utf8')))
    await insertMigrationReferenceRows(db, ['public.ediel_rule_packs', 'public.ediel_rule_pack_sources'], isCaptured)
    await applyPendingMigrations(db, '20270120580000')
    await prepareServiceRole(db)
    await db.exec('select gridex_ediel_wire_namespace.inspect_legacy_v1()')
    await seed(db, `insert into companies(id,name,status) values ${[1,2,3].map(n => "('" + company(n) + "','Test " + n + "','active')").join(',')}`)
    for (const n of [1,2,3]) await queue(db, n, backup)
    await seed(db, `update ediel_outbox set status='sending',locked_at='${backup}',locked_by='previous',
       current_send_attempt_id='${id(300)}',attempts=1 where id='${outbox(2)}';
      insert into ediel_sla_timers(id,company_id,ediel_message_id,timer_type,due_at,created_at,updated_at)
       values('${id(401)}','${company(1)}','${message(1)}','final_approval_deadline','${at(-30)}','${backup}','${backup}')`)
    const archive = await db.dumpDataDir('none')
    const observed = at(-60)
    await queue(db, 4, observed)
    // Synthetic post-backup observations. No transmission, credentials or provider code.
    await seed(db, `update ediel_messages set status='sent',message_sent_at='${observed}' where id='${message(1)}';
      update ediel_outbox set status='sent',sent_at='${observed}',attempts=1 where id='${outbox(1)}';
      insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,
        created_at,entered_at,observed_at,classification,provider_result)
      select '${id(501)}',id,company_id,environment,'${id(99)}','{}',jsonb_build_object('originalHash',encode(sha256(convert_to(raw_payload,'UTF8')),'hex')),
        '${observed}','${observed}','${observed}','accepted','{"accepted":["test@example.invalid"]}'
      from ediel_messages where id='${message(1)}';
      insert into gridex_ediel_transport.reservations(message_id,attempt_id,state) values ('${message(1)}','${id(501)}','observed');
      update ediel_sla_timers set status='resolved',updated_at='${observed}' where id='${id(401)}';
      insert into ediel_sla_timers(id,company_id,ediel_message_id,timer_type,due_at,created_at,updated_at)
      values('${id(404)}','${company(4)}','${message(4)}','final_approval_deadline','${at(60)}','${observed}','${observed}')`)
    const external = (await db.query<{ company_id: string; environment: string; message_id: string; classification: string; hash: string }>(`select company_id,environment,message_id,classification,binding->>'originalHash' hash
      from gridex_ediel_transport.attempts`)).rows
    expect(external).toEqual([{ company_id: company(1), environment: 'test', message_id: message(1),
      classification: 'accepted', hash: expect.stringMatching(/^[a-f0-9]{64}$/) }])
    const completeArchive = await db.dumpDataDir('none')
    await db.close()

    // A disconnected, disposable copy. The external receipt is kept outside both archives.
    db = new PGlite({ loadDataDir: archive, extensions: { btree_gist } })
    await report(db, true)
    const elapsed = await db.query(`select extract(epoch from ($1::timestamptz - queued_at))::int seconds
      from ediel_outbox where id=$2`, [at(0),outbox(1)])
    expect(elapsed.rows).toEqual([{ seconds: 7200 }])
    expect((await db.query('select id from gridex_ediel_transport.attempts')).rows).toEqual([])
    expect((await db.query('select message_id from gridex_ediel_transport.reservations')).rows).toEqual([])
    expect(await deadlines(db)).toEqual([{ id: id(401), status: 'open', overdue: true }])
    expect(await reservations(db)).toEqual(['I1','I2','I3'])
    await expect(tryReuse(db, 1)).rejects.toThrow('ediel_wire_reference_namespace_collision')
    // A blind restart would offer the already accepted message again.
    expect(await claim(db)).toEqual({ claimed: [outbox(1),outbox(3)], stale: 1 })
    expect((await db.query(`select m.company_id,m.environment,m.id message_id,
       encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') hash
      from ediel_messages m join ediel_outbox o on (o.company_id,o.ediel_message_id)=(m.company_id,m.id)
      where o.status='sending' and o.id=$1`, [outbox(1)])).rows).toEqual([{
      company_id: external[0].company_id, environment: external[0].environment,
      message_id: external[0].message_id, hash: external[0].hash,
    }])
    expect((await db.query('select status from ediel_outbox where id=$1', [outbox(2)])).rows)
      .toEqual([{ status: 'delivery_uncertain' }])
    await tryReuse(db, 4)
    expect((await db.query(`select company_id from gridex_ediel_wire_namespace.reservations
      where reference_kind='UNB' and wire_reference='I4'`)).rows).toEqual([{ company_id: company(5) }])
    await db.close()

    // Safe control: restore a consistent later recovery point before restarting.
    db = new PGlite({ loadDataDir: completeArchive, extensions: { btree_gist } })
    await report(db, false)
    expect((await db.query(`select a.company_id,a.environment,a.message_id,a.classification,a.binding->>'originalHash' hash
      from gridex_ediel_transport.attempts a join gridex_ediel_transport.reservations r
      on (a.id,a.message_id)=(r.attempt_id,r.message_id) and r.state='observed'`)).rows).toEqual(external)
    expect(await deadlines(db)).toEqual([{ id: id(401), status: 'resolved', overdue: true },
      { id: id(404), status: 'open', overdue: false }])
    expect(await reservations(db)).toEqual(['I1','I2','I3','I4'])
    await expect(tryReuse(db, 4)).rejects.toThrow('ediel_wire_reference_namespace_collision')
    const first = await claim(db)
    expect(first).toEqual({ claimed: [outbox(3),outbox(4)], stale: 1 })
    expect(await claim(db)).toEqual({ claimed: [], stale: 0 })

    // Crash after acquiring both rows. Reopen a third physical snapshot before
    // either worker reports a transport outcome. Never call a transport here.
    const interrupted = await db.dumpDataDir('none')
    await db.close()
    db = new PGlite({ loadDataDir: interrupted, extensions: { btree_gist } })
    expect(await claim(db)).toEqual({ claimed: [], stale: 0 })
    // Age just the two synthetic locks instead of sleeping for ten minutes.
    await seed(db, `update ediel_outbox set locked_at=now()-interval '11 minutes'
      where status='sending' and id in ('${outbox(3)}','${outbox(4)}')`)
    const retry = await claim(db)
    expect(retry).toEqual({ claimed: [], stale: 2 })
    expect((await db.query('select id,status from ediel_outbox order by id')).rows).toEqual([
      { id: outbox(1), status: 'sent' },
      ...[2,3,4].map(n => ({ id: outbox(n), status: 'delivery_uncertain' })),
    ])
    expect(await reservations(db)).toEqual(['I1','I2','I3','I4'])
    expect((await db.query('select message_id from gridex_ediel_transport.attempts')).rows)
      .toEqual([{ message_id: message(1) }])
    expect(await claim(db)).toEqual({ claimed: [], stale: 0 })
  } finally { await db.close() }
}, 240000)
