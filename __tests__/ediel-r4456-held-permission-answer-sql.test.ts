// r4456: KQ7, NY.44, R5.15, T.05
// Ett besked om tillstånd (Z14, Z15) som hålls för en handläggare ska ändå kunna besvaras i tid, men
// bara när uppgifterna är kända och rätt. Hela kedjan körs mot databasens egna funktioner i PGlite med
// hela exportschemat. Portarna mot andra ägare är fixturer: transportjournalens kvitto, godkännandet av
// ansökan och mottagarens juridiska sammanhang. Påhittade parter, inget sänds.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { heldReplyFacts, RULE_REVIEW_LABELS, RULE_REVIEW_RESULTS, RULE_REVIEW_SUBJECT_LABELS } from '@/lib/ediel/reviews/ruleReviewText'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATIONS = ['20261226200000_ediel_z15c_keep_closed_permission', '20261227900000_ediel_z15_ending_review', '20261230800000_ediel_held_permission_answer']
const id = (n: number) => `d2330000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), ACTOR_A = id(3), ACTOR_B = id(4), CUSTOMER_A = id(5), CUSTOMER_B = id(6)
const ESCO: Record<string, string> = { [A]: '12345', [B]: '67890' }
const ACTOR: Record<string, string> = { [A]: ACTOR_A, [B]: ACTOR_B }
const CUSTOMER: Record<string, string> = { [A]: CUSTOMER_A, [B]: CUSTOMER_B }
const DSO = '54321', PRODUCT = '8716867000030', ENDING = '202701200000'
const WRONG_CUSTOMER = 'permission_original_customer_scope_unavailable'
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

type Own = { point: string, li?: string, start?: string, end?: string, status?: string, reason?: string, permissionEnd?: string, endReason?: string, permissionId?: string, customer?: string, denial?: boolean }
type Permission = { id: string, li: string, company: string, points: string[] }
type Result = { applied: boolean, idempotent?: boolean, manifest?: { object: { registers: { segmentIndex: number }[] }, status: string, reason?: string | null }[] }
type Answer = { receiptId: string, effectKind: string, effectFactsHash: string, objectScope: { objectId: string, registers: { segmentIndex: number }[] } }

vi.setConfig({ testTimeout: 120_000 })

let db: PGlite, serial = 0
const query = async <T>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows
/** Bara fixturrader: utan främmande nycklar och triggrar. Koden som prövas körs alltid med dem på. */
async function seed(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role = replica')
  try { return await db.query(sql, args) } finally { await db.exec('set session_replication_role = origin') }
}
async function asService<T>(sql: string, args: unknown[]) {
  await db.exec('set role service_role')
  try { return (await db.query<T>(sql, args)).rows } finally { await db.exec('reset role') }
}
function wire(code: string, li: string, company: string, objects: Own[]) {
  const outbound = code === 'Z13' || code === 'Z18', sender = outbound ? ESCO[company] : DSO, receiver = outbound ? DSO : ESCO[company]
  const segments = [`UNB+UNOC:3+${sender}:14+${receiver}:14+270110:1200+I++23-DGI-PRODAT`, 'UNH+M+PRODAT:D:97A:UN:E2SE6A', `BGM+${code}+DOC${++serial}+9`,
    `NAD+FR+${sender}:160:SVK`, `NAD+DO+${receiver}:160:SVK`, ...objects.flatMap((own, i) => own.denial ? [`LIN+${i + 1}`, `RFF+LI:${own.li ?? li}`, 'CCI++Z13', 'CAV+Z96', 'CCI++Z23', `CAV+${own.status}`, ...(own.customer ? [`NAD+UD+${own.customer}:SE1:260`] : [])] : [
      own.point ? `LIN+${i + 1}++${own.point}:::9` : `LIN+${i + 1}`, `RFF+LI:${own.li ?? li}`, 'RFF+Z05:TES', `RFF+Z09:${own.permissionId ?? `PERM-${own.point.slice(-5)}`}`, `NAD+UD+${own.customer ?? 'PERSON-A'}:SE1:260`, 'CCI++Z13', `CAV+${own.reason ?? 'S17'}`,
      ...(own.status ? ['CCI++Z23', `CAV+${own.status}`] : []), `DTM+90:${own.start ?? '202601010000'}:203`, ...(own.end === '' ? [] : [`DTM+91:${own.end ?? '202801010000'}:203`]),
      ...(own.permissionEnd ? [`DTM+164:${own.permissionEnd}:203`] : []), ...(own.endReason ? ['CCI++Z25', `CAV+${own.endReason}`] : []), 'CCI++Z14', `CAV+::::${PRODUCT}`]), 'UNT', 'UNZ+1+I']
  segments[segments.length - 2] = `UNT+${segments.length - 2}+M`
  return `${segments.join("'")}'`
}

/** Kör migreringarna, om inte schemaexporten redan har dem. */
async function migrate() {
  const [{ done }] = await query<{ done: boolean }>(`select to_regclass('gridex_received_sources.permission_held_answer_receipts') is not null done`)
  if (!done) for (const name of MIGRATIONS) await db.exec(readFileSync(`supabase/migrations/${name}.sql`, 'utf8'))
  await db.exec(readFileSync('supabase/migrations/20261231600000_ediel_z15_same_customer.sql', 'utf8'))
}
async function sentZ13(li: string, company: string, objects: Own[], environment: string) {
  const message = randomUUID(), raw = wire('Z13', li, company, objects)
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,message_sent_at,immutable_rendered_at,immutable_payload_hash,customer_id)
    values($1,$2,$3,'outbound','PRODAT','Z13',$4,'sent',now(),now(),$5,$6)`, [message, company, environment, raw, hash(raw), CUSTOMER[company]])
  return message
}
async function inbound(code: string, permission: Pick<Permission, 'li' | 'company'>, objects: Own[], environment = 'test', rejected: number[] = []) {
  const message = randomUUID(), assessment = randomUUID(), raw = wire(code, permission.li, permission.company, objects), company = permission.company
  const [{ w }] = await query<{ w: { objects: { firstLineIndex: number, point: string, identityAgency: string }[] } }>('select gridex_received_sources.permission_partition_wire_v1($1) w', [raw])
  const scopes = w.objects.map((o, i) => ({ messageIndex: 0, messageReference: 'M', objectId: o.point, identityAgency: o.identityAgency,
    registers: [{ lineIndex: i, lineNumber: String(i + 1), registerIndex: null, registerPosition: 0, segmentIndex: o.firstLineIndex }] }))
  const facts = JSON.stringify({ syntaxDecision: 'accepted', functionalDecision: 'accepted', applicationDecision: 'accepted', rulePackEvidence: { declared: 'fixture' },
    registerValidation: { owner: 'validateProdatRegisterPolicy', coverage: 'canonical_register_only', objects: scopes.map(scope => ({ ...scope, disposition: 'accepted', reasons: [] })) } })
  const application = JSON.stringify({ version: 1, owner: 'canonical-prodat-application-all-v1', coverage: 'canonical_own_application_only', sourcePayloadHash: hash(raw), headerDecision: 'accepted',
    objects: scopes.map((scope, i) => ({ ...scope, applicationDecision: rejected.includes(i) ? 'rejected' : 'accepted', reasonCodes: rejected.includes(i) ? ['OWN'] : [] })) })
  const responses = JSON.stringify({ responses: scopes.map(scope => ({ scope: 'object', lineIndex: scope.registers[0].segmentIndex, ercCode: '100' })) })
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,customer_id,message_received_at) values($1,$2,$6,'inbound','PRODAT',$3,$4,'received',$5,now())`,
    [message, company, code, raw, CUSTOMER[company], environment])
  await seed(`insert into gridex_received_sources.validation_assessments(id,source_message_id,company_id,environment,source_payload_hash,facts_text,facts_hash) values($1,$2,$3,$7,$4,$5,$6)`,
    [assessment, message, company, hash(raw), facts, hash(facts), environment])
  await seed(`insert into gridex_received_sources.prodat_application_facets(assessment_id,source_message_id,company_id,environment,source_payload_hash,application_facts_text,application_facts_hash)
    values($1,$2,$3,$7,$4,$5,$6)`, [assessment, message, company, hash(raw), application, hash(application), environment])
  await seed(`insert into gridex_received_sources.prodat_response_facets(assessment_id,source_message_id,company_id,environment,source_payload_hash,response_facts_text,response_facts_hash)
    values($1,$2,$3,$7,$4,$5,$6)`, [assessment, message, company, hash(raw), responses, hash(responses), environment])
  return message
}/** Den verkliga inkommande vägen: samma funktion som permissionMarketTransition.ts anropar. */
const apply = async (message: string, company = A) => (await asService<{ r: Result }>('select public.ediel_apply_permission_source_v1($1,$2,$3) r', [company, message, ACTOR[company]]))[0].r
async function receive(code: string, permission: Pick<Permission, 'li' | 'company'>, objects: Own[], environment = 'test', rejected: number[] = []) {
  const message = await inbound(code, permission, objects, environment, rejected)
  return { message, result: await apply(message, permission.company) }
}
/** Z13 som vi sände. */
async function requested(points = 1, company = A, own: Partial<Own> = {}): Promise<Permission> {
  const permission: Permission = { id: randomUUID(), li: `LI-${++serial}`, company, points: Array.from({ length: points }, () => `7359990000${String(++serial).padStart(8, '0')}`) }
  const z13 = await sentZ13(permission.li, company, permission.points.map(point => ({ point, ...own })), 'test')
  await seed(`insert into metering_permissions(id,company_id,customer_id,status,source_z13_message_id,outbound_z13_message_id,rff_li_reference,grid_owner_ediel_id) values($1,$2,$3,'z13_sent',$4,$4,$5,$6)`,
    [permission.id, company, CUSTOMER[company], z13, permission.li, DSO])
  return permission
}
/** Nätföretagets Z14 som öppnade tillståndet. */
async function openPermission(points = 1, company = A, own: Partial<Own> = {}) {
  const permission = await requested(points, company, own)
  expect((await receive('Z14', permission, permission.points.map(point => ({ point, ...own, status: 'A74' })))).result).toMatchObject({ applied: true })
  return permission
}
const ending = (point: string, own: Partial<Own> = {}): Own => ({ point, status: 'A75', permissionEnd: ENDING, endReason: 'B78', ...own })
const withdrawal = (point: string, own: Partial<Own> = {}): Own => ending(point, { reason: 'Z24', status: 'A74', ...own })

