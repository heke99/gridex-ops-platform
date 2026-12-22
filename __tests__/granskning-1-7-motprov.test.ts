// Oberoende motprov. Bara syntetiska uppgifter.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { RULE_REVIEW_LABELS, RULE_REVIEW_RESULTS } from '@/lib/ediel/reviews/ruleReviewText'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION = 'supabase/migrations/20261226200000_ediel_z15c_keep_closed_permission.sql'
const id = (n: number) => `d1700000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), ACTOR_A = id(3), ACTOR_B = id(4), READER = id(5), READER_COMPANY = id(6), CUSTOMER_A = id(7), CUSTOMER_B = id(8)
const ESCO: Record<string, string> = { [A]: '12345', [B]: '67890' }
const ACTOR: Record<string, string> = { [A]: ACTOR_A, [B]: ACTOR_B }
const CUSTOMER: Record<string, string> = { [A]: CUSTOMER_A, [B]: CUSTOMER_B }
const DSO = '54321', PRODUCT = '8716867000030'
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

type Own = { point: string, start?: string, end?: string | null, status?: string, reason?: string, permissionEnd?: string, endReason?: string }
type Permission = { id: string, li: string, company: string, mode: string, points: string[], end: string | null }
type Result = { applied: boolean, idempotent?: boolean, permissionId: string | null, status: string | null, reason: string | null, manifest?: { status: string, reason?: string | null, permissionId?: string }[] }
type State = { status: string, data_erase_at: Date | null, data_erased_at: Date | null, approved_end_at: Date | null, market_state_version: number
  sites: { facility_id: string, status: string, end_at: string | null, permission_end_at: string | null }[] }
type Review = { company_id: string, environment: string, status: string, subject_key: string, metering_point_id: string | null, input_refs: Record<string, unknown>, outcome: { result: string } }

// Under hög last tar ett prov längre än standardgränsen på 5 sekunder. Ett avbrutet prov fortsätter
// i bakgrunden mot samma databas och stör nästa, så gränsen är väl tilltagen.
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
      `LIN+${i + 1}++${own.point}:::9`, `RFF+LI:${li}`, 'RFF+Z05:TES', `RFF+Z09:PERM-${own.point.slice(-5)}`, 'NAD+UD+PERSON-A:SE1:260', 'CCI++Z13', `CAV+${own.reason ?? 'S17'}`,
      ...(own.status ? ['CCI++Z23', `CAV+${own.status}`] : []), `DTM+90:${own.start ?? '202601010000'}:203`, ...(own.end === null ? [] : [`DTM+91:${own.end ?? '202801010000'}:203`]),
      ...(own.permissionEnd ? [`DTM+164:${own.permissionEnd}:203`] : []), ...(own.endReason ? ['CCI++Z25', `CAV+${own.endReason}`] : []), 'CCI++Z14', `CAV+::::${PRODUCT}`]), 'UNT', 'UNZ+1+I']
  segments[segments.length - 2] = `UNT+${segments.length - 2}+M`
  return `${segments.join("'")}'`
}

async function outbound(code: string, permission: Pick<Permission, 'li' | 'company'>, objects: Own[], status = 'sent') {
  const message = randomUUID(), raw = wire(code, permission.li, permission.company, objects)
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,message_sent_at,immutable_rendered_at,immutable_payload_hash,customer_id)
    values($1,$2,'test','outbound','PRODAT',$3,$4,$5,now(),now(),$6,$7)`, [message, permission.company, code, raw, status, hash(raw), CUSTOMER[permission.company]])
  return message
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
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,customer_id) values($1,$2,'test','inbound','PRODAT',$3,$4,'received',$5)`,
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
async function openPermission(input: { mode?: string, points?: number, end?: string | null, company?: string } = {}): Promise<Permission> {
  const mode = input.mode ?? 'S17', company = input.company ?? A, end = input.end === undefined ? '202801010000' : input.end
  const permission: Permission = { id: randomUUID(), li: `LI-${++serial}`, company, mode, end, points: Array.from({ length: input.points ?? 1 }, () => `7359990000${String(++serial).padStart(8, '0')}`) }
  const requested = permission.points.map(point => ({ point, reason: mode, end }))
  const z13 = await outbound('Z13', permission, requested)
  await seed(`insert into metering_permissions(id,company_id,customer_id,status,source_z13_message_id,outbound_z13_message_id,rff_li_reference,grid_owner_ediel_id) values($1,$2,$3,'z13_sent',$4,$4,$5,$6)`,
    [permission.id, company, CUSTOMER[company], z13, permission.li, DSO])
  for (const point of permission.points) await seed(`insert into metering_points(id,company_id,customer_id,site_id,metering_point_id) values(gen_random_uuid(),$1,$2,$3,$4)`, [company, CUSTOMER[company], id(9), point])
  expect((await receive('Z14', permission, requested.map(own => ({ ...own, status: 'A74' })))).result).toMatchObject({ applied: true, status: 'active' })
  return permission
}
const ENDING = '202701200000'
const ends = (permission: Permission, points = permission.points, permissionEnd = ENDING, endReason = 'E37') => receive('Z15', permission,
  points.map(point => ({ point, reason: permission.mode, end: permission.end, status: 'A75', permissionEnd, endReason })))
