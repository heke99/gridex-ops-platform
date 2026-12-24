// r4456: VD-02, J10, J11, SV.02, F11
// ediel-rule: PRODAT-VERSION-SAND
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { observeAssignedProdatHeaderNegativeField } from '@/lib/inbound-mail/prodatAssignedHeaderRejectionIntake'
import { buildAckDraftForSource } from '@/lib/ediel/ack'
import { readProdatCommonHeaderRejectionEvidence } from '@/lib/ediel/ack/prodatCommonHeaderRejectionAuthority'
import { observeReceivedProdatHeaderRejection } from '@/lib/ediel/prodat/receivedProdatHeaderRejection'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration, topLevelStatements } from './helpers/forwardMigration'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { ruleEditionBlock } from './helpers/smodeDb'
import { addProductionConstraints } from './helpers/r443ProductionForm'

const io = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: vi.fn() }))
let db: PGlite
const march = '2027-03-31T21:59:59.999Z', april = '2027-03-31T22:00:00Z'
const id = (n: number) => '00420000-0000-4000-8000-' + String(n).padStart(12, '0')
const actors = ['91101', '91102', '21660']
const point = '735999000000000001'
const value = async (sql: string, args: unknown[] = []) => (await db.query<{ v: unknown }>('select ' + sql + ' v', args)).rows[0].v

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(march) })
  db = await createFullCanonicalDatabase()
  await db.exec(ruleEditionBlock(readMigration('20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql')))
  // Alla föregångare i samma ordning som i drift, även 10.2b (20270120540200) som ändrar samma kontroll av utkorgen.
  await applyPendingMigrations(db, '20270120566001')
  await applyForwardMigration(db, '20270120566001_prodat_renew_unsent_header')
  // Load the registered header, correction and process projections from the public migrations.
  for (const [file, name] of [
    ['20260930205320_ediel_prodat_common_header_rejection_authority', 'gridex_ediel_common_header.source_editions'],
    ['20261010102349_ediel_assigned_prodat_header_negative_birth', 'gridex_ediel_header_negative_birth.guide_extensions'],
    ['20260930173632_ediel_immutable_source_legal_context', 'gridex_ediel_readiness.source_editions'],
  ]) {
    const rows = topLevelStatements(readMigration(file + '.sql')).filter(s => s.startsWith('INSERT INTO ' + name))
    expect(rows).toHaveLength(1)
    await db.exec(rows[0])
  }
  await db.exec(addProductionConstraints())
  // Seed the already received originals, without invoking intake or transport.
  await db.exec(`set session_replication_role=replica;
    insert into public.ediel_rule_packs(market,family,guide_version,guide_revision,unh_association_code,valid_from,status,source_document,source_hash)
    values('electricity','PRODAT','26.A','3','E2SE6A','2026-04-01','active','synthetic',repeat('a',64))`)
  for (const [i, legal] of actors.entries()) {
    await db.query("insert into public.companies(id,name,status) values($1,'Fixture','active')",[id(i)])
    await db.query("insert into public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values($1,'test',$2,'EdielId',$3,'2026-01-01')", [id(i), id(10+i), legal])
    await db.query("insert into public.tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values($1,'test',$2,'electricity_supplier','2026-01-01')", [id(i), id(10+i)])
    await db.query("insert into public.tenant_ediel_profiles(company_id,environment,is_enabled,valid_from) values($1,'test',true,'2026-01-01')", [id(i)])
  }
  await db.exec('set session_replication_role=origin')
}, 180000)
afterAll(async () => { vi.useRealTimers(); await db?.close() })