const answers = async (message: string, company = A) => (await query<{ r: Answer[] }>('select gridex_received_sources.committed_permission_effects_v1($1,$2,null) r', [company, message]))[0].r
const alarms = async (message: string) => (await query<{ result: string }>(`select outcome->>'result' result from ediel_rule_reviews where rule_id='NY.44' and input_refs->>'edielMessageId'=$1 order by (input_refs->>'segmentIndex')::int`, [message])).map(row => row.result)
/** Larmen om att ett svar saknas: vad som inte stämmer och minuter från mottagningen till sista svarstid. */
const waiting = async (message: string) => await query<{ deviations: string[], minutes: number, rejectionWaits: boolean }>(`select r.input_refs->'deviations' deviations, (extract(epoch from r.due_at-m.message_received_at)/60)::int minutes,
  (r.input_refs->>'rejectionWaits')::boolean "rejectionWaits" from ediel_rule_reviews r join ediel_messages m on m.id::text=r.input_refs->>'edielMessageId' and m.company_id=r.company_id and m.environment=r.environment
  where r.rule_id='KQ7' and r.subject_type='held_reply' and r.status='action_required' and m.id=$1 order by (r.input_refs->>'segmentIndex')::int`, [message])
const late = (...deviations: string[]) => ({ deviations, minutes: 30, rejectionWaits: false })
/** Fel som syns i driften: händelser på meddelandet, som kontrolltornet visar. */
const failures = async (message: string, company = A) => (await query<{ part: string }>(`select payload->>'part' part from ediel_message_events where ediel_message_id=$1 and company_id=$2 and event_type='manual_note' and event_status='error' order by created_at, part`, [message, company])).map(row => row.part)
/** Kör mottagningen när larmen för en regel inte kan sparas. */
async function withBrokenAlarm<T>(rule: string, run: () => Promise<T>): Promise<T> {
  await db.exec(`create function public.fixture_stop_alarm() returns trigger language plpgsql as $$ begin if new.rule_id = '${rule}' then raise exception 'fixture stop'; end if; return new; end $$;
    create trigger fixture_stop_alarm before insert on public.ediel_rule_reviews for each row execute function public.fixture_stop_alarm()`)
  try { return await run() } finally { await db.exec('drop trigger fixture_stop_alarm on public.ediel_rule_reviews; drop function public.fixture_stop_alarm()') }
}
/** Allt som ett svar aldrig får röra: tillståndet, anläggningarna, åtkomsten, leveransen och skiftena. */
const untouched = async () => (await query<{ s: string }>(`select jsonb_build_array((select jsonb_agg(to_jsonb(x) order by x.id) from metering_permissions x),(select jsonb_agg(to_jsonb(x) order by x.id) from metering_permission_sites x),
  (select count(*) from ediel_data_access_grants),(select count(*) from customer_supply_periods),(select count(*) from gridex_received_sources.permission_effect_receipts))::text s`))[0].s
/** Hålls utan att något ändras. Svaret är vilka anläggningar som ska besvaras. */
async function held(code: string, permission: Pick<Permission, 'li' | 'company'>, objects: Own[], environment = 'test') {
  const before = await untouched(), { message, result } = await receive(code, permission, objects, environment)
  expect(result).toMatchObject({ applied: false, manifest: objects.map(() => ({ status: 'held' })) })
  expect(await untouched()).toBe(before)
  return { message, reasons: result.manifest!.map(entry => entry.reason), answered: (await answers(message, permission.company)).map(answer => answer.objectScope.objectId), alarms: await alarms(message), waiting: await waiting(message) }
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  // Seedrader som inte ingår i schemaexporten: revisionsjournalen för tillståndstabellerna.
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid
      join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_correction_process' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing`)
  await db.exec(`alter role service_role with bypassrls;
    create or replace function gridex_ediel_transport.accepted_source_basis_v1(p_message public.ediel_messages) returns jsonb language sql as $$ select '{"fixture":"provider journal"}'::jsonb $$;
    create or replace function gridex_received_sources.require_prodat_application_objects_v1(c uuid, source_id uuid) returns jsonb language sql as
      $$ select f.application_facts_text::jsonb||jsonb_build_object('assessmentId',f.assessment_id) from gridex_received_sources.prodat_application_facets f where f.company_id=c and f.source_message_id=source_id $$;
    create or replace function gridex_ediel_inbound_context.require_v1(p_company_id uuid, p_message_id uuid) returns jsonb language sql as
      $$ select jsonb_build_object('actorRole','energy_service_company','legalEdielId',case p_company_id when '${A}' then '${ESCO[A]}' else '${ESCO[B]}' end,'environment',m.environment,'family',m.message_family,'code',m.message_code)
         from public.ediel_messages m where m.id=p_message_id and m.company_id=p_company_id $$`)
  await seed(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [[ACTOR_A, ACTOR_B]])
  await seed(`insert into user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [[ACTOR_A, ACTOR_B]])
  await seed(`insert into companies(id,name,status) values($1,'ALFA','active'),($2,'BETA','active')`, [A, B])
  await seed(`insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values($1,$2,'member','active',true,now()),($3,$4,'member','active',true,now())`, [A, ACTOR_A, B, ACTOR_B])
  await seed(`insert into permissions(key,name,is_active) values('metering.write','metering.write',true) on conflict do nothing`)
  await seed(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select m.u,m.c,p.id,p.key,'allow','active',true
    from (values($1::uuid,$2::uuid),($3,$4)) m(u,c) join permissions p on p.key='metering.write'`, [ACTOR_A, A, ACTOR_B, B])
  await seed(`insert into customers(id,company_id,customer_type,status,customer_number,full_name) values($1,$2,'private','active','K-1','Testkund A'),($3,$4,'private','active','K-2','Testkund B')`, [CUSTOMER_A, A, CUSTOMER_B, B])
  // Svarstiden läses ur den gällande regelutgåvan.
  await db.exec(readFileSync('supabase/migrations/20261223700300_ediel_rule_edition_z13s_repeat.sql', 'utf8'))
  await migrate()
  await applyForwardMigration(db, '20270120541700_ediel_held_ending_review')
}, 120_000)
afterAll(async () => { await db?.close() })
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-21T09:00:00Z') }) })
afterEach(() => { vi.useRealTimers() })