const withdraws = (permission: Permission, points = permission.points, permissionEnd = ENDING, endReason = 'E37', status = 'A74') => receive('Z15', permission,
  points.map(point => ({ point, reason: 'Z24', end: permission.end, status, permissionEnd, endReason })))

async function state(permission: Permission): Promise<State> {
  const [row] = await query<State>(`select p.status,p.data_erase_at,p.data_erased_at,p.approved_end_at,p.market_state_version::int market_state_version,
    (select jsonb_agg(jsonb_build_object('facility_id',s.facility_id,'status',s.status,'end_at',s.end_at,'permission_end_at',s.permission_end_at) order by s.facility_id)
      from metering_permission_sites s where s.metering_permission_id=p.id) sites from metering_permissions p where p.id=$1`, [permission.id])
  return row
}
const reviews = (message: string) => query<Review>(`select company_id,environment,status,subject_key,metering_point_id,input_refs,outcome from ediel_rule_reviews where rule_id='NY.44' and input_refs->>'edielMessageId'=$1 order by subject_key`, [message])
/** Underlaget för positiv APERAK: skrivarens eget, beständiga kvitto per anläggning. */
const answerBasis = async (message: string, company = A) => (await query<{ r: unknown[] }>('select gridex_received_sources.committed_permission_effects_v1($1,$2,null) r', [company, message]))[0].r

/** Ett uppdrag hos oss. Uppdragets anläggningar, dess läge och medgivandet väljs var för sig:
 *  nätföretaget kan ha godkänt fler anläggningar än uppdraget nämner. */
async function consent(permission: Permission, points = permission.points, own: { assigned?: string[], status?: string, grant?: string | null } = {}) {
  const assignment = randomUUID(), link = randomUUID(), grant = randomUUID()
  await seed(`insert into ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,actor_profile_id,customer_id,dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,data_start,valid_from,status,scope_basis_version)
    values($1,$2,$3,$4,$5,$6,$7,'test',$8,'analys',$9,$10,array['quantity'],'2026-01-01Z','2026-01-01Z',$11,1)`,
  [assignment, permission.company, READER_COMPANY, randomUUID(), randomUUID(), CUSTOMER[permission.company], randomUUID(), permission.mode === 'S18' ? 'VH' : 'V', own.assigned ?? permission.points, [PRODUCT], own.status ?? 'active'])
  await seed('insert into ediel_assignment_permission_links(id,company_id,assignment_id,permission_id) values($1,$2,$3,$4)', [link, permission.company, assignment, permission.id])
  if (own.grant !== null) await seed(`insert into ediel_data_access_grants(id,company_id,beneficiary_company_id,assignment_id,permission_link_id,object_ids,product_ids,fields,purpose,data_start,valid_from,status)
    values($1,$2,$3,$4,$5,$6,$7,array['quantity'],'analys','2026-01-01Z','2026-01-01Z',$8)`, [grant, permission.company, READER_COMPANY, assignment, link, points, [PRODUCT], own.grant ?? 'active'])
  return { assignment, link, grant }
}
/** Uppsägning av uppdraget: det verkliga kommandot. */
const endAssignment = async (permission: Permission, given: { assignment: string }, status = 'market_termination_required') => {
  const [{ r }] = await query<{ r: { status: string } }>(`select gridex_service_administration.coordinate_before_manual_resolution_v1($1,$2,$3,(select version from ediel_service_assignments where id=$2),'end_assignment') r`,
    [permission.company, given.assignment, ACTOR[permission.company]])
  expect(r.status).toBe(status)
}
/** Styrkt grund för uppsägningen hos oss, t.ex. B79 när kunden har återkallat. */
const terminationEvidence = (given: { assignment: string }, reason: string, own: { status?: string, version?: number, at?: string } = {}) => seed(`insert into ediel_service_evidence(company_id,assignment_id,kind,source_reference,source_sha256,source_version,valid_from,status,approved_by,approved_at,approved_assignment_version,permission_termination_reason,permission_termination_at)
  values($1,$2,'service_contract','uppsagning',$3,'1','2026-01-01Z',$6,$4,now(),$7,$5,$8)`, [A, given.assignment, hash('uppsagning'), ACTOR_A, reason, own.status ?? 'verified', own.version ?? 1, own.at ?? new Date().toISOString()])