async function original(i: number, field: string, received = march) {
  const source = id(1000 + i*1000 + Number(field)), company = id(i), actor = id(10+i)
  const app = field === '311' ? null : '23-DDQ-PRODAT'
  const code = field === '202' ? 'PRODAT_UNKNOWN' : 'Z04'
  const parts = [
    `UNB+UNOC:3+99001:14+21660:14+270331:1200+I++${app ?? ''}++++1`,
    'UNH+T1+PRODAT:D:97A:UN:E2SE6A', `BGM+${field === '202' ? '' : code}+TESTDOC+9+AB`,
    'DTM+137:202703311200:203', 'DTM+ZZZ:1:805', 'NAD+FR+99001:160:SVK+++++++SE', `NAD+DO+${actors[i]}:160:SVK+++++++SE`,
    'LIN+1++' + point + ':::9', ...(field === '223' ? [] : ['CCI++Z13','CAV+Z25']), 'RFF+LI:OWN',
  ]
  if (received === april) {
    parts[0] = parts[0].replace('270331:1200','270401:0000')
    parts[1] = parts[1].replace('E2SE6A','E2SE7A')
  }
  const raw = [...parts, 'UNT+' + parts.length + '+T1', 'UNZ+1+I', ''].join("'")
  await db.exec('set local session_replication_role=replica')
  await db.query(`insert into public.ediel_messages(id,company_id,resolved_company_id,created_by,inbound_email_message_id,mailbox_message_id,
    environment,direction,message_standard,message_family,message_code,status,raw_payload,message_received_at,
    application_reference,interchange_reference,sender_ediel_id,receiver_ediel_id,message_version)
    values($1,$2,$2,$3,$4,$4::uuid::text,'test','inbound','edifact','PRODAT',$5,'validation_failed',$6,$7,$8,'I','99001','21660',$9)`,
  [source, company, actor, id(4000+i), code, raw, received, app, received===april?'E2SE7A':'E2SE6A'])
  await db.query(`insert into gridex_ediel_header_negative_birth.receipts
    select m.id,company_id,environment,created_by,inbound_email_message_id,gen_random_uuid(),encode(sha256(convert_to(raw_payload,'UTF8')),'hex'),
      message_received_at,message_received_at,txid_current(),'consumed',
      jsonb_build_object('messageCode',message_code,'applicationReference',application_reference,'interchangeReference',interchange_reference,
        'senderEdielId',sender_ediel_id,'receiverEdielId',receiver_ediel_id),
      gridex_ediel_header_negative_birth.family_basis_v1(company_id,environment,raw_payload,message_received_at,message_received_at,
        gridex_ediel_header_negative_birth.classify_v1(raw_payload)) || jsonb_build_object('sourceMessageId',id,'assignedNegativeBirthReceiptId',id)
    from public.ediel_messages m where id=$1`, [source])
  await db.query(`insert into gridex_ediel_technical_ack.sources(source_message_id,company_id,environment,payload_sha256,observed_at,source_received_at,status,evidence)
    select source_message_id,company_id,environment,payload_sha256,observed_at,source_received_at,'ready','{}'
    from gridex_ediel_header_negative_birth.receipts where source_message_id=$1`, [source])
  await db.exec('set local session_replication_role=origin')
  const result = await db.query<{ data: {evidence: Record<string, unknown>} }>(`select jsonb_build_object('version',1,'sourceMessage',to_jsonb(m),
    'evidence',gridex_ediel_header_negative_birth.evidence_v1(m)||jsonb_build_object('syntaxAssessmentId',$1::uuid)) data
    from public.ediel_messages m where id=$1`, [source])
  const data = result.rows[0].data
  expect(data.evidence).toMatchObject({ negativeField: {fieldCode:field}, familyEdition: {version:'26.A:r3'} })
  io.rpc.mockResolvedValueOnce({ data, error: null })
  const { sourceMessage, evidence } = await readProdatCommonHeaderRejectionEvidence({companyId:company, environment:'test',
    sourceMessageId:source, actorUserId:actor, expectedRawPayload:raw})
  const draft = () => buildAckDraftForSource({sourceMessage, ackFamily:'APERAK', outcome:'negative',
    applicationErrors:observeReceivedProdatHeaderRejection(raw), ...(field==='311'?{prodatCommonHeaderRejectionEvidence:evidence}:{})}).rawPayload!
  const message = (reply:string) => ({company_id:company, environment:'test', direction:'outbound', message_family:'APERAK',
    message_code:'APERAK', related_message_id:source, raw_payload:reply})
  const check = (reply:string, overrides = {}) => db.query(`select gridex_ediel_common_header.assert_ack_v1(
    jsonb_populate_record(null::public.ediel_messages,$1),$2)`, [{...message(reply),...overrides}, evidence])
  return {draft, check, source, raw, message, evidence}
}