describe('återtagande (Z15C) som hålls', () => {
  it.each<[string, Partial<Own>, string]>([
    ['status A75', { status: 'A75' }, 'z15c_status_differs'],
    ['ett annat datum än avslutet', { permissionEnd: '202701210000' }, 'z15c_end_date_differs'],
  ])('%s: besvaras, larmar och öppnar inget', async (_name, own, alarm) => {
    const permission = await openPermission(), [point] = permission.points
    expect((await receive('Z15', permission, [ending(point)])).result.applied).toBe(true)
    expect(await held('Z15', permission, [withdrawal(point, own)])).toMatchObject({ answered: [point], alarms: [alarm], waiting: [] })
  })
  it('utan något tidigare avslut: besvaras och larmar', async () => {
    const permission = await openPermission(), [point] = permission.points
    expect(await held('Z15', permission, [withdrawal(point)])).toMatchObject({ reasons: ['z15c_original_ending_not_bound'], answered: [point], alarms: ['z15c_ending_not_matched'] })
  })
  it('helt okänt: inget svar, och handläggaren får veta vad som är okänt och när svaret ska vara skickat', async () => {
    const point = '735999999900000001'
    expect(await held('Z15', { li: 'LI-UNKNOWN', company: A }, [withdrawal(point)])).toMatchObject({ reasons: ['permission_independent_source_unavailable'], answered: [],
      alarms: ['z15c_ending_not_matched'], waiting: [late('caseReference', 'permissionId', 'meteringPoint')] })
  })
  it.each<[string, string[]]>([['ärendereferensen', ['permissionId', 'meteringPoint']], ['tillståndet', ['caseReference', 'meteringPoint']], ['anläggningen', ['caseReference', 'permissionId']]])('bara %s är känd: inget svar, larmet säger vad som är okänt', async (known, unknown) => {
    const permission = await openPermission(), [point] = permission.points
    const own = { point: known === 'anläggningen' ? point : '735999999900000002', permissionId: known === 'tillståndet' ? `PERM-${point.slice(-5)}` : 'PERM-OTHER' }
    expect(await held('Z15', { li: known === 'ärendereferensen' ? permission.li : 'LI-UNKNOWN', company: A }, [withdrawal(own.point, own)])).toMatchObject({ answered: [],
      alarms: [known === 'ärendereferensen' ? 'z15c_not_applied' : 'z15c_ending_not_matched'], waiting: [late(...unknown)] })
  })
  it.each<[string, Partial<Own>]>([['utan något tidigare avslut', {}], ['ett annat datum än avslutet', { permissionEnd: '202701210000' }]])('fel kund, %s: inget svar, och larmet säger att kunden inte stämmer', async (name, own) => {
    const permission = await openPermission(), [point] = permission.points
    if (own.permissionEnd) expect((await receive('Z15', permission, [ending(point)])).result.applied).toBe(true)
    expect(await held('Z15', permission, [withdrawal(point, { ...own, customer: 'PERSON-B' })]), name).toMatchObject({ reasons: [WRONG_CUSTOMER], answered: [], waiting: [late('customer')] })
  })
  it('utan kund-id: inget svar, men larm', async () => {
    const permission = await openPermission()
    expect(await held('Z15', permission, [withdrawal(permission.points[0], { customer: '' })])).toMatchObject({ answered: [], waiting: [late('customer')] })
  })
  it('en okänd orsak: inget svar, men larm', async () => {
    const permission = await openPermission()
    expect(await held('Z15', permission, [withdrawal(permission.points[0], { endReason: 'B99' })])).toMatchObject({ answered: [], waiting: [late('endReason')] })
  })
  it('uppgifter från två olika tillstånd: inget svar, larmet säger att de inte hör ihop', async () => {
    const one = await openPermission(), other = await openPermission(), [point] = other.points
    expect(await held('Z15', one, [withdrawal(point)])).toMatchObject({ answered: [], waiting: [late('combination')] })
  })
})

describe('avslut (Z15V, Z15VH) som hålls', () => {
  it.each(['A74', 'A75'])('annan undertyp än tillståndet, status %s: inget svar, men larm', async status => {
    const permission = await openPermission(), [point] = permission.points
    expect(await held('Z15', permission, [ending(point, { reason: 'S18', endReason: 'B77', status })])).toMatchObject({ reasons: ['z15_mode_or_reason_unqualified'], answered: [], alarms: [], waiting: [late('permissionType')] })
  })
  it.each<[string, Partial<Own>, string]>([['status', { status: 'A13' }, 'status'], ['orsak', { endReason: 'B99' }, 'endReason'], ['undertyp', { reason: 'Z99' }, 'permissionType']])('en okänd kod för %s: inget svar, men larm', async (_name, own, wrong) => {
    const permission = await openPermission(), [point] = permission.points
    expect(await held('Z15', permission, [ending(point, own)])).toMatchObject({ answered: [], alarms: [], waiting: [late(wrong)] })
  })
  it('fel tillstånds-id eller okänd ärendereferens: inget svar, men larm', async () => {
    const permission = await openPermission(), [point] = permission.points
    expect(await held('Z15', permission, [ending(point, { permissionId: 'PERM-OTHER' })])).toMatchObject({ reasons: ['z15_permission_object_mismatch'], answered: [], alarms: [], waiting: [late('permissionId')] })
    expect(await held('Z15', { li: 'LI-UNKNOWN', company: A }, [ending('735999999900000003')])).toMatchObject({ answered: [], alarms: [], waiting: [late('caseReference', 'permissionId', 'meteringPoint')] })
  })
  it('ett tillstånd som inte längre gäller hos oss: besvaras och larmar', async () => {
    const permission = await openPermission(), [point] = permission.points
    await seed(`update metering_permissions set status='cancelled' where id=$1`, [permission.id])
    expect(await held('Z15', permission, [ending(point)])).toMatchObject({ reasons: ['permission_current_approved_source_required'], answered: [point], alarms: ['held_z15_answered'] })
    // Där hinner databasen inte jämföra uppgifterna själv, så fel tillstånds-id eller anläggning får inget svar.
    for (const [own, wrong] of [[ending(point, { permissionId: 'PERM-OTHER' }), 'permissionId'], [ending(point, { reason: 'S18', endReason: 'B77' }), 'permissionType'], [ending(point, { customer: 'PERSON-B' }), 'customer'], [ending('735999999900000006', { permissionId: `PERM-${point.slice(-5)}` }), 'meteringPoint']] as const) {
      expect(await held('Z15', permission, [own])).toMatchObject({ reasons: ['permission_current_approved_source_required'], answered: [], alarms: [], waiting: [late(wrong)] })
    }
  })
})

