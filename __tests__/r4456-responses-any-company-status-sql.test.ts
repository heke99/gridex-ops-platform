// r4456: NY.53, NY.58, NY.68
// CONTRL, APERAK och UTILTS-ERR sänds oavsett bolagets status. Affärer stoppas som förut.
// Databasens egna prövningar körs i hela schemat. Bolagens status sätts som livscykeln gör.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { begin, CLIENT_A, CLIENT_B, refusal, rollback, seed, uid } from './helpers/newBusinessGateDatabase'
import { AUTOMATION, business, createResponseDatabase, MEMBER, NO_MEMBERSHIP, original, originalFor, queue, response, RESPONSES, setStatus } from './helpers/responseStatusDatabase'

let db: PGlite
const value = async <T,>(sql: string, params: unknown[] = []) => (await db.query<{ value: T }>(sql, params)).rows[0]?.value
const decision = async (operation: string, company = CLIENT_A) => (await db.query<{ allowed: boolean; reason_code: string }>('select allowed,reason_code from canonical_tenant_operation_decision($1,$2)', [company, operation])).rows[0]
const open = (message: string, company = CLIENT_A, environment = 'production') => value<boolean>('select gridex_ediel_responses.message_send_open_v1($1,$2,$3) as value', [company, environment, message])
const mayRespond = (source: string | null, company = CLIENT_A) => value<boolean>('select gridex_ediel_responses.company_may_respond_v1($1,$2) as value', [company, source])
/** Redan stoppade rader, från tiden före migreringen. */
const STOPPED = { response: uid(801), err: uid(803), business: uid(805), restricted: uid(807), sent: uid(809) }

beforeAll(async () => {
  db = await createResponseDatabase(async (before) => {
    for (const id of [800, 806, 808]) await original(before, id, 'Z04')
    await original(before, 802, 'E66')
    await queue(before, 851, await response(before, 801, 'APERAK', 800), { status: 'blocked_tenant_state', reason: 'tenant_paused' })
    await queue(before, 853, await response(before, 803, 'UTILTS/ERR', 802), { status: 'blocked_tenant_state', reason: 'ediel_production_not_live' })
    await queue(before, 855, await business(before, 805, 'Z03'), { status: 'blocked_tenant_state', reason: 'tenant_paused', family: 'APERAK', code: 'APERAK' })
    await queue(before, 857, await response(before, 807, 'APERAK', 806), { status: 'blocked_tenant_state', reason: 'customer_processing_restricted' })
    await queue(before, 859, await response(before, 809, 'APERAK', 808), { status: 'sent' })
  })
}, 240_000)
afterAll(() => db?.close())
beforeEach(() => begin(db))
afterEach(() => rollback(db))

const CLOSED_FOR_BUSINESS = ['onboarding', 'paused', 'suspended', 'archived', 'pending_deletion', 'closed']

describe('NY.53, NY.58, NY.68: operationen ediel.response.send', () => {
  it.each(['active', ...CLOSED_FOR_BUSINESS])('är tillåten när bolaget är %s, utan live, bevis eller påslagen funktion', async (status) => {
    await setStatus(db, CLIENT_A, status)
    expect(await decision('ediel.response.send')).toEqual({ allowed: true, reason_code: 'allowed' })
    expect((await decision('ediel.production.send')).allowed).toBe(false)
  })
  it('är inte tillåten för ett raderat testbolag, en okänd status eller ett okänt bolag', async () => {
    await setStatus(db, CLIENT_A, 'deleted_test_only')
    expect(await decision('ediel.response.send')).toEqual({ allowed: false, reason_code: 'tenant_deleted_test_only' })
    await db.exec('alter table companies drop constraint companies_canonical_status_check, drop constraint companies_status_check')
    await setStatus(db, CLIENT_A, 'nytt_läge')
    expect(await decision('ediel.response.send')).toEqual({ allowed: false, reason_code: 'tenant_status_unknown' })
    expect(await decision('ediel.response.send', uid(999))).toEqual({ allowed: false, reason_code: 'tenant_not_found' })
  })
  it.each([['paused', 'tenant_paused'], ['closed', 'tenant_closed'], ['suspended', 'tenant_suspended'], ['archived', 'tenant_archived'], ['pending_deletion', 'tenant_pending_deletion']])('affärer är stoppade som förut när bolaget är %s', async (status, reason) => {
    await setStatus(db, CLIENT_A, status)
    for (const operation of ['ediel.production.send', 'ediel.test.process', 'email.send', 'customer_automation.execute']) expect(await decision(operation)).toEqual({ allowed: false, reason_code: reason })
  })
})

