// r4456: NY.44
// Larm till handläggare när nätföretagets avslut (Z15V, Z15VH) avviker. Mejlet tas emot och
// tillståndet stängs på samma sätt i alla fall. Hela kedjan körs mot databasens egna funktioner i
// PGlite med hela exportschemat. Bara tre portar mot andra ägare är fixturer: transportjournalens
// kvitto, godkännandet av ansökan och mottagarens juridiska sammanhang. Påhittade parter, inget sänds.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { RULE_REVIEW_RESULTS } from '@/lib/ediel/reviews/ruleReviewText'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { runZ15cMigration } from './helpers/z15cMigration'

const MIGRATION = 'supabase/migrations/20261227900000_ediel_z15_ending_review.sql'
const id = (n: number) => `d2330000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), ACTOR_A = id(3), ACTOR_B = id(4), CUSTOMER_A = id(5), CUSTOMER_B = id(6), OTHER_CUSTOMER = id(7)
const ESCO: Record<string, string> = { [A]: '12345', [B]: '67890' }
const ACTOR: Record<string, string> = { [A]: ACTOR_A, [B]: ACTOR_B }
const CUSTOMER: Record<string, string> = { [A]: CUSTOMER_A, [B]: CUSTOMER_B }
const DSO = '54321', PRODUCT = '8716867000030', ENDING = '202701200000'
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

type Own = { point: string, li?: string, end?: string, status?: string, reason?: string, permissionEnd?: string, endReason?: string }
type Permission = { id: string, li: string, company: string, mode: string, points: string[], ends: string[] }
type Result = { applied: boolean, idempotent?: boolean, status: string | null, manifest?: { status: string, reason?: string | null }[] }
type Review = { id: string, company_id: string, environment: string, status: string, subject_type: string, subject_key: string, rule_edition: string, metering_point_id: string | null, input_refs: Record<string, unknown>, outcome: { result: string } }

vi.setConfig({ testTimeout: 120_000 })

let db: PGlite, serial = 0
const query = async <T>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows
const at = (iso: string) => { vi.setSystemTime(new Date(iso)) }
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
    `NAD+FR+${sender}:160:SVK`, `NAD+DO+${receiver}:160:SVK`, ...objects.flatMap((own, i) => [
      own.point ? `LIN+${i + 1}++${own.point}:::9` : `LIN+${i + 1}`, `RFF+LI:${own.li ?? li}`, 'RFF+Z05:TES', `RFF+Z09:PERM-${own.point.slice(-5)}`, 'NAD+UD+PERSON-A:SE1:260', 'CCI++Z13', `CAV+${own.reason ?? 'S17'}`,
      ...(own.status ? ['CCI++Z23', `CAV+${own.status}`] : []), 'DTM+90:202601010000:203', ...(own.end === '' ? [] : [`DTM+91:${own.end ?? '202801010000'}:203`]),
      ...(own.permissionEnd ? [`DTM+164:${own.permissionEnd}:203`] : []), ...(own.endReason ? ['CCI++Z25', `CAV+${own.endReason}`] : []), 'CCI++Z14', `CAV+::::${PRODUCT}`]), 'UNT', 'UNZ+1+I']
  segments[segments.length - 2] = `UNT+${segments.length - 2}+M`
  return `${segments.join("'")}'`
}