/** Kunden återkallar hos oss: det verkliga kommandot från administrationen. */
const revoke = async (permission: Permission, given: { assignment: string, grant: string }) => {
  const [{ v }] = await query<{ v: { a: number, g: number } }>(`select jsonb_build_object('a',(select version from ediel_service_assignments where id=$1),'g',(select version from ediel_data_access_grants where id=$2)) v`, [given.assignment, given.grant])
  const [{ r }] = await asService<{ r: { status: string } }>('select public.ediel_service_administration_command_v1($1,$2,$3) r', [permission.company, ACTOR[permission.company],
    { action: 'revoke_grant', commandId: randomUUID(), assignmentId: given.assignment, expectedVersion: v.a, grantId: given.grant, expectedGrantVersion: v.g, fields: {} }])
  expect(r.status).toBe('revoked')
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
  await seed(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [[ACTOR_A, ACTOR_B, READER]])
  await seed(`insert into user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [[ACTOR_A, ACTOR_B, READER]])
  await seed(`insert into companies(id,name,status) values($1,'ALFA','active'),($2,'BETA','active'),($3,'LASARE','active')`, [A, B, READER_COMPANY])
  await seed(`insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values($1,$2,'member','active',true,now()),($3,$4,'member','active',true,now()),($5,$6,'member','active',true,now())`,
    [A, ACTOR_A, B, ACTOR_B, READER_COMPANY, READER])
  await seed(`insert into permissions(key,name,is_active) values('metering.write','metering.write',true),('metering.read','metering.read',true) on conflict do nothing`)
  await seed(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select m.u,m.c,p.id,p.key,'allow','active',true
    from (values($1::uuid,$2::uuid,'metering.write'),($3,$4,'metering.write'),($5,$6,'metering.read')) m(u,c,k) join permissions p on p.key=m.k`, [ACTOR_A, A, ACTOR_B, B, READER, READER_COMPANY])
  await seed(`insert into customers(id,company_id,customer_type,status,customer_number,full_name) values($1,$2,'private','active','K-1','Testkund A'),($3,$4,'private','active','K-2','Testkund B')`, [CUSTOMER_A, A, CUSTOMER_B, B])
  await db.exec(readFileSync(MIGRATION, 'utf8'))
}, 120_000)
afterAll(async () => { await db?.close() })
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-21T09:00:00Z') }) })
afterEach(() => { vi.useRealTimers() })