describe('NY.53, NY.58, NY.68: vilket meddelande får lämna bolaget', () => {
  it.each(RESPONSES.flatMap(kind => ['active', ...CLOSED_FOR_BUSINESS].map(status => [kind, status] as const)))('%s på ett inkommande original går ut när bolaget är %s', async (kind, status) => {
    await original(db, 100, originalFor(kind))
    const ack = await response(db, 101, kind, 100)
    await setStatus(db, CLIENT_A, status)
    expect(await open(ack)).toBe(true)
  })
  it.each(RESPONSES)('%s i testmiljön följer samma regel', async (kind) => {
    await original(db, 100, originalFor(kind), { environment: 'test' })
    const ack = await response(db, 101, kind, 100, { environment: 'test' })
    await setStatus(db, CLIENT_A, 'paused')
    expect(await open(ack, CLIENT_A, 'test')).toBe(true)
    expect(await open(ack)).toBe(false)
  })
  it('CONTRL på ett original som ännu inte har kopplats till bolaget går ut', async () => {
    await original(db, 100, 'Z04', { owner: null })
    await setStatus(db, CLIENT_A, 'closed')
    expect(await open(await response(db, 101, 'CONTRL', 100))).toBe(true)
  })

  it.each(['Z03', 'Z13'] as const)('%s stoppas, även när utkorgens egna fält säger kvittens', async (code) => {
    const source = await original(db, 100, 'Z04'), message = await business(db, 101, code, { related: source })
    await queue(db, 102, message, { family: 'APERAK', code: 'APERAK', outcome: 'positive', source })
    for (const status of ['active', ...CLOSED_FOR_BUSINESS]) { await setStatus(db, CLIENT_A, status); expect(await open(message)).toBe(false) }
  })
  it.each([['Z03', 'APERAK', 'APERAK'], ['Z13', 'APERAK', 'APERAK'], ['Z03', 'CONTRL', 'CONTRL'], ['Z13', 'UTILTS_ERR', 'ERR'], ['Z03', 'UTILTS', 'ERR']] as const)('en %s som är sparad som %s stoppas av filens innehåll', async (code, family, stored) => {
    const source = await original(db, 100, 'Z04')
    const message = await business(db, 101, code, { stored: [family, stored], related: source })
    await setStatus(db, CLIENT_A, 'paused')
    expect(await open(message)).toBe(false)
  })
  it('ett svar utan inkommande original stoppas', async () => {
    await setStatus(db, CLIENT_A, 'closed')
    await original(db, 100, 'Z04')
    expect(await open(await response(db, 101, 'APERAK', 100, { related: null }))).toBe(false)
    expect(await open(await response(db, 102, 'CONTRL', 555))).toBe(false)
    const own = await business(db, 103, 'Z03')
    expect(await open(await response(db, 104, 'APERAK', 103, { related: own }))).toBe(false)
    expect(await mayRespond(null)).toBe(false)
  })
  it('ett svar som inte stämmer med originalet stoppas', async () => {
    await original(db, 100, 'Z04'); await original(db, 105, 'Z04')
    await setStatus(db, CLIENT_A, 'paused')
    expect(await open(await response(db, 101, 'APERAK', 100, { related: uid(105) }))).toBe(false)
  })
  it('ett original med fel i huvudet kan inte jämföras: negativ APERAK med eget underlag går ut, men aldrig en affär', async () => {
    const source = await original(db, 100, 'Z04')
    const witness = (message: string, change = 'raw_payload') => seed(db, `update ediel_messages set execution_context_snapshot='{"prodatCommonHeaderNegativeWitnessId":"${uid(900)}"}',raw_payload=${change} where id='${message}'`)
    await seed(db, `update ediel_messages set raw_payload=replace(raw_payload,'UNT+','UNT+9') where id='${source}';
      update gridex_ediel_technical_ack.sources set payload_sha256=(select encode(sha256(convert_to(raw_payload,'UTF8')),'hex') from ediel_messages where id='${source}') where source_message_id='${source}'`)
    await setStatus(db, CLIENT_A, 'paused')
    const ack = await response(db, 101, 'APERAK', 100)
    expect(await open(ack)).toBe(false)
    await witness(ack)
    expect(await open(ack)).toBe(true)
    await witness(ack, "replace(raw_payload,'+91101:14+','+91102:14+')")
    expect(await open(ack)).toBe(false)
    for (const [id, code] of [[102, 'Z03'], [103, 'Z13']] as const) {
      await seed(db, `delete from ediel_messages where direction='outbound' and related_message_id='${source}'`)
      const message = await business(db, id, code, { stored: ['APERAK', 'APERAK'], related: source })
      await witness(message)
      expect(await open(message)).toBe(false)
    }
  })
  it.each([['utan skyddad rad', { custody: false }], ['med hållen rad', { status: 'held' }], ['med ändrat innehåll', { sha: 'a'.repeat(64) }], ['som togs emot för ett annat bolag', { custody: CLIENT_B }]] as const)('ett original %s ger inget undantag', async (_name, input) => {
    await original(db, 100, 'Z04', input)
    const ack = await response(db, 101, 'APERAK', 100)
    await setStatus(db, CLIENT_A, 'paused')
    expect(await open(ack)).toBe(false)
  })
  it('bolag A kan inte svara på bolag B:s original, och B påverkas inte', async () => {
    const source = await original(db, 100, 'Z04', { company: CLIENT_B })
    const foreign = await response(db, 101, 'APERAK', 100, { company: CLIENT_A }), own = await response(db, 102, 'APERAK', 100, { company: CLIENT_B })
    await setStatus(db, CLIENT_A, 'closed')
    expect(await mayRespond(source)).toBe(false)
    expect(await open(foreign)).toBe(false)
    expect(await open(own)).toBe(false)
    expect(await mayRespond(source, CLIENT_B)).toBe(true)
    expect(await open(own, CLIENT_B)).toBe(true)
  })
  it('ett raderat testbolag svarar inte', async () => {
    await original(db, 100, 'Z04')
    const ack = await response(db, 101, 'APERAK', 100)
    await setStatus(db, CLIENT_A, 'deleted_test_only')
    expect(await open(ack)).toBe(false)
  })
})