it.each(['202','311','223'])('keeps the original and validates a new reply on both sides of midnight for %s', async field => {
  await db.exec('begin')
  try {
    for (const i of actors.keys()) {
      vi.setSystemTime(new Date(march))
      const {draft,check,source,raw} = await original(i,field)
      const pending = draft()
      expect(pending).toContain('APERAK:D:96A:UN:E2SE6A')
      await check(pending)
      await db.exec('savepoint early')
      await expect(check(pending.replace('E2SE6A','E2SE7A').replace('270331:2359','270401:0000'))).rejects.toThrow('assigned_prodat_negative_ack_scope_required')
      await db.exec('rollback to early')
      vi.setSystemTime(new Date(april))
      const current = draft()
      expect(current).toContain('APERAK:D:96A:UN:E2SE7A')
      await check(current)
      expect(await value('(select raw_payload from public.ediel_messages where id=$1)',[source])).toBe(raw)
      for (const [text, overrides] of [[pending,{}],[pending,{message_sent_at:march}],[current.replace('E2SE7A','E2SE6A'),{}],
        [current.replace('E2SE7A','OTHER'),{}],[current,{company_id:id((i+1)%3)}],[current,{environment:'production'}]] as const) {
        await db.exec('savepoint bad')
        await expect(check(text,overrides)).rejects.toThrow()
        await db.exec('rollback to bad')
      }
    }
  } finally { await db.exec('rollback') }
}, 30000)

it.each(['202','311','223'])('preserves a recorded March decision for %s without allowing a second one', async field => {
  await db.exec('begin')
  try {
    vi.setSystemTime(new Date(march))
    const {draft, check, message, source, evidence} = await original(0,field)
    const raw = draft(), witness = id(6000), ack = id(6001)
    const snapshot = { prodatCommonHeaderNegativeWitnessId:witness }
    const reserve = (reply:string, key:string) => db.query(`select gridex_ediel_ack_guide.require_prodat_scope_v1(
      jsonb_populate_record(null::public.ediel_messages,$1))`, [{...message(reply), id:key, execution_context_snapshot:snapshot}])
    await db.exec('set local session_replication_role=replica')
    await db.query(`insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code,status,raw_payload,
      related_message_id,execution_context_snapshot) values($1,$2,'test','outbound','APERAK','APERAK','draft',$3,$4,$5)`,
    [ack,id(0),raw,source,snapshot])
    await db.query(`insert into gridex_ediel_common_header.negative_witnesses
      values($1,$2,'test',$3,$4,encode(sha256(convert_to($5,'UTF8')),'hex'),$6)`,[witness,id(0),source,id(10),raw,evidence])
    await db.query(`insert into gridex_ediel_common_header.negative_consumptions
      select id,$1,company_id,environment,payload_sha256 from gridex_ediel_common_header.negative_witnesses where id=$2`, [ack,witness])
    await db.exec('set local session_replication_role=origin')
    await reserve(raw,ack)
    vi.setSystemTime(new Date(april))
    await db.exec('savepoint expired')
    await expect(reserve(raw,ack)).rejects.toThrow('outbound_dispatch_prodat_edition_expired')
    await db.exec('rollback to expired')
    await expect(check(raw,{id:ack,message_sent_at:march})).rejects.toThrow('assigned_prodat_negative_ack_scope_required')
    await db.exec('rollback to expired')
    await expect(reserve(draft(),id(6002))).rejects.toThrow(field==='311'
      ? 'assigned_prodat_negative_ack_scope_required' : 'ediel_prodat_ack_scope_already_fixed')
    await db.exec('rollback to expired')
    // An already sent immutable original must still be readable after midnight.
    await db.exec('set local session_replication_role=replica')
    await db.query("update public.ediel_messages set message_sent_at=$2,status='sent' where id=$1 and company_id=$3",[ack,march,id(0)])
    await db.exec('set local session_replication_role=origin')
    await check(raw,{id:ack})
    await db.query('select gridex_ediel_ack_replay.require_readonly_prodat_ledger_v2(m) from public.ediel_messages m where id=$1',[ack])
    await db.exec('savepoint fixed')
    await expect(reserve(draft(),id(6002))).rejects.toThrow('ediel_prodat_ack_scope_already_fixed')
    await db.exec('rollback to fixed')
    expect(await value('(select ack_message_id from gridex_ediel_ack_guide.outbound_prodat_scopes where source_message_id=$1)',[source])).toBe(ack)
  } finally { await db.exec('rollback') }
}, 30000)