describe('ett besked för en annan kund ändrar inget', () => {
  const VH: Partial<Own> = { reason: 'S18', start: '202501010000', end: '202612010000' }
  const stopped = (...points: string[]) => ({ reasons: points.map(() => WRONG_CUSTOMER), answered: [], waiting: points.map(() => late('customer')) })
  it.each<[string, Partial<Own>, string]>([['Z15V', {}, 'PERSON-B'], ['Z15VH', VH, 'PERSON-B'], ['Z15V utan kund-id', {}, ''], ['Z15VH utan kund-id', VH, '']])('%s: hålls med larm och svarstid, och rätt kund går sedan igenom', async (_name, own, customer) => {
    const permission = await openPermission(1, A, own), [point] = permission.points
    expect(await held('Z15', permission, [ending(point, { ...own, customer })])).toMatchObject({ ...stopped(point), alarms: [] })
    const { message, result } = await receive('Z15', permission, [ending(point, own)])
    expect(result).toMatchObject({ applied: true, status: 'ended' })
    expect({ answered: (await answers(message)).length, waiting: await waiting(message) }).toEqual({ answered: 1, waiting: [] })
  })
  it.each<[string, Partial<Own>]>([['V', {}], ['VH', VH]])('Z15C (%s): ett avslutat tillstånd öppnas inte för fel kund, men för rätt', async (_name, own) => {
    const permission = await openPermission(1, A, own), [point] = permission.points
    expect((await receive('Z15', permission, [ending(point, own)])).result.applied).toBe(true)
    for (const customer of ['PERSON-B', '']) expect(await held('Z15', permission, [withdrawal(point, { ...own, reason: 'Z24', customer })])).toMatchObject({ ...stopped(point), alarms: ['z15c_not_applied'] })
    expect((await receive('Z15', permission, [withdrawal(point, { ...own, reason: 'Z24' })])).result).toMatchObject({ applied: true, status: 'active' })
  })
  it('flera anläggningar: bara den med rätt kund avslutas och besvaras', async () => {
    const permission = await openPermission(2), [first, second] = permission.points
    const { message, result } = await receive('Z15', permission, [ending(first), ending(second, { customer: 'PERSON-B' })])
    expect(result.manifest).toMatchObject([{ status: 'applied' }, { status: 'held', reason: WRONG_CUSTOMER }])
    expect((await answers(message)).map(answer => answer.objectScope.objectId)).toEqual([first])
    expect(await waiting(message)).toEqual([late('customer')])
    expect(await query('select facility_id,status from metering_permission_sites where metering_permission_id=$1 order by facility_id', [permission.id])).toEqual([{ facility_id: first, status: 'ended' }, { facility_id: second, status: 'approved' }])
  })
  it('samma besked igen ger inget nytt larm', async () => {
    const permission = await openPermission(), { message } = await held('Z15', permission, [ending(permission.points[0], { customer: 'PERSON-B' })])
    expect(await apply(message)).toMatchObject({ applied: false, idempotent: true })
    expect(await waiting(message)).toEqual([late('customer')])
  })
  it('ett annat bolag eller en annan miljö: tillståndet rörs inte, även när kunden är rätt', async () => {
    const permission = await openPermission(), [point] = permission.points, other = await openPermission(1, B)
    for (const customer of ['PERSON-A', 'PERSON-B']) {
      expect(await held('Z15', { li: permission.li, company: B }, [ending(point, { customer })])).toMatchObject({ answered: [] })
      expect(await held('Z15', permission, [ending(point, { customer })], 'production')).toMatchObject({ answered: [] })
    }
    expect((await receive('Z15', other, [ending(other.points[0])])).result.applied).toBe(true)
    expect(await query('select status from metering_permissions where id=$1', [permission.id])).toEqual([{ status: 'active' }])
  })
  it.each<[string, Partial<Own>]>([['Z14V', {}], ['Z14VH', VH]])('%s: öppnar inget för fel kund eller utan kund-id', async (_name, own) => {
    const permission = await requested(1, A, own), [point] = permission.points
    for (const customer of ['PERSON-B', '']) expect(await held('Z14', permission, [{ point, ...own, status: 'A74', customer }])).toMatchObject({ answered: [], waiting: [late('customer')] })
    expect((await receive('Z14', permission, [{ point, ...own, status: 'A74' }])).result.applied).toBe(true)
  })
  it('Z14N: en annan kund hålls. Utan kund, som profilen säger, gäller nekandet', async () => {
    const permission = await requested()
    expect(await held('Z14', permission, [{ point: '', denial: true, status: 'A13', customer: 'PERSON-B' }])).toMatchObject(stopped(''))
    expect((await receive('Z14', permission, [{ point: '', denial: true, status: 'A13' }])).result).toMatchObject({ applied: true, status: 'rejected_active' })
    const same = await requested()
    expect((await receive('Z14', same, [{ point: '', denial: true, status: 'A13', customer: 'PERSON-A' }])).result.applied).toBe(true)
  })
})

describe('besked om tillstånd (Z14) som hålls', () => {
  it('avvikande startdatum: besvaras. Uppgiften finns redan, så inget andra larm', async () => {
    const permission = await requested(), [point] = permission.points
    expect(await held('Z14', permission, [{ point, status: 'A74', start: '202602010000' }])).toMatchObject({ reasons: ['permission_report_start_review_required'], answered: [point], alarms: [], waiting: [] })
  })
  it('avvikande startdatum och slut före start: inget svar, men larm', async () => {
    const permission = await requested(), [point] = permission.points
    expect(await held('Z14', permission, [{ point, status: 'A74', start: '202602010000', end: '202601010000' }])).toMatchObject({ answered: [], waiting: [late('period')] })
  })
  it('annan kund, annan undertyp, okänd referens eller redan avgjort: inget svar, men larm', async () => {
    const permission = await requested(), [point] = permission.points, open = await openPermission()
    for (const [target, own, wrong] of [[permission, { point, customer: 'PERSON-B' }, ['customer']], [permission, { point, reason: 'S18' }, ['permissionType']], [{ li: 'LI-UNKNOWN', company: A }, { point: '735999999900000007' }, ['caseReference', 'meteringPoint']],
      [permission, { point: '735999999900000008' }, ['meteringPoint']], [open, { point: open.points[0] }, ['decided']]] as const) {
      expect(await held('Z14', target, [{ ...own, status: 'A74' }])).toMatchObject({ answered: [], alarms: [], waiting: [late(...wrong)] })
    }
  })
})

describe('vad larmet säger om ett besked (Z14) som inte stämmer', () => {
  it.each(['A13', 'A76'])('ett nekande (Z14N, %s) när ärendet redan är avgjort: bara det sägs, inte att fält som ska saknas är fel', async status => {
    const permission = await openPermission()
    expect(await held('Z14', permission, [{ point: '', denial: true, status }])).toMatchObject({ reasons: ['permission_business_outcome_already_established'], answered: [], waiting: [late('decided')] })
  })
  it('ett nekande med okänd ärendereferens: bara referensen är fel', async () => {
    expect(await held('Z14', { li: 'LI-UNKNOWN', company: A }, [{ point: '', denial: true, status: 'A13' }])).toMatchObject({ answered: [], waiting: [late('caseReference')] })
  })
  it('ett nekande med godkänd status: statusen är fel', async () => {
    expect(await held('Z14', await requested(), [{ point: '', denial: true, status: 'A74' }])).toMatchObject({ answered: [], waiting: [late('status')] })
  })
  it.each<[string, Partial<Own>, string]>([['status A75', { status: 'A75' }, 'status'], ['slut lika med start', { end: '202601010000' }, 'period'], ['slut före start', { end: '202512010000' }, 'period'], ['ett slutdatum som inte finns', { end: '202613010000' }, 'period']])('%s: larmet säger det', async (_name, own, wrong) => {
    const permission = await requested()
    expect(await held('Z14', permission, [{ point: permission.points[0], status: 'A74', ...own }])).toMatchObject({ answered: [], waiting: [late(wrong)] })
  })
  it('avvikande startdatum och slut lika med start: inget svar', async () => {
    const permission = await requested()
    expect(await held('Z14', permission, [{ point: permission.points[0], status: 'A74', start: '202602010000', end: '202602010000' }])).toMatchObject({ answered: [], waiting: [late('period')] })
  })
})