const OTHER = ['735999000099999999']
/** Z13 utan angiven anläggning. Nätföretaget godkänner kundens anläggningar. */
async function openUnspecified(points: number): Promise<Permission> {
  const end = '202801010000', p: Permission = { id: randomUUID(), li: `LI-${++serial}`, company: A, mode: 'S17', end, points: Array.from({ length: points }, () => `7359990000${String(++serial).padStart(8, '0')}`) }
  const message = randomUUID(), raw = wire('Z13', p.li, A, [{ point: 'X', end }]).replace('LIN+1++X:::9', 'LIN+1').replace(/RFF\+Z09:PERM-X'/, '')
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,message_sent_at,immutable_rendered_at,immutable_payload_hash,customer_id)
    values($1,$2,'test','outbound','PRODAT','Z13',$3,'sent',now(),now(),$4,$5)`, [message, A, raw, hash(raw), CUSTOMER_A])
  await seed(`insert into metering_permissions(id,company_id,customer_id,status,source_z13_message_id,outbound_z13_message_id,rff_li_reference,grid_owner_ediel_id) values($1,$2,$3,'z13_sent',$4,$4,$5,$6)`, [p.id, A, CUSTOMER_A, message, p.li, DSO])
  for (const point of p.points) await seed(`insert into metering_points(id,company_id,customer_id,site_id,metering_point_id) values(gen_random_uuid(),$1,$2,$3,$4)`, [A, CUSTOMER_A, id(9), point])
  expect((await receive('Z14', p, p.points.map(point => ({ point, end, status: 'A74' })))).result).toMatchObject({ applied: true, status: 'active' })
  return p
}
const outcome = async (p: Permission, message: string) => [(await state(p)).status, (await state(p)).sites.map(s => s.status), (await reviews(message)).map(r => r.outcome.result)]
const addValue = (p: Permission, at: string) => seed(`insert into metering_values(metering_point_id,company_id,customer_id,permission_id,read_at,value_kwh) select id,$1,customer_id,$2,$4,1 from metering_points where metering_point_id=$3`, [p.company, p.id, p.points[0], at])
const values = async (p: Permission) => (await query<{ n: number }>('select count(*)::int n from metering_values where permission_id=$1', [p.id]))[0].n
const purge = () => query('select public.gridex_purge_permission_data_v1($1,$2,false)', [A, ACTOR_A])

describe('ska hålla', () => {
  it('H1 blockeraren: Z13 utan anläggning, två godkända, en i uppdraget, avslutat med B79', async () => {
    const p = await openUnspecified(2), given = await consent(p, [p.points[0]], { assigned: [p.points[0]] })
    await terminationEvidence(given, 'B79'); await endAssignment(p, given); await ends(p)
    const before = await state(p), { message } = await withdraws(p)
    expect(await outcome(p, message)).toEqual(['ended', ['ended', 'ended'], ['z15c_consent_revoked', 'z15c_consent_revoked']])
    expect((await state(p)).data_erase_at).toEqual(before.data_erase_at)
  })
  it('H2 blockeraren: enda godkända anläggningen står inte i uppdraget', async () => {
    const p = await openUnspecified(1), given = await consent(p, OTHER, { assigned: OTHER })
    await endAssignment(p, given); await ends(p)
    const { message } = await withdraws(p)
    expect(await outcome(p, message)).toEqual(['ended', ['ended'], ['z15c_service_ended']])
  })
  it('H3 ett återkallat och ett gällande uppdrag med medgivande för anläggningen: öppnas', async () => {
    const p = await openPermission(); await consent(p); await endAssignment(p, await consent(p), 'assignment_ended'); await ends(p)
    const { message } = await withdraws(p)
    expect(await outcome(p, message)).toEqual(['active', ['approved'], []])
  })
  it('H4 två medgivanden i samma uppdrag för var sin anläggning: bara den återkallade stängs', async () => {
    const p = await openPermission({ points: 2 }), given = await consent(p, [p.points[0]])
    await seed(`insert into ediel_data_access_grants(id,company_id,beneficiary_company_id,assignment_id,permission_link_id,object_ids,product_ids,fields,purpose,data_start,valid_from,status)
      values(gen_random_uuid(),$1,$2,$3,$4,$5,$6,array['quantity'],'analys','2026-01-01Z','2026-01-01Z','active')`, [A, READER_COMPANY, given.assignment, given.link, [p.points[1]], [PRODUCT]])
    await revoke(p, given); await ends(p)
    const { message } = await withdraws(p)
    expect(await outcome(p, message)).toEqual(['active', ['ended', 'approved'], ['z15c_consent_revoked']])
  })
  it('H5 avvikande orsak öppnar och larmar, avvikande datum öppnar inte och larmar, i samma meddelande', async () => {
    const p = await openPermission({ points: 2 }), [a, b] = p.points
    await ends(p, p.points, ENDING, 'B79')
    const own = (point: string, permissionEnd: string) => ({ point, reason: 'Z24', end: p.end, status: 'A74', permissionEnd, endReason: 'E37' })
    const { message } = await receive('Z15', p, [own(a, ENDING), own(b, '202701210000')])
    expect(await outcome(p, message)).toEqual(['active', ['approved', 'ended'], expect.arrayContaining(['z15c_end_reason_differs', 'z15c_end_date_differs'])])
  })
  it('H6 VH med en återkallad av två', async () => {
    const p = await openPermission({ mode: 'S18', end: '202612010000', points: 2 })
    await consent(p, [p.points[0]]); await revoke(p, await consent(p, [p.points[1]])); await ends(p, p.points, ENDING, 'B77')
    const { message } = await withdraws(p, p.points, ENDING, 'B77')
    expect(await outcome(p, message)).toEqual(['active', ['approved', 'ended'], ['z15c_consent_revoked']])
    expect(await query('select count(*)::int n from gridex_vh_history.restorations where permission_id=$1', [p.id])).toEqual([{ n: 1 }])
  })
  it('H7 ett annat bolags uppdrag påverkar inte', async () => {
    const p = await openPermission(), foreign = await openPermission({ company: B }), given = await consent(foreign, p.points, { assigned: p.points })
    await seed(`update ediel_data_access_grants set status='revoked',revoked_at=now() where id=$1`, [given.grant]); await ends(p)
    const { message } = await withdraws(p)
    expect(await outcome(p, message)).toEqual(['active', ['approved'], []])
  })
})
/** Visar det faktiska utfallet. Provet faller med avsikt så att utfallet syns i rapporten. */
const show = (...parts: unknown[]) => { throw new Error(`UTFALL ${JSON.stringify(parts)}`) }
describe('utfall att bedöma', () => {
  it('U1 återkallat medgivande i ett uppdrag, ett annat gällande uppdrag nämner anläggningen men har medgivandet vilande', async () => {
    const p = await openPermission(); await consent(p, p.points, { grant: 'held' }); await revoke(p, await consent(p)); await ends(p)
    const { message } = await withdraws(p); show(await outcome(p, message))
  })
  it('U2 vilande uppdrag nämner anläggningen, det andra uppdraget är avslutat med B79 och nämner den inte', async () => {
    const p = await openPermission(); await consent(p, p.points, { status: 'held', grant: null })
    const given = await consent(p, OTHER, { assigned: OTHER }); await terminationEvidence(given, 'B79'); await endAssignment(p, given); await ends(p)
    const { message } = await withdraws(p); show(await outcome(p, message))
  })
  it('U3 vilande uppdrag med aktivt medgivande, det andra uppdraget nämner anläggningen och är avslutat', async () => {
    const p = await openPermission(); await consent(p, p.points, { status: 'held' })
    const given = await consent(p, p.points, { grant: null }); await endAssignment(p, given); await ends(p)
    const { message } = await withdraws(p); show(await outcome(p, message))
  })
  it('U4 samma uppdrag: medgivandet för den ena återkallat, den andra har bara ett vilande medgivande', async () => {
    const p = await openPermission({ points: 2 }), given = await consent(p, [p.points[0]]); await revoke(p, given)
    await seed(`insert into ediel_data_access_grants(id,company_id,beneficiary_company_id,assignment_id,permission_link_id,object_ids,product_ids,fields,purpose,data_start,valid_from,status)
      values(gen_random_uuid(),$1,$2,$3,$4,$5,$6,array['quantity'],'analys','2026-01-01Z','2026-01-01Z','held')`, [A, READER_COMPANY, given.assignment, given.link, [p.points[1]], [PRODUCT]])
    await ends(p); const { message } = await withdraws(p); show(await outcome(p, message))
  })
  it('U5 för tidig radering natten efter det nya avslutet, sedan ett sent värde: raderas det någonsin', async () => {
    const p = await openPermission(); await ends(p); const stale = (await state(p)).data_erase_at!
    at('2027-01-22T09:00:00Z'); const { message } = await withdraws(p)
    await seed('update metering_permissions set data_erase_at=$1 where id=$2', [stale, p.id])
    await seed(`update gridex_received_sources.permission_effect_receipts set resulting_state=resulting_state||jsonb_build_object('data_erase_at',$1::timestamptz) where source_message_id=$2`, [stale, message])
    at('2027-03-10T09:00:00Z'); await addValue(p, '2027-03-01Z'); await ends(p, p.points, '202703100000')
    at('2027-03-11T02:00:00Z'); await purge(); const first = [await values(p), (await state(p)).data_erased_at]
    at('2027-03-12T09:00:00Z'); await db.exec(readFileSync(MIGRATION, 'utf8')); const repaired = await state(p); await addValue(p, '2027-03-09Z')
    at('2027-05-01T02:00:00Z'); await purge(); show('efter första raderingen', first, 'rättad', repaired.data_erase_at, repaired.data_erased_at, 'värden kvar 1 maj', await values(p))
  })
  it('U6 avtalad tid som sattes medan tillståndet var stängt', async () => {
    const p = await openPermission(); await ends(p); await seed(`update metering_permissions set data_erase_at='2027-09-01Z' where id=$1`, [p.id])
    await withdraws(p); show((await state(p)).status, (await state(p)).data_erase_at)
  })
  it('U7 gällande uppdrag för två anläggningar, bara den ena har ett medgivande och det har gått ut', async () => {
    const p = await openPermission({ points: 2 }), given = await consent(p, [p.points[0]])
    await seed(`update ediel_data_access_grants set status='expired' where id=$1`, [given.grant]); await ends(p)
    const { message } = await withdraws(p); show(await outcome(p, message))
  })
  it('U8 återkallat medgivande i ett uppdrag, ett annat gällande uppdrag nämner anläggningen men saknar medgivande', async () => {
    const p = await openPermission(); await consent(p, p.points, { grant: null }); await revoke(p, await consent(p)); await ends(p)
    const { message } = await withdraws(p); show(await outcome(p, message))
  })
})