type Sent = { status?: string, environment?: string, customer?: string, link?: Permission, receipt?: 'ambiguous' | 'missing' | 'busy', purged?: boolean, sentAt?: string, altered?: boolean }
async function outbound(code: string, permission: Pick<Permission, 'li' | 'company'>, objects: Own[], own: Sent = {}) {
  const message = randomUUID(), raw = wire(code, permission.li, permission.company, objects), status = own.status ?? 'sent'
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,message_sent_at,immutable_rendered_at,immutable_payload_hash,customer_id,file_name)
    values($1,$2,$3,'outbound','PRODAT',$4,$5,$6,$10::timestamptz,now(),$7,$8,$9)`,
  [message, permission.company, own.environment ?? 'test', code, raw, status, hash(raw), own.customer ?? CUSTOMER[permission.company], own.receipt ?? null,
    own.sentAt ?? (['sent', 'acknowledged'].includes(status) ? new Date().toISOString() : null)])
  if (own.altered) await seed(`update ediel_messages set raw_payload=replace(raw_payload,'BGM+Z18+DOC','BGM+Z18+NEW') where id=$1`, [message])
  if (own.purged) await seed('update ediel_messages set raw_payload=null where id=$1', [message])
  if (own.link) await seed('update metering_permissions set outbound_z18_message_id=$1 where id=$2', [message, own.link.id])
  return message
}
/** Vår uppsägning. Den ordinarie vägen kopplar den också till tillståndet. */
const terminate = (permission: Permission, points = permission.points, own: Sent = {}) => outbound('Z18', permission,
  points.map(point => ({ point, permissionEnd: ENDING, endReason: 'B80' })), { link: permission, ...own })

/** Nätföretagets avvisning av vår Z18V, som databasens egen kvittoläsare sparar den. Utan anläggning gäller den hela meddelandet. */
async function rejects(z18: string, permission: Permission, point?: string) {
  const [{ raw, document }] = await query<{ raw: string, document: string }>(`select raw_payload raw, substring(raw_payload from 'BGM\\+Z18\\+([^+]+)\\+') document from ediel_messages where id=$1`, [z18])
  const ack = randomUUID(), company = permission.company, body = ['UNH+1+APERAK:D:96A:UN:E2SE6A', `BGM+${point ? '312' : '313'}+ACK${++serial}+${point ? '34' : '27'}`, `RFF+ACW:${document}`,
    `NAD+FR+${DSO}:160:SVK`, `NAD+DO+${ESCO[company]}:160:SVK`, 'ERC+42::260', ...(point ? [`RFF+LI:${permission.li}`, `RFF+Z07:${point}`] : [])]
  const aperak = `${[`UNB+UNOC:3+${DSO}:14+${ESCO[company]}:14+270110:1300+A${serial}++23-DGI-PRODAT`, ...body, `UNT+${body.length + 1}+1`, `UNZ+1+A${serial}`].join("'")}'`
  const outcomes = point ? (await query<{ x: unknown }>('select gridex_ack_authority.prodat_physical_outcomes_v1($1,$2,$3) x', [aperak, raw, z18]))[0].x : [{ reference: document, outcome: 'negative' }]
  await seed(`insert into gridex_ack_authority.source_correlations(ack_message_id,source_message_id,company_id,environment,ack_payload_hash,source_payload_hash,canonical_assessment_id,ack_family,ack_outcome,ack_scope,acknowledged_references,scope_outcomes,actor_user_id)
    values($1,$2,$3,'test',$4,$5,gen_random_uuid(),'APERAK','negative',$6,'[]',$7,$8)`, [ack, z18, company, hash(aperak), hash(raw), point ? 'object' : 'message', JSON.stringify(outcomes), ACTOR[company]])
  if (!point) await seed(`update ediel_messages set status='failed',aperak_status='failed' where id=$1`, [z18])
}