describe('uppgifter som inte ska förväxlas', () => {
  it.each(['Z14', 'Z15'])('%s för en anläggning vi känner till men som saknar tillstånd och begäran: larmet säger det', async code => {
    const known = `7359990000${String(++serial).padStart(8, '0')}`, foreign = `7359990000${String(++serial).padStart(8, '0')}`, permission = code === 'Z14' ? await requested() : await openPermission()
    for (const [company, point] of [[A, known], [B, foreign]]) await seed(`insert into metering_points(id,company_id,site_id,metering_point_id) values($1,$2,$1,$3)`, [randomUUID(), company, point])
    const own = (point: string) => code === 'Z14' ? { point, status: 'A74' } : ending(point, { permissionId: `PERM-${permission.points[0].slice(-5)}` })
    const alarm = await held(code, permission, [own(known)])
    expect(alarm).toMatchObject({ answered: [], waiting: [late('meteringPointWithoutPermission')] })
    expect(await query(`select m.metering_point_id point from ediel_rule_reviews r join metering_points m on m.id=r.metering_point_id where r.rule_id='KQ7' and r.input_refs->>'edielMessageId'=$1`, [alarm.message])).toEqual([{ point: known }])
    expect(heldReplyFacts({ messageCode: code, deviations: alarm.waiting[0].deviations })).toBe(`${code}: anläggningen ingår inte i något tillstånd eller någon begäran hos oss.`)
    expect(await held(code, permission, [own(foreign)])).toMatchObject({ answered: [], waiting: [late('meteringPoint')] })
  })
  it.each(['test', 'production'])('ett utkast utan sänd begäran räknas inte som känt i %s', async environment => {
    const li = `LI-DRAFT-${++serial}`
    await seed(`insert into metering_permissions(id,company_id,customer_id,status,rff_li_reference,grid_owner_ediel_id) values($1,$2,$3,'draft',$4,$5)`, [randomUUID(), A, CUSTOMER_A, li, DSO])
    const { answered, waiting: [alarm] } = await held('Z15', { li, company: A }, [withdrawal('735999999900000021')], environment)
    expect(answered).toEqual([])
    expect(alarm.deviations).toContain('caseReference')
  })
  it('fel kund när vår begäran saknar anläggning: kunden är fel, inte anläggningen', async () => {
    const li = `LI-${++serial}`, z13 = await sentZ13(li, A, [{ point: '' }], 'test')
    await seed(`insert into metering_permissions(id,company_id,customer_id,status,source_z13_message_id,outbound_z13_message_id,rff_li_reference,grid_owner_ediel_id) values($1,$2,$3,'z13_sent',$4,$4,$5,$6)`, [randomUUID(), A, CUSTOMER_A, z13, li, DSO])
    expect(await held('Z14', { li, company: A }, [{ point: '735999999900000022', status: 'A74', customer: 'PERSON-B' }])).toMatchObject({ answered: [], waiting: [late('customer')] })
  })
  it('kontrollsumman är densamma i alla tidszoner', async () => {
    const permission = await openPermission(), { message } = await held('Z15', permission, [withdrawal(permission.points[0])])
    const sums: string[] = []
    try { for (const zone of ['UTC', 'Europe/Stockholm', 'Asia/Tokyo']) { await db.exec(`set timezone='${zone}'`); sums.push((await answers(message))[0].effectFactsHash) } } finally { await db.exec('reset timezone') }
    expect(new Set(sums).size).toBe(1)
  })
  it('en schemaexport som redan har migreringen går att pröva', async () => { await expect(migrate()).resolves.toBeUndefined() })
})

describe('ett larm som inte kan sparas stoppar inget, och felet syns', () => {
  it('Z15C: mottagningen och svaret finns kvar, och de andra anläggningarna får sina larm', async () => {
    const permission = await openPermission(2)
    const { message, answered, alarms: saved } = await withBrokenAlarm('NY.44', () => held('Z15', permission, permission.points.map(point => withdrawal(point))))
    expect(answered).toEqual(permission.points)
    expect(saved).toEqual([])
    expect(await query('select 1 one from gridex_received_sources.permission_partition_receipts where source_message_id=$1', [message])).toHaveLength(1)
    expect(await failures(message)).toEqual(['withdrawal_alarm', 'withdrawal_alarm'])
    expect(await failures(message, B)).toEqual([])
  })
  it('Z15C som verkställs: verkställandet finns kvar', async () => {
    const permission = await openPermission(), [point] = permission.points
    expect((await receive('Z15', permission, [ending(point)])).result.applied).toBe(true)
    const { message, result } = await withBrokenAlarm('NY.44', () => receive('Z15', permission, [withdrawal(point, { endReason: 'B79' })]))
    expect(result.applied).toBe(true)
    expect(await answers(message)).toHaveLength(1)
    expect(await failures(message)).toEqual(['withdrawal_alarm'])
  })
  it('larmet med svarstid: mottagningen finns kvar', async () => {
    const { message, answered, waiting: saved } = await withBrokenAlarm('KQ7', () => held('Z15', { li: 'LI-UNKNOWN', company: A }, [withdrawal('735999999900000011')]))
    expect({ answered, saved, failures: await failures(message) }).toEqual({ answered: [], saved: [], failures: ['reply_alarm'] })
  })
  it('kan inte heller felet sparas går mottagningen ändå igenom', async () => {
    await db.exec(`alter table public.ediel_message_events add constraint fixture_stop check (event_status <> 'error') not valid`)
    try {
      const { message } = await withBrokenAlarm('KQ7', () => held('Z15', { li: 'LI-UNKNOWN', company: A }, [withdrawal('735999999900000012')]))
      expect(await failures(message)).toEqual([])
    } finally { await db.exec('alter table public.ediel_message_events drop constraint fixture_stop') }
  })
})