describe('NY.53, NY.58: personen prövas som förut', () => {
  const gates = [
    ['teknisk kvittens', 'gridex_ediel_technical_ack.require_response_actor_v1($1,\'production\',$2,\'prepare\',$3)', 'gridex_ediel_technical_ack.require_actor_v1($1,\'production\',$2,\'prepare\')', 'ediel_technical_ack_current_actor_required'],
    ['affärskvittens', 'gridex_ediel_ack_replay.require_response_service_actor_v1($1,$2,$3)', 'gridex_ediel_ack_replay.require_current_service_actor_v1($1,$2)', 'ediel_ack_service_actor_not_authorized'],
    ['svar på dubblett', 'gridex_ediel_duplicate_responses.require_response_actor_v1($1,$2,\'send\',$3)', 'gridex_ediel_duplicate_responses.require_actor_v1($1,$2,\'send\')', 'ediel_duplicate_current_actor_required'],
    ['mottagen UTILTS', 'gridex_utilts_binding.require_response_execution_actor_v1($1,$2,$3)', 'gridex_utilts_binding.require_execution_actor_v1($1,$2)', 'utilts_execution_actor_forbidden'],
    ['läsning före sändning', 'gridex_ediel_duplicate_responses.require_response_read_actor_v1($1,$2,\'send\',$3)', 'gridex_ediel_duplicate_responses.require_business_read_actor_v1($1,$2,\'send\')', 'ediel_business_ack_current_actor_required'],
  ] as const
  const run = (call: string, actor: string, source?: string | null) => refusal(db, () => db.query(`select ${call}`, source === undefined ? [CLIENT_A, actor] : [CLIENT_A, actor, source]))

  it.each(gates)('%s: pausat bolag släpps bara med ett eget original', async (_name, gate, old, message) => {
    const own = await original(db, 100, 'Z04'), foreign = await original(db, 200, 'Z04', { company: CLIENT_B })
    expect(await run(old, AUTOMATION)).toBeNull()
    expect(await run(gate, AUTOMATION, null)).toBeNull()
    for (const status of ['paused', 'closed']) {
      await setStatus(db, CLIENT_A, status)
      expect(await run(gate, AUTOMATION, own)).toBeNull()
      for (const other of [null, foreign, uid(999)]) expect(await run(gate, AUTOMATION, other)).toMatchObject({ code: '42501', message })
      // De gamla namnen används av affärsflöden och kräver fortfarande ett aktivt bolag.
      expect(await run(old, AUTOMATION)).toMatchObject({ code: '42501', message })
    }
  })
  it.each(gates)('%s: utan medlemskap, avstängd eller nekad behörighet stoppas', async (_name, gate, _old, message) => {
    const own = await original(db, 100, 'Z04')
    await setStatus(db, CLIENT_A, 'paused')
    expect(await run(gate, NO_MEMBERSHIP, own)).toMatchObject({ code: '42501', message })
    // En vanlig medlem har inga behörigheter i ett bolag som inte är aktivt. Den regeln är orörd.
    // Rätten till mätvärden läses utan bolagets status, så där stoppas medlemmen av kontrollerna före och efter.
    if (message === 'utilts_execution_actor_forbidden') expect(await run(gate, MEMBER, own)).toBeNull()
    else expect(await run(gate, MEMBER, own)).toMatchObject({ code: '42501', message })
    await seed(db, `delete from user_permissions where user_id='${AUTOMATION}'; insert into user_permissions(user_id,company_id,permission_key,effect,status,is_active) select '${AUTOMATION}','${CLIENT_A}',key,'deny','active',true from unnest(array['communication.read','communication.write','communication.send','ediel.send','metering.write']) key`)
    expect(await run(gate, AUTOMATION, own)).toMatchObject({ code: '42501', message })
    await seed(db, `delete from user_permissions where user_id='${AUTOMATION}'; update user_profiles set user_status='locked_security' where id='${AUTOMATION}'`)
    expect(await run(gate, AUTOMATION, own)).toMatchObject({ code: '42501', message })
  })
  it.each(gates)('%s: en vanlig medlem i ett aktivt bolag släpps som förut', async (_name, gate, old) => {
    expect(await run(gate, MEMBER, await original(db, 100, 'Z04'))).toBeNull()
    expect(await run(old, MEMBER)).toBeNull()
  })
  it('kön för mottagna E66 går bara vidare för bolaget och brevlådan som har en mottagen E66', async () => {
    const source = await original(db, 100, 'E66'), box = uid(950), other = uid(951)
    await seed(db, `insert into ediel_mailboxes(id,company_id,environment,mailbox_name,email_address,is_active,is_shared_platform_mailbox) values ('${box}',null,'production','Ett','ett@example.invalid',true,true),('${other}',null,'production','Två','tva@example.invalid',true,true);
      insert into gridex_e66_intake.work(source_id,reception_id,company_id,environment,mailbox_id,mail_id,payload_sha256) values ('${source}','${uid(952)}','${CLIENT_A}','production','${box}','${uid(953)}','prov');
      create function public.prov_scope(c uuid,b uuid,a uuid) returns void language sql security definer as $$select gridex_e66_intake.require_dispatch_scope(c,'production',b,a)$$`)
    const scope = (company: string, mailbox: string, actor = AUTOMATION) => refusal(db, async () => {
      await db.exec('set local role service_role')
      await db.query('select public.prov_scope($1,$2,$3)', [company, mailbox, actor])
      await db.exec('reset role')
    })
    expect(await scope(CLIENT_A, box)).toBeNull()
    expect(await scope(CLIENT_A, other)).toBeNull()
    for (const company of [CLIENT_A, CLIENT_B]) await setStatus(db, company, 'paused')
    expect(await scope(CLIENT_A, box)).toBeNull()
    for (const [company, mailbox, actor] of [[CLIENT_A, other, AUTOMATION], [CLIENT_B, box, AUTOMATION], [CLIENT_A, box, NO_MEMBERSHIP], [CLIENT_A, box, MEMBER]] as const)
      expect(await scope(company, mailbox, actor)).toMatchObject({ code: '42501' })
  })
  it('ärenden om affärssvar och kontrollerad sändning kräver fortfarande ett aktivt bolag', async () => {
    const allowed = async () => [await value<boolean>(`select gridex_ediel_business_incidents.actor_v2($1,$2,'read') as value`, [CLIENT_A, AUTOMATION]), await value<boolean>(`select gridex_ediel_ops04.authorized_v1($1,$2,'send') as value`, [CLIENT_A, AUTOMATION])]
    expect(await allowed()).toEqual([true, true])
    await setStatus(db, CLIENT_A, 'paused')
    expect(await allowed()).toEqual([false, false])
  })
})