async function inbound(code: string, permission: Pick<Permission, 'li' | 'company'>, objects: Own[]) {
  const message = randomUUID(), assessment = randomUUID(), raw = wire(code, permission.li, permission.company, objects), company = permission.company
  const [{ w }] = await query<{ w: { objects: { firstLineIndex: number, point: string, identityAgency: string }[] } }>('select gridex_received_sources.permission_partition_wire_v1($1) w', [raw])
  const scopes = w.objects.map((o, i) => ({ messageIndex: 0, messageReference: 'M', objectId: o.point, identityAgency: o.identityAgency,
    registers: [{ lineIndex: i, lineNumber: String(i + 1), registerIndex: null, registerPosition: 0, segmentIndex: o.firstLineIndex }] }))
  const facts = JSON.stringify({ syntaxDecision: 'accepted', functionalDecision: 'accepted', applicationDecision: 'accepted', rulePackEvidence: { declared: 'fixture' },
    registerValidation: { owner: 'validateProdatRegisterPolicy', coverage: 'canonical_register_only', objects: scopes.map(scope => ({ ...scope, disposition: 'accepted', reasons: [] })) } })
  const application = JSON.stringify({ version: 1, owner: 'canonical-prodat-application-all-v1', coverage: 'canonical_own_application_only', sourcePayloadHash: hash(raw), headerDecision: 'accepted',
    objects: scopes.map(scope => ({ ...scope, applicationDecision: 'accepted', reasonCodes: [] })) })
  const responses = JSON.stringify({ responses: scopes.map(scope => ({ scope: 'object', lineIndex: scope.registers[0].segmentIndex, ercCode: '100' })) })
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,customer_id,message_received_at) values($1,$2,'test','inbound','PRODAT',$3,$4,'received',$5,now())`,
    [message, company, code, raw, CUSTOMER[company]])
  await seed(`insert into gridex_received_sources.validation_assessments(id,source_message_id,company_id,environment,source_payload_hash,facts_text,facts_hash) values($1,$2,$3,'test',$4,$5,$6)`,
    [assessment, message, company, hash(raw), facts, hash(facts)])
  await seed(`insert into gridex_received_sources.prodat_application_facets(assessment_id,source_message_id,company_id,environment,source_payload_hash,application_facts_text,application_facts_hash)
    values($1,$2,$3,'test',$4,$5,$6)`, [assessment, message, company, hash(raw), application, hash(application)])
  await seed(`insert into gridex_received_sources.prodat_response_facets(assessment_id,source_message_id,company_id,environment,source_payload_hash,response_facts_text,response_facts_hash)
    values($1,$2,$3,'test',$4,$5,$6)`, [assessment, message, company, hash(raw), responses, hash(responses)])
  return message
}
/** Den verkliga inkommande vägen: samma funktion som permissionMarketTransition.ts anropar. */
const apply = async (message: string, company = A) => (await asService<{ r: Result }>('select public.ediel_apply_permission_source_v1($1,$2,$3) r', [company, message, ACTOR[company]]))[0].r
async function receive(code: string, permission: Permission, objects: Own[]) {
  const message = await inbound(code, permission, objects)
  return { message, result: await apply(message, permission.company) }
}

/** Z13 som vi sände och nätföretagets Z14 som öppnade tillståndet. */
async function openPermission(input: { mode?: string, ends?: string[], company?: string, request?: (requested: Own[]) => Own[] } = {}): Promise<Permission> {
  const mode = input.mode ?? 'S17', company = input.company ?? A, ends = input.ends ?? [mode === 'S18' ? '202612010000' : '202801010000']
  const permission: Permission = { id: randomUUID(), li: `LI-${++serial}`, company, mode, ends, points: ends.map(() => `7359990000${String(++serial).padStart(8, '0')}`) }
  const requested = permission.points.map((point, i) => ({ point, reason: mode, end: ends[i] }))
  const z13 = await outbound('Z13', permission, input.request?.(requested) ?? requested)
  await seed(`insert into metering_permissions(id,company_id,customer_id,status,source_z13_message_id,outbound_z13_message_id,rff_li_reference,grid_owner_ediel_id) values($1,$2,$3,'z13_sent',$4,$4,$5,$6)`,
    [permission.id, company, CUSTOMER[company], z13, permission.li, DSO])
  for (const point of permission.points) await seed(`insert into metering_points(id,company_id,customer_id,site_id,metering_point_id) values(gen_random_uuid(),$1,$2,$3,$4)`, [company, CUSTOMER[company], id(9), point])
  expect((await receive('Z14', permission, requested.map(own => ({ ...own, status: 'A74' })))).result).toMatchObject({ applied: true, status: 'active' })
  return permission
}
type Ending = { status?: string, endReason?: string, permissionEnd?: string }
/** Nätföretagets avslut. Z15VH har normalt det slutdatum som vi begärde i Z13VH. */
const ends = (permission: Permission, own: Ending | Ending[] = {}, points = permission.points) => receive('Z15', permission, points.map((point, i) => {
  const given = Array.isArray(own) ? own[i] : own, end = permission.ends[permission.points.indexOf(point)], history = permission.mode === 'S18'
  return { point, reason: permission.mode, end, status: given.status ?? 'A75', permissionEnd: given.permissionEnd ?? (history ? end : ENDING), endReason: given.endReason ?? (history ? 'B77' : 'B80') }
}))
const withdraws = (permission: Permission, endReason = 'B80', status = 'A74', points = permission.points) => receive('Z15', permission,
  points.map(point => ({ point, reason: 'Z24', end: permission.ends[permission.points.indexOf(point)], status, permissionEnd: ENDING, endReason })))

const status = async (permission: Permission) => (await query<{ status: string, sites: string[] }>(`select p.status,(select jsonb_agg(s.status order by s.facility_id) from metering_permission_sites s where s.metering_permission_id=p.id) sites from metering_permissions p where p.id=$1`, [permission.id]))[0]
const reviews = (message: string) => query<Review>(`select id,company_id,environment,status,subject_type,subject_key,rule_edition,metering_point_id,input_refs,outcome from ediel_rule_reviews where rule_id='NY.44' and input_refs->>'edielMessageId'=$1 order by (input_refs->>'segmentIndex')::int`, [message])
const alarms = async (message: string) => (await reviews(message)).map(review => review.outcome.result)
/** Underlaget för positiv APERAK: skrivarens eget, beständiga kvitto per anläggning. */
const answerBasis = async (message: string, company = A) => (await query<{ r: unknown[] }>('select gridex_received_sources.committed_permission_effects_v1($1,$2,null) r', [company, message]))[0].r
/** Mottaget, besvarat och stängt som vanligt. Svaret är larmen. */
async function closedWith(permission: Permission, received: { message: string, result: Result }) {
  expect(received.result).toMatchObject({ applied: true, status: 'ended', manifest: permission.points.map(() => ({ status: 'applied' })) })
  expect(await status(permission)).toEqual({ status: 'ended', sites: permission.points.map(() => 'ended') })
  expect(await answerBasis(received.message, permission.company)).toHaveLength(permission.points.length)
  return alarms(received.message)
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  // Seedrader som inte ingår i schemaexporten: revisionsjournalen för tillståndstabellerna.
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid
      join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_correction_process' on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing`)
  await db.exec(`alter role service_role with bypassrls; create sequence public.fixture_lock_waits; grant all on sequence public.fixture_lock_waits to public;
    create or replace function gridex_ediel_transport.accepted_source_basis_v1(p_message public.ediel_messages) returns jsonb language plpgsql as
      -- Flertydigt kvitto kastar bara fel för larmets fråga, så att provet inte beror på hur skrivaren läser andra meddelanden.
      $$ declare v_context text; begin get diagnostics v_context = pg_context;
        if p_message.file_name='busy' and v_context like '%z15_ending_deviation_v1%' then perform nextval('public.fixture_lock_waits'); raise exception using errcode='55P03'; end if;
        if p_message.file_name='ambiguous' and v_context like '%z15_ending_deviation_v1%' then raise exception 'ediel_accepted_projection_ambiguous'; end if;
        return case when p_message.file_name='missing' then null else '{"fixture":"provider journal"}'::jsonb end; end $$;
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
  await runZ15cMigration(db)
  await db.exec(readFileSync(MIGRATION, 'utf8'))
}, 120_000)
afterAll(async () => { await db?.close() })
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-21T09:00:00Z') }) })
afterEach(() => { vi.useRealTimers() })

const COMBINATION = 'z15_unexpected_combination', END_DATE = 'z15_vh_end_date_differs', NO_TERMINATION = 'z15_no_own_termination', NO_NEW_TERMINATION = 'z15_no_new_termination', NOT_CHECKED = 'z15_not_checked',
  REJECTED = 'z15_own_termination_rejected', LATER = 'z15_own_termination_later'

describe('NY.44: väntade och avvikande kombinationer', () => {
  // Alla 20 kombinationer av de koder som ett avslut kan ha. Vid B80 har vi sänt en egen uppsägning.
  const EXPECTED = ['S17 A75 B78', 'S17 A75 B79', 'S17 A75 B80', 'S17 A75 E37', 'S18 A75 B77']
  const all = ['S17', 'S18'].flatMap(mode => ['A74', 'A75'].flatMap(state => ['B77', 'B78', 'B79', 'B80', 'E37'].map(reason => [mode, state, reason] as const)))
  it.each(all)('%s med status %s och orsak %s tas emot och stänger, och larmar bara när den avviker', async (mode, state, reason) => {
    const permission = await openPermission({ mode })
    if (mode === 'S17' && reason === 'B80') await terminate(permission)
    const received = await ends(permission, { status: state, endReason: reason })
    expect(await closedWith(permission, received)).toEqual(EXPECTED.includes(`${mode} ${state} ${reason}`) ? [] : [COMBINATION])
    for (const review of await reviews(received.message)) {
      expect(review.input_refs).toMatchObject({ messageType: mode === 'S17' ? 'Z15V' : 'Z15VH', permissionStatus: state, endReason: reason })
    }
  })
  it('raden säger vad som kom och bär inga kunduppgifter och ingen anläggning i klartext', async () => {
    const permission = await openPermission(), { message } = await ends(permission, { endReason: 'B77' })
    const [point] = await query<{ id: string }>('select id from metering_points where metering_point_id=$1', [permission.points[0]]), rows = await reviews(message)
    expect(rows).toEqual([{ id: expect.any(String), company_id: A, environment: 'test', status: 'action_required', subject_type: 'permission_ending', subject_key: expect.stringMatching(new RegExp(`^${message}:\\d+$`)),
      rule_edition: 'R44.5.6', metering_point_id: point.id, outcome: { result: COMBINATION },
      input_refs: { edielMessageId: message, permissionId: permission.id, segmentIndex: expect.any(Number), caseReference: permission.li, messageType: 'Z15V', permissionStatus: 'A75', endReason: 'B77' } }])
    expect(JSON.stringify(rows)).not.toMatch(new RegExp(`${permission.points[0]}|PERSON-A|PERM-|Testkund`))
  })
  it('ett avslut som gäller först senare larmar också, och tillståndet är öppet till dess', async () => {
    const permission = await openPermission(), { message, result } = await ends(permission, { endReason: 'B77', permissionEnd: '202703010000' })
    expect(result).toMatchObject({ applied: true, status: 'active' })
    expect(await alarms(message)).toEqual([COMBINATION])
  })
})

describe('NY.44: uppsagt (B80) utan egen uppsägning', () => {
  it('utan någon Z18V: stängt som vanligt och ett larm', async () => {
    const permission = await openPermission()
    expect(await closedWith(permission, await ends(permission))).toEqual([NO_TERMINATION])
  })
  it.each(['sent', 'acknowledged'])('en egen Z18V med läget %s: inget larm, även när datumet skiljer', async state => {
    const permission = await openPermission()
    await terminate(permission, permission.points, { status: state })
    expect(await closedWith(permission, await ends(permission, { permissionEnd: '202701210000' }))).toEqual([])
  })
  it.each(['draft', 'prepared', 'queued', 'dispatching', 'failed', 'cancelled'])('en egen Z18V med läget %s är inte skickad: larm', async state => {
    const permission = await openPermission()
    await terminate(permission, permission.points, { status: state })
    expect(await closedWith(permission, await ends(permission))).toEqual([NO_TERMINATION])
  })
  it('en rättad Z18V som inte är kopplad till tillståndet räknas', async () => {
    const permission = await openPermission()
    await terminate(permission, permission.points, { status: 'failed' })
    await terminate(permission, permission.points, { link: undefined })
    expect(await closedWith(permission, await ends(permission))).toEqual([])
  })
  it('den kopplade Z18V räknas även när kunden har slagits ihop med en annan', async () => {
    const permission = await openPermission()
    await terminate(permission, permission.points, { customer: OTHER_CUSTOMER })
    expect(await closedWith(permission, await ends(permission))).toEqual([])
  })
  it('en Z18V för samma kund men ett annat tillstånd räknas inte', async () => {
    const permission = await openPermission(), other = await openPermission()
    await outbound('Z18', other, [{ point: permission.points[0], permissionEnd: ENDING, endReason: 'B80' }])
    expect(await closedWith(permission, await ends(permission))).toEqual([NO_TERMINATION])
  })
  it('en Z18V i driftmiljön räknas inte för ett avslut i testmiljön', async () => {
    const permission = await openPermission()
    await terminate(permission, permission.points, { environment: 'production', link: undefined })
    expect(await closedWith(permission, await ends(permission))).toEqual([NO_TERMINATION])
  })
  it('två anläggningar, egen Z18V för den ena: ett larm, för den andra', async () => {
    const permission = await openPermission({ ends: ['202801010000', '202801010000'] }), [own, other] = permission.points
    await terminate(permission, [own])
    const received = await ends(permission)
    expect(await closedWith(permission, received)).toEqual([NO_TERMINATION])
    const [point] = await query<{ id: string }>('select id from metering_points where metering_point_id=$1', [other])
    expect((await reviews(received.message))[0].metering_point_id).toBe(point.id)
  })
})

describe('NY.44: en uppsägning som inte gäller', () => {
  const NOW = '2027-01-21T09:00:00Z', BEFORE = '2027-01-21T08:00:00Z', AFTER = '2027-01-21T09:00:01Z'
  it('avvisad för den ena av två anläggningar: ett larm, för just den', async () => {
    for (const refused of [0, 1]) {
      const permission = await openPermission({ ends: ['202801010000', '202801010000'] })
      await rejects(await terminate(permission), permission, permission.points[refused])
      const received = await ends(permission)
      expect(await closedWith(permission, received)).toEqual([REJECTED])
      const [point] = await query<{ id: string }>('select id from metering_points where metering_point_id=$1', [permission.points[refused]])
      expect((await reviews(received.message))[0].metering_point_id).toBe(point.id)
    }
  })
  it('helt avvisad: larm för varje anläggning', async () => {
    const permission = await openPermission({ ends: ['202801010000', '202801010000'] })
    await rejects(await terminate(permission), permission)
    expect(await closedWith(permission, await ends(permission))).toEqual([REJECTED, REJECTED])
  })
  it('avvisad utan att anläggningen framgår av kvittot: oklart', async () => {
    const permission = await openPermission(), z18 = await terminate(permission)
    await rejects(z18, permission, permission.points[0])
    await seed(`update gridex_ack_authority.source_correlations set scope_outcomes=$2 where source_message_id=$1`, [z18, JSON.stringify([{ reference: permission.li, outcome: 'negative' }])])
    expect(await closedWith(permission, await ends(permission))).toEqual([NOT_CHECKED])
  })
  it('avvisad och sedan rättad: den rättade gäller och inget larm kommer', async () => {
    const permission = await openPermission()
    await rejects(await terminate(permission, permission.points, { sentAt: BEFORE }), permission, permission.points[0])
    await terminate(permission, permission.points, { link: undefined })
    expect(await closedWith(permission, await ends(permission))).toEqual([])
  })
  it('skickad efter att avslutet kom in räknas inte, samma tid gör det', async () => {
    const late = await openPermission(), same = await openPermission()
    await terminate(late, late.points, { sentAt: AFTER })
    expect(await closedWith(late, await ends(late))).toEqual([LATER])
    await terminate(same, same.points, { sentAt: NOW })
    expect(await closedWith(same, await ends(same))).toEqual([])
  })
  it('saknar avslutet mottagningstid är det oklart, men utan egen uppsägning saknas den fortfarande', async () => {
    const own = await openPermission(), none = await openPermission()
    await terminate(own)
    for (const [permission, expected] of [[own, NOT_CHECKED], [none, NO_TERMINATION]] as const) {
      const message = await inbound('Z15', permission, [{ point: permission.points[0], status: 'A75', permissionEnd: ENDING, endReason: 'B80' }])
      await seed('update ediel_messages set message_received_at=null where id=$1', [message])
      expect(await closedWith(permission, { message, result: await apply(message) })).toEqual([expected])
    }
  })
  it('en nyare oklar Z18V stoppar inte sökningen: en äldre styrkt räcker', async () => {
    const permission = await openPermission()
    await terminate(permission, permission.points, { sentAt: BEFORE })
    await terminate(permission, permission.points, { link: undefined, receipt: 'missing' })
    expect(await closedWith(permission, await ends(permission))).toEqual([])
  })
  it.each<[string, Sent]>([['har läget dispatching trots sändtid', { status: 'dispatching', sentAt: BEFORE }], ['har läget provider_accepted', { status: 'provider_accepted', sentAt: BEFORE }],
    ['har läget failed trots sändtid', { status: 'failed', sentAt: BEFORE }], ['har ändrats efter förseglingen', { altered: true }]])(
    'en Z18V som %s är oklar', async (_name, own) => {
      const permission = await openPermission()
      await terminate(permission, permission.points, own)
      expect(await closedWith(permission, await ends(permission))).toEqual([NOT_CHECKED])
    })
})

describe('NY.44: nytt avslut efter ett återtagande (Z15C)', () => {
  const step = (minutes: number) => at(new Date(Date.parse('2027-01-21T09:00:00Z') + minutes * 60_000).toISOString())
  /** Vår uppsägning, nätföretagets avslut och återtagandet av det. */
  async function withdrawn() {
    const permission = await openPermission()
    await terminate(permission)
    step(1); await ends(permission)
    step(2); expect((await withdraws(permission)).result).toMatchObject({ applied: true })
    step(3)
    return permission
  }
  it('utan ny Z18V: larm som säger att vi inte har sagt upp på nytt', async () => {
    const permission = await withdrawn()
    expect(await closedWith(permission, await ends(permission))).toEqual([NO_NEW_TERMINATION])
  })
  it('med en ny Z18V: inget larm', async () => {
    const permission = await withdrawn()
    await terminate(permission)
    step(4)
    expect(await closedWith(permission, await ends(permission))).toEqual([])
  })
  it('tiden då återtagandet kom in avgör, inte när det behandlades', async () => {
    const permission = await openPermission()
    await terminate(permission)
    step(1); await ends(permission)
    step(2)
    const late = await inbound('Z15', permission, [{ point: permission.points[0], reason: 'Z24', end: permission.ends[0], status: 'A74', permissionEnd: ENDING, endReason: 'B80' }])
    step(3); await terminate(permission)
    step(4); expect(await apply(late)).toMatchObject({ applied: true })
    step(5); expect(await closedWith(permission, await ends(permission))).toEqual([])
  })
  it('ett återtagande som inte kunde genomföras ändrar inget: vår Z18V gäller', async () => {
    const permission = await openPermission()
    await terminate(permission)
    step(1); await ends(permission)
    step(2); expect((await withdraws(permission, 'B80', 'A75')).result).toMatchObject({ applied: false })
    // ES-24: avslutet gäller fortfarande, så ett nytt Z15 ändrar inte det avslutade tillståndet.
    step(3)
    const again = await ends(permission)
    expect(again.result).toMatchObject({ applied: false, manifest: [{ status: 'held', reason: 'z15_permission_already_ended' }] })
    expect(await status(permission)).toEqual({ status: 'ended', sites: permission.points.map(() => 'ended') })
    expect(await alarms(again.message)).toEqual([])
  })
  it('ett återtaget avslut av annat skäl ändrar inte vår uppsägning: svaret på den larmar inte', async () => {
    const permission = await openPermission()
    await terminate(permission)
    step(1); await ends(permission, { endReason: 'E37' })
    step(2); expect((await withdraws(permission, 'E37')).result).toMatchObject({ applied: true })
    step(3); expect(await closedWith(permission, await ends(permission))).toEqual([])
  })
  it('det senaste av flera återtaganden avgör', async () => {
    const permission = await withdrawn()
    await terminate(permission)
    step(4); await ends(permission)
    step(5); expect((await withdraws(permission)).result).toMatchObject({ applied: true })
    step(6); expect(await closedWith(permission, await ends(permission))).toEqual([NO_NEW_TERMINATION])
  })
  it('ett återtagande för en annan anläggning räknas inte', async () => {
    const permission = await openPermission({ ends: ['202801010000', '202801010000'] }), [first, second] = permission.points
    await terminate(permission)
    step(1); await ends(permission)
    step(2); expect((await withdraws(permission, 'B80', 'A74', [first])).result).toMatchObject({ applied: true })
    step(3)
    expect(await alarms((await ends(permission, {}, [second])).message)).toEqual([])
    expect(await alarms((await ends(permission, {}, [first])).message)).toEqual([NO_NEW_TERMINATION])
  })
  it('ett återtagande utan att vi någonsin har sagt upp ger det vanliga larmet', async () => {
    const permission = await openPermission()
    await ends(permission, { endReason: 'E37' })
    step(1); expect((await withdraws(permission, 'E37')).result).toMatchObject({ applied: true, status: 'active' })
    step(2); expect(await closedWith(permission, await ends(permission))).toEqual([NO_TERMINATION])
  })
})

describe('NY.44: slutdatumet i Z15VH', () => {
  it('ett annat slutdatum än i vår Z13VH larmar och visar båda datumen', async () => {
    const permission = await openPermission({ mode: 'S18' }), received = await ends(permission, { permissionEnd: '202611300000' })
    expect(await closedWith(permission, received)).toEqual([END_DATE])
    expect((await reviews(received.message))[0].input_refs).toMatchObject({ messageType: 'Z15VH', permissionStatus: 'A75', endReason: 'B77', endDate: '2026-11-30', requestedEndDate: '2026-12-01' })
  })
  it('varje anläggning jämförs med sitt eget begärda slutdatum', async () => {
    const permission = await openPermission({ mode: 'S18', ends: ['202611010000', '202612010000'] })
    expect(await closedWith(permission, await ends(permission))).toEqual([])
    const swapped = await openPermission({ mode: 'S18', ends: ['202611010000', '202612010000'] })
    expect(await closedWith(swapped, await ends(swapped, [{ permissionEnd: '202612010000' }, { permissionEnd: '202612010000' }]))).toEqual([END_DATE])
  })
  it('en Z13VH utan anläggning gäller alla som nätföretaget godkände', async () => {
    const whole = { mode: 'S18', request: ([own]: Own[]) => [{ ...own, point: '' }] }
    const same = await openPermission(whole), other = await openPermission(whole)
    expect(await closedWith(same, await ends(same))).toEqual([])
    expect(await closedWith(other, await ends(other, { permissionEnd: '202611300000' }))).toEqual([END_DATE])
  })
  it('bara raden med samma ärendereferens i Z13VH jämförs', async () => {
    const permission = await openPermission({ mode: 'S18', request: ([own]) => [own, { ...own, li: 'LI-ANNAN', end: '202611300000', point: '' }] })
    expect(await closedWith(permission, await ends(permission))).toEqual([])
  })
  it('avviker både orsaken och datumet blir det ett larm, om kombinationen', async () => {
    const permission = await openPermission({ mode: 'S18' })
    expect(await closedWith(permission, await ends(permission, { endReason: 'B78', permissionEnd: '202611300000' }))).toEqual([COMBINATION])
  })
  it('slutdatumet i ett vanligt avslut (Z15V) jämförs inte', async () => {
    const permission = await openPermission()
    expect(await closedWith(permission, await ends(permission, { endReason: 'B78', permissionEnd: '202701050000' }))).toEqual([])
  })
})

describe('larmet stoppar aldrig mottagningen', () => {
  it.each<[string, Sent]>([['flertydigt', { receipt: 'ambiguous' }], ['saknat', { receipt: 'missing' }], ['läsbart men meddelandet är rensat', { purged: true }]])(
    'är kvittot på vår sändning %s tas avslutet emot och en handläggare får kontrollera', async (_name, own) => {
      const permission = await openPermission()
      await terminate(permission, permission.points, own)
      expect(await closedWith(permission, await ends(permission))).toEqual([NOT_CHECKED])
      await seed(`delete from ediel_messages where message_code='Z18' and company_id=$1`, [A])
    })
  it('är vår Z18V låst av någon annan väntar kontrollen en gång per meddelande, och alla anläggningar larmar', async () => {
    const permission = await openPermission({ ends: ['202801010000', '202801010000'] })
    await terminate(permission, permission.points, { receipt: 'busy' })
    await terminate(permission, permission.points, { receipt: 'busy', link: undefined })
    const received = await ends(permission)
    expect(await closedWith(permission, received)).toEqual([NOT_CHECKED, NOT_CHECKED])
    expect(await query(`select last_value::int n, is_called called from public.fixture_lock_waits`)).toEqual([{ n: 1, called: true }])
    expect(JSON.stringify(await reviews(received.message))).not.toContain('busy')
  })
  it('begärde vi inget slutdatum finns inget att jämföra med, och en handläggare får kontrollera', async () => {
    const permission = await openPermission({ mode: 'S18', ends: [''] })
    expect(await closedWith(permission, await ends(permission, { permissionEnd: '202612010000' }))).toEqual([NOT_CHECKED])
  })
  it('går kontrollen inte att göra tas avslutet emot och en handläggare får kontrollera', async () => {
    const [{ definition }] = await query<{ definition: string }>(`select pg_get_functiondef('gridex_received_sources.z15_ending_deviation_v1(public.ediel_messages,uuid,jsonb,boolean)'::regprocedure) definition`)
    await db.exec(`create or replace function gridex_received_sources.z15_ending_deviation_v1(p_message public.ediel_messages, p_permission_id uuid, p_own jsonb, p_busy boolean default false) returns jsonb language plpgsql as $$ begin raise exception 'ovantat_fel'; end $$`)
    try {
      const permission = await openPermission()
      expect(await closedWith(permission, await ends(permission))).toEqual([NOT_CHECKED])
    } finally { await db.exec(definition) }
  })
  it('går larmet inte att spara tas avslutet ändå emot', async () => {
    const record = 'public.gridex_ediel_rule_review_record_v1(uuid,uuid,jsonb)'
    const [{ definition }] = await query<{ definition: string }>('select pg_get_functiondef($1::regprocedure) definition', [record])
    await db.exec(`create or replace function public.gridex_ediel_rule_review_record_v1(p_company_id uuid, p_actor_user_id uuid, p_review jsonb) returns jsonb language plpgsql as $$ begin raise exception 'ediel_rule_review_invalid'; end $$`)
    try {
      const permission = await openPermission()
      expect(await closedWith(permission, await ends(permission))).toEqual([])
    } finally { await db.exec(definition) }
    const after = await openPermission()
    expect(await closedWith(after, await ends(after))).toEqual([NO_TERMINATION])
  })
  it('ett avslut som inte stänger något larmar inte här', async () => {
    const permission = await openPermission(), { message, result } = await receive('Z15', permission, [{ point: '735999000099999999', status: 'A75', permissionEnd: ENDING, endReason: 'B80' }])
    expect(result).toMatchObject({ applied: false, manifest: [{ status: 'held' }] })
    expect((await status(permission)).status).toBe('active')
    expect(await reviews(message)).toEqual([])
  })
})

describe('omtag och bolag', () => {
  it('samma meddelande två gånger ger ett larm, och ett avgjort öppnas inte igen', async () => {
    const permission = await openPermission(), { message } = await ends(permission), [review] = await reviews(message)
    await asService('select public.gridex_ediel_rule_review_act_v1($1,$2,$3,$4,$5)', [A, ACTOR_A, review.id, 'resolve', { note: 'Nätföretaget sade upp av misstag.', reference: 'besked-1' }])
    expect(await apply(message)).toMatchObject({ applied: true, idempotent: true })
    expect(await reviews(message)).toMatchObject([{ id: review.id, status: 'resolved' }])
  })
  it('raden pekar på bolagets egen mätpunkt även när ett annat bolag har samma anläggning', async () => {
    const permission = await openPermission()
    await seed('insert into metering_points(id,company_id,customer_id,site_id,metering_point_id) values(gen_random_uuid(),$1,$2,$3,$4)', [B, CUSTOMER_B, id(9), permission.points[0]])
    const [point] = await query<{ id: string }>('select id from metering_points where company_id=$1 and metering_point_id=$2', [A, permission.points[0]])
    expect((await reviews((await ends(permission)).message))[0].metering_point_id).toBe(point.id)
  })
  it('ett annat bolags Z18V tar inte bort larmet, och larmet hamnar bara i rätt bolag', async () => {
    const permission = await openPermission(), foreign: Permission = { ...permission, company: B }
    await terminate(foreign, foreign.points, { link: undefined })
    // Även om den har vår kund angiven är den inte vår.
    await terminate(foreign, foreign.points, { link: undefined, customer: CUSTOMER_A })
    const received = await ends(permission)
    expect(await closedWith(permission, received)).toEqual([NO_TERMINATION])
    expect((await reviews(received.message)).map(review => review.company_id)).toEqual([A])
    const own = await openPermission({ company: B })
    expect(await closedWith(own, await ends(own))).toEqual([NO_TERMINATION])
    expect(await query('select count(*)::int n from ediel_rule_reviews r join ediel_messages m on m.id::text=r.input_refs->>\'edielMessageId\' where r.company_id<>m.company_id')).toEqual([{ n: 0 }])
  })
})

describe('larmtexterna', () => {
  it('finns för varje larm, är sanna för den enskilda anläggningen och säger vad handläggaren ska göra', () => {
    const texts = Object.fromEntries(Object.entries(RULE_REVIEW_RESULTS).filter(([code]) => code.startsWith('z15_')))
    expect(Object.keys(texts).sort()).toEqual([COMBINATION, END_DATE, NO_TERMINATION, NO_NEW_TERMINATION, NOT_CHECKED, REJECTED, LATER].sort())
    for (const [code, text] of Object.entries(texts)) {
      expect(text, code).toMatch(/för anläggningen/)
      // Avslutet kan gälla först senare, så texten säger att det är registrerat, inte att det är stängt.
      expect(text, code).toMatch(/Avslutet är registrerat/)
      expect(text, code).not.toMatch(/är stängt|är avslutat|tillståndet gäller inte/i)
      expect(text, code).toMatch(/\b(Kontrollera|Fråga)\b/)
    }
    // En Z18V kan ha lämnat oss utan att det är styrkt, och en äldre kan finnas.
    expect(texts[NO_TERMINATION]).toMatch(/registrerad som skickad/)
    expect(texts[NO_NEW_TERMINATION]).toMatch(/före återtagandet/)
  })
})

describe('migreringen', () => {
  it('ingen klientroll får köra de nya funktionerna', async () => {
    const own = `n.nspname='gridex_received_sources' and p.proname in ('z15_ending_deviation_v1','z15_ending_review_v1')`
    expect(await query(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join (values('anon'),('authenticated'),('service_role')) r(rolname) where ${own} and has_function_privilege(r.rolname,p.oid,'execute')`)).toEqual([])
    expect(await query(`select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where ${own} and p.prosecdef and p.proconfig::text like '%search_path=pg_catalog%' and p.proconfig::text like '%lock_timeout=2s%'`)).toEqual([{ n: 2 }])
  })
  it('larmar inte för avslut som redan är mottagna, och kan köras igen', async () => {
    await db.exec('drop trigger z15_ending_review_tg on gridex_received_sources.permission_partition_receipts')
    const old = await openPermission(), { message } = await ends(old)
    await db.exec(readFileSync(MIGRATION, 'utf8'))
    await db.exec(readFileSync(MIGRATION, 'utf8'))
    expect(await reviews(message)).toEqual([])
    const fresh = await openPermission()
    expect(await closedWith(fresh, await ends(fresh))).toEqual([NO_TERMINATION])
  })
})