describe('flera anläggningar, omkörning, bolag och miljö', () => {
  it.each([A, B])('ett avslag och en obesvarad anläggning ger ett enda ärende vid omkörning i %s', async company => {
    const before = await untouched()
    const { message, result } = await receive('Z15', { company, li: 'LI-MIXED' },
      [ending('735999999900000011'), ending('735999999900000012')], 'test', [1])
    expect(result.manifest?.map(entry => entry.status)).toEqual(['held', 'rejected'])
    expect(await apply(message, company)).toMatchObject({ applied: false, idempotent: true, manifest: result.manifest })
    expect(await untouched()).toBe(before)
    expect(await answers(message, company)).toEqual([])
    expect(await waiting(message)).toEqual([expect.objectContaining({ minutes: 30, rejectionWaits: true })])
    const [entry] = result.manifest!
    expect(await query(`select company_id, input_refs->>'segmentIndex' as segment from ediel_rule_reviews
      where input_refs->>'edielMessageId'=$1`, [message])).toEqual([{ company_id: company, segment: String(entry.object.registers[0].segmentIndex) }])
  })
  it('blandat meddelande: verkställt och hållet besvaras var för sig, okänt och avvisat inte', async () => {
    const permission = await openPermission(3), [first, second, third] = permission.points
    const { message, result } = await receive('Z15', permission, [ending(first), withdrawal(second), ending(third, { permissionId: 'PERM-OTHER' }), ending('735999999900000004')], 'test', [3])
    expect(result.manifest!.map(entry => entry.status)).toEqual(['applied', 'held', 'held', 'rejected'])
    const given = await answers(message), effects = await query<{ id: string }>('select id from gridex_received_sources.permission_effect_receipts where source_message_id=$1', [message])
    expect(given.map(answer => answer.objectScope.objectId)).toEqual([first, second])
    expect(given[0].receiptId).toBe(effects[0].id)
    expect(given[1].receiptId).not.toBe(effects[0].id)
    expect(await query('select status from metering_permission_sites where metering_permission_id=$1 order by facility_id', [permission.id])).toEqual([{ status: 'ended' }, { status: 'approved' }, { status: 'approved' }])
    // Den tredje hålls utan svar. Larmet anger att en annan anläggning ska avvisas.
    expect(await waiting(message)).toEqual([{ ...late('permissionId'), rejectionWaits: true }])
    // Ett urval som innehåller en anläggning utan kvitto stoppas helt.
    const line = given[1].objectScope.registers[0].segmentIndex
    expect((await query<{ r: Answer[] }>('select gridex_received_sources.committed_permission_effects_v1($1,$2,$3) r', [A, message, [line]]))[0].r).toEqual([given[1]])
    await expect(query('select gridex_received_sources.committed_permission_effects_v1($1,$2,$3)', [A, message, [line, 9999]])).rejects.toThrow('permission_final_response_own_effect_uncommitted')
  })
  it('omkörning ger samma svar och inga nya kvitton eller larm', async () => {
    const permission = await openPermission(), { message } = await held('Z15', permission, [withdrawal(permission.points[0])]), before = await answers(message)
    expect(await apply(message)).toMatchObject({ applied: false, idempotent: true })
    expect(await answers(message)).toEqual(before)
    expect(before).toHaveLength(1)
    expect(await alarms(message)).toHaveLength(1)
    const unknown = await held('Z15', { li: 'LI-UNKNOWN', company: A }, [withdrawal('735999999900000009')])
    expect(await apply(unknown.message)).toMatchObject({ applied: false, idempotent: true })
    expect(await waiting(unknown.message)).toEqual(unknown.waiting)
    expect(await answers(unknown.message)).toEqual([])
  })
  it('svaret finns först när mottagningen är sparad', async () => {
    const permission = await openPermission(), message = await inbound('Z15', permission, [withdrawal(permission.points[0])])
    await db.exec('begin; set local role service_role')
    let during: Answer[]
    try {
      await db.query('select public.ediel_apply_permission_source_v1($1,$2,$3)', [A, message, ACTOR_A])
      await db.exec('reset role')
      during = await answers(message)
    } finally { await db.exec('commit') }
    expect(during).toEqual([])
    expect(await answers(message)).toHaveLength(1)
  })
  it('saknas regelutgåvan får larmet ingen påhittad tid, men det sparas', async () => {
    const message = await inbound('Z15', { li: 'LI-UNKNOWN', company: A }, [withdrawal('735999999900000010')])
    await db.exec('begin; set local role service_role')
    try {
      await db.exec('reset role')
      await db.exec(`create or replace function gridex_ediel_rules.param(p_rule_id text, p_key text, p_at timestamptz) returns jsonb language plpgsql as $$ begin raise exception 'ediel_rule_edition_missing'; end $$`)
      await db.query('set local role service_role')
      await db.query('select public.ediel_apply_permission_source_v1($1,$2,$3)', [A, message, ACTOR_A])
      await db.exec('reset role')
      expect(await waiting(message)).toEqual([{ ...late('caseReference', 'permissionId', 'meteringPoint'), minutes: null }])
    } finally { await db.exec('rollback') }
  })
  it('ett annat bolag ser varken tillståndet eller svaret', async () => {
    const permission = await openPermission(), [point] = permission.points
    const own = await held('Z15', permission, [withdrawal(point)])
    expect(await answers(own.message, B)).toEqual([])
    // Samma avslut till B: A:s tillstånd används aldrig, så B kan inte koppla det.
    expect(await held('Z15', { li: permission.li, company: B }, [ending(point)])).toMatchObject({ reasons: ['permission_independent_source_unavailable'], answered: [], waiting: [late('caseReference', 'permissionId', 'meteringPoint')] })
    // B:s behörighet kan inte verkställa A:s meddelande.
    const message = await inbound('Z15', permission, [withdrawal(point)])
    expect(await apply(message, B)).toMatchObject({ applied: false })
    expect(await answers(message)).toEqual([])
  })
  it('en annan miljö: tillståndet finns i test men beskedet kom i drift, så inget svar', async () => {
    const permission = await openPermission()
    expect(await held('Z15', permission, [withdrawal(permission.points[0])], 'production')).toMatchObject({ reasons: ['permission_independent_source_unavailable'], answered: [], waiting: [late('caseReference', 'permissionId', 'meteringPoint')] })
  })
})

describe('kvittot', () => {
  it('kan inte läsas eller skrivas av någon roll och inte ändras', async () => {
    const [{ open }] = await query<{ open: boolean }>(`select bool_or(has_table_privilege(r,'gridex_received_sources.permission_held_answer_receipts','select,insert,update,delete')) open from unnest(array['anon','authenticated','service_role']) r`)
    expect(open).toBe(false)
    for (const name of ['permission_held_answerable_v1', 'permission_held_deviations_v1', 'permission_held_failure_v1', 'permission_held_request_v1', 'held_reply_metering_points_v1', 'permission_held_answer_v1', 'committed_permission_effects_v1']) {
      expect(await query(`select bool_or(has_function_privilege(r,p.oid,'execute')) open from pg_proc p, unnest(array['anon','authenticated','service_role']) r where p.proname=$1`, [name])).toEqual([{ open: false }])
    }
    const permission = await openPermission()
    expect((await held('Z15', permission, [withdrawal(permission.points[0])])).answered).toHaveLength(1)
    await expect(query('delete from gridex_received_sources.permission_held_answer_receipts')).rejects.toThrow()
    await expect(query('truncate gridex_received_sources.permission_held_answer_receipts')).rejects.toThrow()
  })
  it('kan det inte sparas tas beskedet ändå emot, utan svar och med larm', async () => {
    const permission = await openPermission()
    await db.exec(`alter table gridex_received_sources.permission_held_answer_receipts add constraint fixture_stop check (first_line_index < 0) not valid`)
    try {
      const { message, ...rest } = await held('Z15', permission, [withdrawal(permission.points[0])])
      expect(rest).toMatchObject({ answered: [], alarms: ['z15c_ending_not_matched'], waiting: [late()] })
      expect(await failures(message)).toEqual(['reply_receipt'])
    } finally { await db.exec('alter table gridex_received_sources.permission_held_answer_receipts drop constraint fixture_stop') }
  })
})

describe('spärren vid sändning', () => {
  const projection = async (message: string, lines: number[]) => {
    const [{ outcomes }] = await query<{ outcomes: unknown }>(`select jsonb_agg(jsonb_build_object('scope','object','outcome','positive','physicalReference',jsonb_build_object('lineIndex',o->'firstLineIndex','id',o->'point','li',o->'li'))) outcomes
      from ediel_messages m, jsonb_array_elements(gridex_received_sources.permission_partition_wire_v1(m.raw_payload)->'objects') o where m.id=$1 and (o->>'firstLineIndex')::int=any($2)`, [message, lines])
    await db.exec('begin')
    try {
      // Rollen, regelutgåvan och tolkningen av svaret ägs av andra och prövas i sina egna prov.
      await db.exec(`create or replace function gridex_ediel_ack_replay.lock_current_graph_v2() returns void language sql as 'select';
        create or replace function gridex_ediel_ack_replay.require_current_source_role_v2(c uuid, env text, source_id uuid) returns jsonb language sql as $$ select jsonb_build_object('actorRole','energy_service_company','family','PRODAT','code','Z15') $$;
        create or replace function gridex_ediel_source_rules.require_v1(p_company_id uuid, p_message_id uuid) returns jsonb language sql as $$ select '{}'::jsonb $$;
        create or replace function gridex_ediel_ack_guide.prodat_outcomes_v1(raw text, source_raw text) returns jsonb language sql as $$ select raw::jsonb $$`)
      return (await query<{ p: { permissionTransitions: unknown[], dataAccessGranted: boolean } }>(`select gridex_ediel_ack_replay.prodat_permission_scope_projection_v2($1,'test',$2,$3) p`, [A, message, JSON.stringify(outcomes)]))[0].p
    } finally { await db.exec('rollback') }
  }
  const lines = async (message: string) => (await answers(message)).map(answer => answer.objectScope.registers[0].segmentIndex)
  it('ett hållet besked släpps igenom utan skifte och utan åtkomst', async () => {
    const permission = await openPermission(), { message } = await held('Z15', permission, [withdrawal(permission.points[0])])
    expect(await projection(message, await lines(message))).toMatchObject({ permissionTransitions: [], dataAccessGranted: false })
  })
  it('ett verkställt avslut visar sitt skifte som förut, och ett obesvarat stoppas', async () => {
    const permission = await openPermission(), { message } = await receive('Z15', permission, [ending(permission.points[0])])
    expect((await projection(message, await lines(message))).permissionTransitions).toHaveLength(1)
    const unanswered = await held('Z15', permission, [ending(permission.points[0], { permissionId: 'PERM-OTHER' })])
    const [{ line }] = await query<{ line: number }>(`select (gridex_received_sources.permission_partition_wire_v1(raw_payload)#>>'{objects,0,firstLineIndex}')::int line from ediel_messages where id=$1`, [unanswered.message])
    await expect(projection(unanswered.message, [line])).rejects.toThrow('permission_final_response_own_effect_uncommitted')
  })
})