describe('NY.53, NY.68: sändningens sista prövning i databasen', () => {
  const prepare = (message: string, actor = AUTOMATION) => refusal(db, () => db.query('select gridex_ediel_transport.mutate_before_service_origin_v1($1)', [JSON.stringify({ companyId: CLIENT_A, environment: 'production', messageId: message, actorUserId: actor, attemptId: uid(700), action: 'prepare', owner: {}, binding: {} })]))
  // Utan komplett underlag stannar sändningen i nästa kontroll. Här prövas att statusen släpper fram den dit.
  it.each(['APERAK', 'UTILTS_ERR', 'UTILTS/ERR'] as const)('%s kommer förbi statusprövningen i ett pausat bolag, en Z03 gör det inte', async (kind) => {
    await original(db, 100, originalFor(kind))
    const ack = await response(db, 101, kind, 100), z03 = await business(db, 102, 'Z03', { related: uid(100) })
    await setStatus(db, CLIENT_A, 'paused')
    const answer = await prepare(ack)
    expect(answer?.message).not.toBe('ediel_transport_actor_not_authorized')
    expect(answer?.code).not.toBe('42501')
    expect(await prepare(z03)).toMatchObject({ code: '42501', message: 'ediel_transport_actor_not_authorized' })
    expect(await prepare(ack, NO_MEMBERSHIP)).toMatchObject({ code: '42501', message: 'ediel_transport_actor_not_authorized' })
    expect(await prepare(ack, MEMBER)).toMatchObject({ code: '42501', message: 'ediel_transport_actor_not_authorized' })
  })
})