it.each(['202','311','223'])('also answers an April original for %s and keeps the original object references', async field => {
  await db.exec('begin')
  try {
    vi.setSystemTime(new Date(april))
    const {draft,check,raw:source} = await original(1,field,april)
    expect(observeAssignedProdatHeaderNegativeField(source.replace('270401:0000','270331:2359'))).toBeNull()
    expect(observeAssignedProdatHeaderNegativeField(source.replace('E2SE7A','UNKNOWN'))).toBeNull()
    const previous = source.replace('E2SE7A','E2SE6A')
    expect(observeAssignedProdatHeaderNegativeField(previous.replace('270401:0000','270414:2359'))).toBe(field)
    // The intake observer also sees the previous version in log mode.
    // The database decides whether there is an admissible source.
    const classify = (day:string) => value('gridex_ediel_header_negative_birth.classify_v1($1)',[previous.replace('270401:0000',day)])
    expect(await classify('270414:2359')).toMatchObject({fieldCode:field})
    expect(await classify('270415:0000')).toBeNull()
    const raw = draft()
    expect(raw).toContain('APERAK:D:96A:UN:E2SE7A')
    await check(raw)
    const changed = field === '223' ? raw.replace('RFF+LI:OWN','RFF+LI:OTHER') : raw.replace('RFF+ACW:TESTDOC','RFF+ACW:OTHER')
    await expect(check(changed)).rejects.toThrow('assigned_prodat_negative_ack_scope_required')
  } finally { await db.exec('rollback') }
}, 30000)

// r4456: 4.2d. Seed a protected, consumed old envelope and its physical decision.
// Activation, transport, current-source gates and the mail server are not used.
async function expired(i: number, field: string, queued: boolean) {
  vi.setSystemTime(new Date(march))
  const {source, message, draft, evidence} = await original(i,field)
  const ack=id(6300+i), replacement=id(6400+i), company=id(i), witness=id(6500+i), actor=id(10+i)
  const raw=draft()
  const common = {receiver_email:'receiver@example.test',receiver_ediel_id:'99001',ack_outcome:'negative',created_by:actor}
  const old = {...message(raw),...common,id:ack,execution_context_snapshot:{prodatCommonHeaderNegativeWitnessId:witness}}
  await db.exec('set local session_replication_role=replica')
  await db.query(`insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code,status,raw_payload,
    related_message_id,execution_context_snapshot,receiver_email,receiver_ediel_id,ack_outcome,created_by)
    values($1,$2,'test','outbound','APERAK','APERAK',$3,$4,$5,$6,$7,$8,'negative',$9)`,
  [ack,company,queued?'queued':'draft',raw,source,old.execution_context_snapshot,common.receiver_email,common.receiver_ediel_id,actor])
  await db.query(`insert into gridex_ediel_common_header.negative_witnesses
    values($1,$2,'test',$3,$4,encode(sha256(convert_to($5,'UTF8')),'hex'),$6)`,[witness,company,source,actor,raw,evidence])
  await db.query(`insert into gridex_ediel_common_header.negative_consumptions
    select id,$1,company_id,environment,payload_sha256 from gridex_ediel_common_header.negative_witnesses where id=$2`,[ack,witness])
  await db.query(`insert into gridex_ediel_common_header.negative_route_bindings values ($1,$2)`,
    [witness,{receiverEmail:common.receiver_email,receiverEdielId:common.receiver_ediel_id}])
  await db.query(`insert into gridex_ediel_wire_namespace.coverage select $1,payload_sha256,company_id,environment
    from gridex_ediel_common_header.negative_witnesses where id=$2`,[ack,witness])
  if (queued) await db.query(`insert into public.ediel_outbox(company_id,ediel_message_id,status,lock_key,message_family,environment)
    values($1,$2,'queued',$2::uuid::text,'APERAK','test')`,[company,ack])
  await db.exec('set local session_replication_role=origin')
  await db.exec(`create or replace function gridex_ediel_duplicate_responses.read_business_original_v1(c uuid,env text,source_id uuid,actor uuid,family text,ack_id uuid,phase text)
    returns jsonb language sql as $$ select jsonb_build_object('sourceMessage',to_jsonb(s),'ackMessage',to_jsonb(a))
    from public.ediel_messages s left join public.ediel_messages a on a.company_id=s.company_id and a.id=ack_id
    where s.company_id=c and s.environment=env and s.id=source_id $$`)
  const read = (wire:string) => value(`gridex_ediel_ack_replay.read_scope_v2($1,'test',$2,
    (select encode(sha256(convert_to(raw_payload,'UTF8')),'hex') from public.ediel_messages where id=$2 and company_id=$1),$3,'APERAK',$4)`,
    [company,source,actor,wire])
  const reserve = (row:unknown) => value('gridex_ediel_ack_guide.require_prodat_scope_v1(jsonb_populate_record(null::public.ediel_messages,$1))',[row])
  await reserve(old)
  const prepare = (row:unknown) => value('(select gridex_ediel_header_negative_birth.renew_v1(jsonb_populate_record(null::public.ediel_messages,$1),s) from public.ediel_messages s where s.id=$2)',[row,source])
  const prior = () => value('(select status from public.ediel_messages where id=$1 and company_id=$2)',[ack,company])
  const queue = () => value('(select status from public.ediel_outbox where ediel_message_id=$1 and company_id=$2)',[ack,company])
  const next = () => ({...message(draft()),...common,id:replacement,status:'draft',execution_context_snapshot:{prodatCommonHeaderNegativeWitnessId:id(6900+i)}})
  expect(await prepare(next())).toBeNull()
  expect(await read(raw)).toMatchObject({ackMessage:{id:ack}})
  vi.setSystemTime(new Date(april))
  return {source,ack,raw,company,actor,prepare,reserve,prior,queue,read,next:next()}
}