describe('larmtexterna', () => {
  it('finns för varje nytt larm och säger om beskedet är besvarat och vad som ska göras', () => {
    expect(RULE_REVIEW_SUBJECT_LABELS.held_reply).toBeTruthy()
    expect(RULE_REVIEW_LABELS.KQ7).toBeTruthy()
    for (const code of ['held_z15_answered', 'held_reply_unanswered']) {
      expect(RULE_REVIEW_RESULTS[code], code).toMatch(/för anläggningen/)
      expect(RULE_REVIEW_RESULTS[code], code).toMatch(/Kontrollera/)
      expect(RULE_REVIEW_RESULTS[code].includes('inte besvarat'), code).toBe(code.endsWith('unanswered'))
    }
  })
  it('säger vad som inte stämmer och visar aldrig okända koder', () => {
    expect(heldReplyFacts({ messageCode: 'Z15', deviations: ['caseReference', 'NY-KOD'] })).toBe('Z15: ärendereferensen finns inte hos oss.')
    expect(heldReplyFacts({ messageCode: 'Z99', deviations: 'fel' })).not.toMatch(/Z99|fel/)
    const mixed = heldReplyFacts({ messageCode: 'Z15', deviations: ['meteringPoint'], rejectionWaits: true })
    expect(mixed).toContain('avvisas')
    expect(mixed).not.toContain('inget svar skickat')
    expect(mixed).toContain('avsändaren')
  })
})