describe('NY.53, NY.68: återtag av en avbruten sändning prövas per meddelande', () => {
  const RUN = uid(600), PRIOR = uid(601)
  async function stale(outbox: number, message: string, dispatched: boolean) {
    await queue(db, outbox, message)
    await seed(db, `update ediel_outbox set status='sending',locked_by='arbetare',locked_at=now()-interval '20 minutes' where id='${uid(outbox)}';
      insert into gridex_ediel_outbox_batches.items(run_id,outbox_id,attempt_id,worker_id,company_id,environment,started_at,dispatch_started_at)
        select '${PRIOR}',id,current_send_attempt_id,'arbetare',company_id,environment,locked_at,${dispatched ? 'locked_at' : 'null'} from ediel_outbox where id='${uid(outbox)}'`)
  }
  beforeEach(async () => {
    await seed(db, `insert into gridex_ediel_outbox_batches.runs(id,actor_user_id,company_id,environment,dispatch_fence_version) values ('${RUN}','${AUTOMATION}','${CLIENT_A}','production',1),('${PRIOR}','${AUTOMATION}','${CLIENT_A}','production',1)`)
    await original(db, 100, 'Z04')
    await setStatus(db, CLIENT_A, 'paused')
  })
  it('en påbörjad rad: svaret läggs i kö igen, affärerna ligger kvar och skymmer inte svaret', async () => {
    for (let n = 0; n < 26; n += 1) await stale(300 + n, await business(db, 200 + n, n % 2 ? 'Z03' : 'Z13'), false)
    await stale(400, await response(db, 101, 'APERAK', 100), false)
    await seed(db, `update ediel_messages set rule_profile_version_id='${uid(77)}',rule_pack_checksum='prov' where direction='outbound'`)
    expect(Number(await value('select gridex_ediel_outbox_batches.recover_unstarted_v1($1) as value', [RUN]))).toBe(1)
    expect(await value(`select status as value from ediel_outbox where id='${uid(400)}'`)).toBe('queued')
    expect(Number(await value(`select count(*) as value from ediel_outbox where status='sending' and id<>'${uid(400)}'`))).toBe(26)
  })
  it('en förberedd rad: bara svaret kan återtas', async () => {
    const ack = await response(db, 101, 'APERAK', 100), z03 = await business(db, 102, 'Z03')
    for (const [outbox, message] of [[401, ack], [402, z03]] as const) {
      await stale(outbox, message, true)
      await seed(db, `insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding)
          select '${uid(outbox + 100)}',ediel_message_id,company_id,environment,'${AUTOMATION}',jsonb_build_object('kind','worker','outboxId',id,'workerId','arbetare','sendAttemptId',current_send_attempt_id),jsonb_build_object('originalHash',immutable_payload_hash) from ediel_outbox where id='${uid(outbox)}';
        insert into gridex_ediel_transport.reservations(message_id,attempt_id,state) values ('${message}','${uid(outbox + 100)}','prepared')`)
    }
    const eligible = async () => (await db.query<{ message_id: string }>(`select message_id from gridex_ediel_outbox_batches.eligible_prepared_v1($1,'production',$2)`, [CLIENT_A, AUTOMATION])).rows.map(row => row.message_id)
    expect(await eligible()).toEqual([ack])
  })
})