it.each(['202','311','223'])('renews only the envelope for %s and keeps the decision and original bytes',async field=>{
  await db.exec('begin')
  try {
    for(const i of actors.keys()){
      const {source,ack,raw,company,prepare,reserve,prior,queue,read,next}=await expired(i,field,i!==0)
      expect(await read(next.raw_payload)).toBeNull()
      await db.exec('savepoint changing')
      await expect(prepare({...next,receiver_email:'other@example.test'})).rejects.toThrow()
      await db.exec('rollback to changing')
      await expect(prepare({...next,raw_payload:next.raw_payload.replace(/ERC\+[^:]+:/,'ERC+0:')})).rejects.toThrow()
      await db.exec('rollback to changing')
      expect(await prepare(next)).toBe(ack)
      expect(await prior()).toBe(i===0?'draft':'queued')
      expect(await queue()).toBe(i===0?null:'superseded')
      const row={...next,requeue_of_message_id:ack}
      await reserve(row)
      await value('gridex_ediel_ack_replay.require_readonly_prodat_ledger_v2(jsonb_populate_record(null::public.ediel_messages,$1))',[row])
      expect(await value('(select ack_message_id from gridex_ediel_ack_guide.outbound_prodat_scopes where source_message_id=$1)',[source])).toBe(ack)
      expect(await value('(select raw_payload from public.ediel_messages where id=$1 and company_id=$2)',[ack,company])).toBe(raw)
      await db.exec('set local session_replication_role=replica')
      await db.query(`insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code,status,raw_payload,
        related_message_id,requeue_of_message_id,execution_context_snapshot,ack_outcome)
        values($1,$2,'test','outbound','APERAK','APERAK','draft',$3,$4,$5,$6,'negative')`,
      [row.id,company,row.raw_payload,source,ack,row.execution_context_snapshot])
      await db.exec('set local session_replication_role=origin')
      expect(await read(next.raw_payload)).toMatchObject({ackMessage:{id:row.id}})
      await db.exec('savepoint twice')
      if(i!==0){
        await expect(db.query("update public.ediel_outbox set status='queued' where company_id=$1 and ediel_message_id=$2",[company,ack])).rejects.toThrow('ediel_header_envelope_retired')
        await db.exec('rollback to twice')
      }
      await expect(reserve({...row,id:id(8000+i)})).rejects.toThrow()
      await db.exec('rollback to twice')
      await db.exec('rollback to changing')
      expect(await prior()).toBe(i===0?'draft':'queued')
      expect(await queue()).toBe(i===0?null:'queued')
    }
  } finally { await db.exec('rollback') }
}, 30000)

it.each(['prepared','entered','locked','uncertain'])('holds %s transport without closing its row',async state=>{
  await db.exec('begin')
  try {
    const {ack,company,actor,prepare,queue,next}=await expired(0,'311',true)
    await db.exec('set local session_replication_role=replica')
    if(state==='locked'||state==='uncertain')await db.query(`update public.ediel_outbox set status=$1,locked_at=now() where ediel_message_id=$2`,
      [state==='locked'?'sending':'delivery_uncertain',ack])
    else await db.query(`insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at)
      values(gen_random_uuid(),$1,$2,'test',$3,'{}','{}',case when $4 then now() end)`,[ack,company,actor,state==='entered'])
    await db.exec('set local session_replication_role=origin; savepoint stopped')
    await expect(prepare(next)).rejects.toThrow('ediel_header_edition_review_required')
    await db.exec('rollback to stopped')
    expect(await queue()).not.toBe('superseded')
    expect(await value('(select count(*)::int from gridex_ediel_header_negative_birth.renewals)')).toBe(0)
  } finally { await db.exec('rollback') }
})