describe('vad larmet säger om ett leveransslut (Z05) som hålls', () => {
  type Supply = { point: string, customer?: string, gridArea?: string, sender?: string, start?: string, end?: string, reason?: string }
  const supplyWire = (code: 'Z04' | 'Z05', own: Supply) => ['UNB+UNOC:3+1:14+2:14+270110:1200+I++23-DGI-PRODAT', 'UNH+M+PRODAT:D:97A:UN:E2SE6A', `BGM+${code}+DOC${++serial}+9`, `NAD+FR+${own.sender ?? DSO}:160:SVK`, `NAD+DO+${ESCO[A]}:160:SVK`,
    `LIN+1++${own.point}:::9`, `RFF+LI:LI-${serial}`, `RFF+Z05:${own.gridArea ?? 'TES'}`, `NAD+UD+${own.customer ?? 'PERSON-A'}:SE1:260`, 'CCI++Z13', `CAV+${own.reason ?? 'L'}`,
    ...(code === 'Z04' ? [`DTM+92:${own.start ?? '202601010000'}:203`] : [`DTM+93:${own.end ?? '202702010000'}:203`]), 'UNT+12+M', 'UNZ+1+I'].join("'") + "'"
  async function supplyMessage(code: 'Z04' | 'Z05', own: Supply, company = A, environment = 'test') {
    const message = randomUUID()
    await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,message_received_at) values($1,$2,$3,'inbound','PRODAT',$4,$5,'received',now())`, [message, company, environment, code, supplyWire(code, own)])
    return message
  }
  const newPoint = () => `7359990000${String(++serial).padStart(8, '0')}`
  /** Mätpunkten hos bolaget och, om den finns, leveransen som nätföretagets Z04 bekräftade. */
  async function supplied(own: Partial<Supply> & { columns?: string, status?: string, company?: string, environment?: string, origin?: boolean, ended?: boolean } = {}) {
    const company = own.company ?? A, point = own.point ?? newPoint(), metering = randomUUID()
    await seed(`insert into metering_points(id,company_id,site_id,meter_point_id,metering_point_id,ediel_metering_point_id) values($1,$2,$1,${own.columns ?? '$3,$3,$3'})`, [metering, company, point])
    if (own.status) {
      const origin = own.origin === false ? null : await supplyMessage('Z04', { ...own, point }, company, own.environment)
      await seed(`insert into customer_supply_periods(company_id,customer_id,metering_point_id,start_date,status,source_message_id,source_end_message_id) values($1,$2,$3,'2026-01-01',$4,$5,$6)`,
        [company, CUSTOMER[company], metering, own.status, origin, own.ended ? randomUUID() : null])
    }
    return { point, metering }
  }
  async function deviations(own: Supply, company = A, environment = 'test') {
    const message = await supplyMessage('Z05', own, company, environment)
    const [{ w }] = await query<{ w: number }>(`select (x->>'index')::int w from ediel_messages m, jsonb_array_elements(gridex_received_sources.closure_wire_tokens_v2(m.raw_payload)) x where m.id=$1 and x->>'tag'='LIN'`, [message])
    const object = { messageIndex: 0, messageReference: 'M', objectId: own.point, identityAgency: '9', registers: [{ lineIndex: 0, lineNumber: '1', registerIndex: null, registerPosition: 0, segmentIndex: w }] }
    return (await asService<{ r: { deviations: string[], meteringPointId: string | null } }>('select public.gridex_ediel_held_supply_deviations_v1($1,$2,$3) r', [company, message, object]))[0].r
  }
  it('okänd mätpunkt, och en punkt som bara ett annat bolag har', async () => {
    expect(await deviations({ point: newPoint() })).toEqual({ deviations: ['meteringPoint'], meteringPointId: null })
    const other = await supplied({ company: B, status: 'active' })
    expect(await deviations({ point: other.point })).toEqual({ deviations: ['meteringPoint'], meteringPointId: null })
  })
  it('känd punkt utan leverans, med avslutad leverans och med ett leveransslut redan', async () => {
    const none = await supplied(), ended = await supplied({ status: 'ended' }), ending = await supplied({ status: 'ending', ended: true })
    expect(await deviations({ point: none.point })).toEqual({ deviations: ['supply'], meteringPointId: none.metering })
    expect((await deviations({ point: ended.point })).deviations).toEqual(['supplyEnded'])
    expect((await deviations({ point: ending.point })).deviations).toEqual(['supplyEnded'])
  })
  it.each<[string, Partial<Supply>, string[]]>([['fel kund', { customer: 'PERSON-B' }, ['customer']], ['utan kund-id', { customer: '' }, ['customer']], ['fel nätområde', { gridArea: 'ANN' }, ['gridArea']], ['fel kund och nätområde', { customer: 'PERSON-B', gridArea: 'ANN' }, ['customer', 'gridArea']],
    ['ett annat nätföretag', { sender: '99999' }, ['gridOwner']], ['slut före starten', { end: '202512010000' }, ['endDate']], ['inget som avviker', {}, []]])('känd leverans, %s: larmet säger det och inte att leveransen saknas', async (_name, own, wrong) => {
    for (const reason of ['L', 'Z26', 'Z70']) {
      const { point, metering } = await supplied({ status: 'active', reason })
      expect(await deviations({ point, ...own }), reason).toEqual({ deviations: wrong, meteringPointId: metering })
    }
  })
  it.each(['null,$3,null', '$3,$3,null', "$3,'INTERN-1',null", "null,'INTERN-2',$3", "null,substr($3,1,6)||' '||substr($3,7),null"])('mätpunkten är känd oavsett vilket fält som bär den (%s), men bara i bolaget', async columns => {
    const { point, metering } = await supplied({ status: 'active', columns }), other = await supplied({ status: 'active', columns, company: B })
    expect(await deviations({ point, customer: 'PERSON-B' })).toEqual({ deviations: ['customer'], meteringPointId: metering })
    expect(await deviations({ point: other.point })).toEqual({ deviations: ['meteringPoint'], meteringPointId: null })
  })
  it('en leverans utan nätföretagets bekräftelse sägs finnas', async () => {
    const { point } = await supplied({ status: 'active', origin: false })
    expect((await deviations({ point })).deviations).toEqual(['supplyUnconfirmed'])
  })
  it.each(['test', 'production'])('en leverans utan källmeddelande räknas inte till någon miljö (%s)', async environment => {
    const { point } = await supplied({ status: 'ended', origin: false }), both = await supplied({ status: 'ended', environment })
    expect((await deviations({ point }, A, environment)).deviations).toEqual(['supplyUnconfirmed'])
    await seed(`insert into customer_supply_periods(company_id,customer_id,metering_point_id,start_date,status) values($1,$2,$3,'2026-06-01','active')`, [A, CUSTOMER_A, both.metering])
    expect((await deviations({ point: both.point }, A, environment)).deviations).toEqual(['supplyEnded'])
  })
  it('en leverans i en annan miljö räknas inte', async () => {
    const { point } = await supplied({ status: 'active', environment: 'production' })
    expect((await deviations({ point })).deviations).toEqual(['supply'])
  })
  it('ett meddelande i ett annat bolag läses inte, och bara tjänsten får fråga', async () => {
    const message = await supplyMessage('Z05', { point: newPoint() }, B)
    await expect(asService('select public.gridex_ediel_held_supply_deviations_v1($1,$2,$3)', [A, message, {}])).rejects.toThrow('ediel_held_supply_message_required')
    expect(await query(`select has_function_privilege('authenticated',f,'execute') or has_function_privilege('anon',f,'execute') open, has_function_privilege('service_role',f,'execute') service
      from (values('public.gridex_ediel_held_supply_deviations_v1(uuid,uuid,jsonb)')) v(f)`)).toEqual([{ open: false, service: true }])
  })
})

describe('handläggarens prövning av ett hållet avslut', () => {
  const review = async (message: string) => (await query<{ id: string, minutes: number }>(`select r.id,
    extract(epoch from (r.due_at-m.message_received_at))::int/60 minutes
    from ediel_rule_reviews r join ediel_messages m on m.id::text=r.input_refs->>'edielMessageId' and m.company_id=r.company_id
    where m.id=$1 order by r.rule_id`, [message]))[0]
  const execute = async (reviewId: string, company = A, actor = ACTOR[company], note = 'Underlaget kontrollerat') =>
    (await asService<{ r: { result: string } }>('select public.gridex_ediel_review_held_ending_v1($1,$2,$3,$4) r', [company, actor, reviewId, note]))[0].r

  it('anger svarstiden från originalet även när NY.44 medger svar före verkställighet', async () => {
    const permission = await openPermission()
    await seed(`update metering_permissions set status='cancelled' where id=$1`, [permission.id])
    const { message, alarms } = await held('Z15', permission, [ending(permission.points[0])])
    expect(alarms).toEqual(['held_z15_answered'])
    expect((await review(message)).minutes).toBe(30)
  })

  it('verkställer först när det godkända tillståndet är styrkt och behåller den första prövningen', async () => {
    const permission = await openPermission()
    const [{ status }] = await query<{ status: string }>('select status from metering_permissions where id=$1', [permission.id])
    await seed(`update metering_permissions set status='cancelled' where id=$1`, [permission.id])
    const { message } = await held('Z15', permission, [ending(permission.points[0])])
    const first = await answers(message), alarm = await review(message), before = await untouched()
    expect(await execute(alarm.id)).toMatchObject({ result: 'held' })
    expect(await untouched()).toBe(before)
    await seed('update metering_permissions set status=$2 where id=$1', [permission.id, status])
    await expect(execute(alarm.id, B)).rejects.toThrow('ediel_rule_review_not_found')
    await expect(execute(alarm.id, A, ACTOR_B)).rejects.toThrow('ediel_rule_review_forbidden')
    await expect(execute(alarm.id, A, ACTOR_A, '  ')).rejects.toThrow('ediel_rule_review_note_required')
    expect(await execute(alarm.id)).toMatchObject({ result: 'applied' })
    expect(await query('select permission_id from gridex_received_sources.permission_effect_receipts where company_id=$1 and source_message_id=$2', [A, message]))
      .toEqual([{ permission_id: permission.id }])
    expect(await answers(message)).toEqual(first)
    expect(await apply(message)).toMatchObject({ idempotent: true, manifest: [{ status: 'held' }] })
    const after = await untouched()
    expect(await execute(alarm.id)).toMatchObject({ result: 'unchanged' })
    expect(await untouched()).toBe(after)
    expect(await query(`select actor_user_id, note from ediel_rule_review_events where company_id=$1 and review_id=$2 and note='Underlaget kontrollerat'`, [A,alarm.id]))
      .toEqual([{ actor_user_id: ACTOR_A, note: 'Underlaget kontrollerat' }])
  })

  it('håller fast vid ett tidigare negativt svar även när underlaget senare stämmer', async () => {
    const permission = await openPermission()
    const [{ status }] = await query<{ status: string }>('select status from metering_permissions where id=$1', [permission.id])
    await seed(`update metering_permissions set status='cancelled' where id=$1`, [permission.id])
    const { message } = await held('Z15', permission, [ending(permission.points[0])])
    await seed('update metering_permissions set status=$2 where id=$1', [permission.id, status])
    await seed(`insert into ediel_messages(company_id,related_message_id,environment,direction,message_family,message_code,ack_outcome,status,message_sent_at)
      values($1,$2,'test','outbound','APERAK','APERAK','negative','sent',now())`, [A, message])
    const before = await untouched()
    expect(await execute((await review(message)).id)).toMatchObject({ result: 'held' })
    expect(await untouched()).toBe(before)
  })

  it('prövar ett obesvarat Z15 när dess egen referens åter går att hitta', async () => {
    const permission = await openPermission()
    await seed("update metering_permissions set rff_li_reference='OTILLGANGLIG' where id=$1", [permission.id])
    const { message } = await held('Z15', permission, [ending(permission.points[0], { endReason: 'B80' })])
    expect(await answers(message)).toEqual([])
    const alarm = await review(message)
    expect(await execute(alarm.id)).toMatchObject({ result: 'held' })
    await seed('update metering_permissions set rff_li_reference=$2 where id=$1', [permission.id, permission.li])
    expect(await execute(alarm.id)).toMatchObject({ result: 'applied' })
    expect(await answers(message)).toMatchObject([{ objectScope: { objectId: permission.points[0] } }])
    expect(await waiting(message)).toMatchObject([{ minutes: 30 }])
    expect(await query("select documentation->>'endingDeviation' result from ediel_rule_reviews where id=$1", [alarm.id]))
      .toEqual([{ result: 'z15_no_own_termination' }])
  })

  it('även ett hållet återtagande får en frist från mottagningen', async () => {
    const permission = await openPermission()
    const { message } = await held('Z15', permission, [withdrawal(permission.points[0])])
    expect((await review(message)).minutes).toBe(30)
  })

  it('tillåter aldrig klienterna att anropa verkställigheten direkt', async () => {
    expect(await query(`select has_function_privilege('service_role',f,'execute') as service,
      has_function_privilege('anon',f,'execute') or has_function_privilege('authenticated',f,'execute') as client
      from (values('public.gridex_ediel_review_held_ending_v1(uuid,uuid,uuid,text)'),
        ('gridex_received_sources.review_permission_ending_v1(public.ediel_messages,uuid,integer)')) v(f) order by service`))
      .toEqual([{ service: false, client: false }, { service: true, client: false }])
  })

  it('ändrar inget för fel kund eller ändrad miljö', async () => {
    const permission = await openPermission()
    const { message } = await held('Z15', permission, [ending(permission.points[0], { customer: 'PERSON-B' })])
    const alarm = await review(message), before = await untouched()
    expect(await execute(alarm.id)).toMatchObject({ result: 'held' })
    await seed("update ediel_rule_reviews set environment='production' where id=$1", [alarm.id])
    await expect(execute(alarm.id)).rejects.toThrow('ediel_rule_review_not_found')
    expect(await untouched()).toBe(before)
    expect(await answers(message)).toEqual([])
  })
})