describe('NY.53, NY.68: svar som redan hade stoppats', () => {
  it('blir ett ärende var och sänds inte i efterhand', async () => {
    const { rows } = await db.query<{ ediel_message_id: string; company_id: string; status: string; payload: Record<string, unknown> }>(`select ediel_message_id,company_id,status,payload from ediel_manual_review_items where issue_type='response_stopped_by_company_status' order by ediel_message_id`)
    expect(rows.map(row => [row.ediel_message_id, row.company_id, row.status, row.payload.blockedReason, row.payload.outboxId])).toEqual([
      [STOPPED.response, CLIENT_A, 'open', 'tenant_paused', uid(851)], [STOPPED.err, CLIENT_A, 'open', 'ediel_production_not_live', uid(853)]])
    expect(Number(await value(`select count(*) as value from ediel_outbox where status='blocked_tenant_state'`))).toBe(4)
  })
})

describe('NY.58: funktionerna är stängda utifrån', () => {
  it('ingen inloggad eller okänd roll kan anropa dem, och serverrollen bara den tekniska personkontrollen', async () => {
    const { rows } = await db.query<{ name: string; role: string }>(`select p.proname as name,r as role from pg_proc p join pg_namespace n on n.oid=p.pronamespace, unnest(array['public','anon','authenticated','service_role']) r
      where (n.nspname='gridex_ediel_responses' or p.proname like 'require\\_response\\_%') and has_function_privilege(r,p.oid,'execute') order by 1,2`)
    expect(rows).toEqual([{ name: 'require_response_actor_v1', role: 'service_role' }])
    expect(await value(`select has_schema_privilege('service_role','gridex_ediel_responses','usage') as value`)).toBe(false)
  })
})