// Samma utkorgskontroll ändras av 4.2d och 10.2b. Båda ska gälla samtidigt.
const row = async (ack: string) => (await db.query<{ status: string; blocked_reason: string | null; attempts: number; send_attempt_count: number; current_send_attempt_id: string | null; locked_at: string | null }>(
  'select status,blocked_reason,attempts,send_attempt_count,current_send_attempt_id,locked_at from public.ediel_outbox where ediel_message_id=$1',[ack])).rows[0]
const claim = (ack: string) => db.query(`update public.ediel_outbox set status='sending',locked_at=now(),locked_by='w',attempts=attempts+1,
  send_attempt_count=send_attempt_count+1,current_send_attempt_id=gen_random_uuid() where ediel_message_id=$1`,[ack])

it('closes the replaced envelope and still blocks a reply whose erasure receipt cannot be read',async()=>{
  await db.exec('begin')
  try {
    const {ack,prepare,queue,next}=await expired(1,'223',true)
    await db.exec('savepoint renewed')
    expect(await prepare(next)).toBe(ack)
    expect(await queue()).toBe('superseded')
    await db.exec('rollback to renewed; set local session_replication_role=replica')
    await db.query("update public.ediel_messages set message_sent_at=$2,status='sent' where id=$1",[ack,march])
    await db.query("update public.ediel_outbox set status='failed' where ediel_message_id=$1",[ack])
    await db.exec(`set local session_replication_role=origin;
      create or replace function gridex_unattributed_intake.answered_before_erasure_v1(m public.ediel_messages) returns boolean language plpgsql as $$ begin raise exception 'read failed'; end $$`)
    await db.query("update public.ediel_outbox set status='queued' where ediel_message_id=$1",[ack])
    expect(await row(ack)).toMatchObject({status:'blocked',blocked_reason:'ediel_wrong_recipient_receipt_check_failed',attempts:0,current_send_attempt_id:null})
  } finally { await db.exec('rollback') }
},30000)

it('holds only the expired row when the queue is claimed, and lets the new envelope replace it',async()=>{
  await db.exec('begin')
  try {
    const {ack,prepare,next}=await expired(2,'202',true)
    await claim(ack)
    expect(await row(ack)).toEqual({status:'blocked',blocked_reason:'ediel_header_edition_expired',attempts:0,send_attempt_count:0,current_send_attempt_id:null,locked_at:null})
    expect(await value("(select array_agg(issue_type) from public.ediel_manual_review_items where ediel_message_id=$1)",[ack])).toEqual(['ediel_header_edition_expired'])
    await db.exec('savepoint held')
    await expect(db.query("update public.ediel_outbox set status='queued',blocked_reason=null where ediel_message_id=$1",[ack])).rejects.toThrow()
    await db.exec('rollback to held')
    expect(await prepare(next)).toBe(ack)
    expect(await row(ack)).toMatchObject({status:'superseded'})
    // En rad som ändå står i kö med ett ersatt kuvert hålls vid hämtningen. Hämtningen av andra rader fortsätter.
    await db.exec('set local session_replication_role=replica')
    await db.query("update public.ediel_outbox set status='queued' where ediel_message_id=$1",[ack])
    await db.exec('set local session_replication_role=origin')
    await claim(ack)
    expect(await row(ack)).toMatchObject({status:'blocked',blocked_reason:'ediel_header_envelope_retired',attempts:0})
  } finally { await db.exec('rollback') }
},30000)

it('records the outcome of an attempt that was claimed before midnight',async()=>{
  await db.exec('begin')
  try {
    const {ack}=await expired(0,'311',true)
    await db.exec('set local session_replication_role=replica')
    await db.query("update public.ediel_outbox set status='sending',attempts=1,send_attempt_count=1,locked_at='2027-03-31T21:00:00Z',locked_by='w',updated_at='2027-03-31T21:00:00Z',current_send_attempt_id=gen_random_uuid() where ediel_message_id=$1",[ack])
    await db.exec('set local session_replication_role=origin')
    await db.query('select * from gridex_ediel_outbox_claim.claim_v1(null,null,5,$1,$2::interval)',['w2','15 minutes'])
    expect(await row(ack)).toMatchObject({status:'delivery_uncertain',attempts:1,locked_at:null})
  } finally { await db.exec('rollback') }
},30000)