describe('NY.53, NY.58: ombudsrelationen har avslutats efter mottagningen', () => {
  const RELATION = uid(61), SHARED = '54321'
  const sender = (message: string) => refusal(db, () => db.query('select public.ediel_require_scoped_capability_for_message_v1($1,$2)', [CLIENT_A, message]))
  const evidence = (source: string) => value<Record<string, unknown>>('select evidence as value from gridex_ediel_technical_ack.sources where source_message_id=$1', [source])
  const endpoint = async (source: string) => refusal(db, async () => db.query('select gridex_ediel_technical_ack.require_current_endpoint_v1($1)', [JSON.stringify(await evidence(source))]))
  /** Den riktiga mottagningen skapar den skyddade raden, medan relationen gäller. Bara bolag A har ombudet i provet. */
  async function received(id: number, kind: 'Z04' | 'E66') {
    await original(db, id, kind, { custody: false })
    const raw = (await value<string>('select raw_payload as value from ediel_messages where id=$1', [uid(id)]))!.replaceAll('+11001:14+', `+${SHARED}:14+`)
    await seed(db, `delete from ediel_messages where id='${uid(id)}'`)
    await db.exec(`alter table ediel_messages disable trigger all; alter table ediel_messages enable trigger ediel_capture_technical_source`)
    await db.query(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,application_reference,raw_payload,status,immutable_payload_hash)
      values ($1,$2,'production','inbound','edifact',$3,$4,$5,$6,'received',encode(sha256(convert_to($6::text,'UTF8')),'hex'))`, [uid(id), CLIENT_A, kind === 'Z04' ? 'PRODAT' : 'UTILTS', kind, kind === 'Z04' ? '23-DDQ-PRODAT' : '23-DDQ-UTILTS', raw])
    await db.exec('alter table ediel_messages enable trigger all')
    await seed(db, `insert into gridex_ediel_technical_ack.replies(source_message_id,company_id,environment,payload_sha256,canonical_assessment_id,evidence)
      select source_message_id,company_id,environment,payload_sha256,'${uid(9000 + id)}',evidence||'{"syntaxDecision":"accepted"}' from gridex_ediel_technical_ack.sources where source_message_id='${uid(id)}' and status='ready'`)
    return uid(id)
  }
  /** Svaret bär ombudets id, som originalet gjorde. */
  async function fromAgent(id: number, kind: (typeof RESPONSES)[number], source: number) {
    const message = await response(db, id, kind, source)
    await seed(db, `update ediel_messages set raw_payload=replace(replace(raw_payload,'UNB+UNOC:3+11001:14','UNB+UNOC:3+${SHARED}:14'),'+11001:14+1''','+${SHARED}:14+1''') where id='${message}';
      update ediel_messages set immutable_payload_hash=encode(sha256(convert_to(raw_payload,'UTF8')),'hex') where id='${message}';
      update gridex_ediel_wire_namespace.coverage set payload_sha256=(select immutable_payload_hash from ediel_messages where id='${message}') where source_message_id='${message}'`)
    return message
  }
  const END = [['har fått ett slut', `update tenant_counterparty_relations set valid_to=now()-interval '1 minute' where id='${RELATION}'`], ['har stängts av', `update tenant_counterparty_relations set is_enabled=false where id='${RELATION}'`]] as const
  beforeEach(() => seed(db, `delete from tenant_counterparty_relations where id='${uid(62)}'; update tenant_actor_identifiers set valid_to='2026-02-01' where company_id<>'${CLIENT_A}'`))

  it.each(END.flatMap(([name, sql]) => RESPONSES.map(kind => [kind, name, sql] as const)))('%s går ut från ombudet när relationen %s', async (kind, _name, sql) => {
    const source = await received(100, originalFor(kind)), ack = await fromAgent(101, kind, 100)
    expect(await sender(ack)).toBeNull()
    await seed(db, sql); await setStatus(db, CLIENT_A, 'closed')
    expect(await open(ack)).toBe(true)
    expect(await sender(ack)).toBeNull()
    expect(await endpoint(source)).toBeNull()
  })
  it.each(END)('ett original från tiden efter att relationen %s ger inget undantag', async (_name, sql) => {
    await seed(db, sql)
    const source = await received(100, 'Z04'), ack = await fromAgent(101, 'APERAK', 100)
    expect(await value(`select status as value from gridex_ediel_technical_ack.sources where source_message_id=$1`, [source])).toBe('held')
    expect(await sender(ack)).toMatchObject({ message: 'ediel_transport_agent_not_current' })
  })
  it.each(END)('en affär stoppas när relationen %s, även med ett eget original', async (_name, sql) => {
    const source = await received(100, 'Z04')
    await seed(db, sql); await setStatus(db, CLIENT_A, 'closed')
    for (const [id, stored] of [[101, undefined], [102, ['APERAK', 'APERAK']]] as const) {
      const message = await business(db, id, 'Z03', { related: source, stored: stored as [string, string] | undefined })
      await seed(db, `update ediel_messages set raw_payload=replace(raw_payload,'UNB+UNOC:3+11001:14','UNB+UNOC:3+${SHARED}:14') where id='${message}'`)
      expect(await open(message)).toBe(false)
      expect(await sender(message)).toMatchObject({ message: stored ? 'ediel_transport_agent_not_current' : 'ediel_scoped_capability_evidence_required' })
      await seed(db, `delete from ediel_messages where id='${message}'`)
    }
  })
  it('ett svar utan eget original stoppas, och ombudet måste fortfarande ha samma id', async () => {
    const source = await received(100, 'Z04'), ack = await fromAgent(101, 'APERAK', 100)
    await seed(db, END[0][1])
    expect(await sender(ack)).toBeNull()
    await seed(db, `update ediel_messages set related_message_id=null where id='${ack}'`)
    expect(await sender(ack)).toMatchObject({ message: 'ediel_transport_agent_not_current' })
    await seed(db, `update ediel_messages set related_message_id='${source}' where id='${ack}'; update platform_actor_identifiers set valid_to='2026-02-01' where identifier_value='${SHARED}'`)
    expect(await sender(ack)).toMatchObject({ message: 'ediel_transport_agent_not_current' })
    expect(await endpoint(source)).toMatchObject({ message: 'ediel_technical_endpoint_unqualified' })
  })
})
