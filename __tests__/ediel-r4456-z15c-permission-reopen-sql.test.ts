// r4456: NY.42, NY.44, R5.15
// Z15C återtar ett avslut. Hela kedjan körs mot databasens egna funktioner i PGlite med hela
// exportschemat: läsaren av originalet, skrivaren, liggarna, triggrarna och gallringen är
// verkliga. Bara tre portar mot andra ägare är fixturer: transportjournalens kvitto, godkännandet
// av ansökan och mottagarens juridiska sammanhang (i läsprovet även källans roll). Påhittade
// parter, inget sänds.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { RULE_REVIEW_LABELS, RULE_REVIEW_RESULTS } from '@/lib/ediel/reviews/ruleReviewText'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { runZ15cMigration } from './helpers/z15cMigration'

const id = (n: number) => `d1700000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), ACTOR_A = id(3), ACTOR_B = id(4), READER = id(5), READER_COMPANY = id(6), CUSTOMER_A = id(7), CUSTOMER_B = id(8)
const ESCO: Record<string, string> = { [A]: '12345', [B]: '67890' }
const ACTOR: Record<string, string> = { [A]: ACTOR_A, [B]: ACTOR_B }
const CUSTOMER: Record<string, string> = { [A]: CUSTOMER_A, [B]: CUSTOMER_B }
const DSO = '54321', PRODUCT = '8716867000030'
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

type Own = { point: string, start?: string, end?: string | null, status?: string, reason?: string, permissionEnd?: string, endReason?: string, permissionId?: string }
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
      `LIN+${i + 1}++${own.point}:::9`, `RFF+LI:${li}`, 'RFF+Z05:TES', `RFF+Z09:${own.permissionId ?? `PERM-${own.point.slice(-5)}`}`, 'NAD+UD+PERSON-A:SE1:260', 'CCI++Z13', `CAV+${own.reason ?? 'S17'}`,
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
async function openPermission(input: { mode?: string, points?: number, end?: string | null, company?: string, answered?: false } = {}): Promise<Permission> {
  const mode = input.mode ?? 'S17', company = input.company ?? A, end = input.end === undefined ? '202801010000' : input.end
  const permission: Permission = { id: randomUUID(), li: `LI-${++serial}`, company, mode, end, points: Array.from({ length: input.points ?? 1 }, () => `7359990000${String(++serial).padStart(8, '0')}`) }
  const requested = permission.points.map(point => ({ point, reason: mode, end }))
  const z13 = await outbound('Z13', permission, requested)
  await seed(`insert into metering_permissions(id,company_id,customer_id,status,source_z13_message_id,outbound_z13_message_id,rff_li_reference,grid_owner_ediel_id) values($1,$2,$3,'z13_sent',$4,$4,$5,$6)`,
    [permission.id, company, CUSTOMER[company], z13, permission.li, DSO])
  for (const point of permission.points) await seed(`insert into metering_points(id,company_id,customer_id,site_id,metering_point_id) values(gen_random_uuid(),$1,$2,$3,$4)`, [company, CUSTOMER[company], id(9), point])
  if (input.answered === false) return permission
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
  // Schemat före 20261227700000, som tar bort 30-dagarstiden. Provet gäller även när exporten har gjorts om.
  db = await createFullCanonicalDatabase('5a472867be')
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
  await runZ15cMigration(db)
}, 120_000)
afterAll(async () => { await db?.close() })
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-21T09:00:00Z') }) })
afterEach(() => { vi.useRealTimers() })

describe('NY.44: Z15C återtar avslutet', () => {
  it('öppnar tillståndet igen med samma datum som före avslutet och tar bort raderingstiden', async () => {
    const permission = await openPermission(), before = await state(permission)
    await consent(permission)
    expect((await ends(permission)).result).toMatchObject({ applied: true, status: 'ended' })
    const closed = await state(permission)
    expect(closed).toMatchObject({ status: 'ended', sites: [{ status: 'ended' }] })
    expect(closed.data_erase_at).not.toBeNull()
    const { message, result } = await withdraws(permission)
    expect(result).toMatchObject({ applied: true, status: 'active', manifest: [{ status: 'applied' }] })
    const after = await state(permission)
    expect(after).toEqual({ ...before, market_state_version: before.market_state_version + 2 })
    expect(after.data_erase_at).toBeNull()
    expect(await answerBasis(message)).toHaveLength(1)
    expect(await reviews(message)).toEqual([])
  })
  it('öppnar även ett tillstånd utan kopplat medgivande och utan slutdatum', async () => {
    const permission = await openPermission({ end: null })
    await ends(permission)
    expect((await withdraws(permission)).result).toMatchObject({ applied: true, status: 'active' })
    expect(await state(permission)).toMatchObject({ status: 'active', data_erase_at: null, sites: [{ status: 'approved', end_at: null, permission_end_at: null }] })
  })
})

/** Mottaget och besvarat som vanligt, tillståndet oförändrat stängt och ett larm till en handläggare. */
async function expectStaysClosed(permission: Permission, reason: string) {
  const closed = await state(permission)
  expect(closed.status).toBe('ended')
  const { message, result } = await withdraws(permission)
  expect(result).toMatchObject({ applied: true, status: 'ended', manifest: [{ status: 'applied', permissionId: permission.id }] })
  expect(await state(permission)).toEqual({ ...closed, market_state_version: closed.market_state_version + 1 })
  expect(await answerBasis(message)).toHaveLength(1)
  const alarms = await reviews(message)
  expect(alarms).toEqual([{ company_id: permission.company, environment: 'test', status: 'action_required', subject_key: expect.stringContaining(message),
    metering_point_id: expect.any(String), input_refs: { edielMessageId: message, permissionId: permission.id, segmentIndex: expect.any(Number), caseReference: permission.li }, outcome: { result: reason } }])
  expect(RULE_REVIEW_RESULTS[reason]).toMatch(/\S/)
  expect(RULE_REVIEW_LABELS['NY.44']).toMatch(/\S/)
  // Larmet bär inga kunduppgifter och ingen anläggnings-id i klartext.
  expect(JSON.stringify(alarms)).not.toContain(permission.points[0])
  return message
}

describe('NY.44: tillståndet förblir stängt', () => {
  it('när kunden återkallar hos oss efter avslutet', async () => {
    const permission = await openPermission(), given = await consent(permission)
    await ends(permission)
    await revoke(permission, given)
    await expectStaysClosed(permission, 'z15c_consent_revoked')
  })
  it('när kunden återkallade före avslutet', async () => {
    const permission = await openPermission(), given = await consent(permission)
    await revoke(permission, given)
    await ends(permission)
    await expectStaysClosed(permission, 'z15c_consent_revoked')
  })
  it('när återkallelsen är styrkt hos oss men uppdraget ännu inte är avslutat', async () => {
    const permission = await openPermission(), given = await consent(permission)
    await ends(permission)
    await terminationEvidence(given, 'B79')
    await expectStaysClosed(permission, 'z15c_consent_revoked')
  })
  it('när tjänsteavtalet har upphört', async () => {
    const permission = await openPermission(), given = await consent(permission)
    await ends(permission)
    await endAssignment(permission, given)
    await expectStaysClosed(permission, 'z15c_service_ended')
  })
  it.each(['sent', 'draft'])('när vi har en egen Z18V med läget %s', async status => {
    const permission = await openPermission()
    const z18 = await outbound('Z18', permission, permission.points.map(point => ({ point, permissionEnd: ENDING, endReason: 'B80' })), status)
    await seed('update metering_permissions set outbound_z18_message_id=$1 where id=$2', [z18, permission.id])
    await ends(permission, permission.points, ENDING, 'B80')
    await expectStaysClosed(permission, 'z15c_own_termination')
  })
  it('en annullerad egen Z18V hindrar inte att tillståndet öppnas', async () => {
    const cancelled = await openPermission()
    const never = await outbound('Z18', cancelled, cancelled.points.map(point => ({ point, permissionEnd: ENDING, endReason: 'B80' })), 'cancelled')
    await seed('update metering_permissions set outbound_z18_message_id=$1 where id=$2', [never, cancelled.id])
    await ends(cancelled)
    expect((await withdraws(cancelled)).result).toMatchObject({ applied: true, status: 'active' })
  })
  it('en egen Z18V för en av två anläggningar stänger bara den', async () => {
    const permission = await openPermission({ points: 2 }), [kept, open] = permission.points
    const z18 = await outbound('Z18', permission, [{ point: kept, permissionEnd: ENDING, endReason: 'B80' }])
    await seed('update metering_permissions set outbound_z18_message_id=$1 where id=$2', [z18, permission.id])
    await ends(permission)
    const { message, result } = await withdraws(permission)
    expect(result).toMatchObject({ applied: true, status: 'active' })
    expect((await state(permission)).sites.map(site => [site.facility_id, site.status])).toEqual([[kept, 'ended'], [open, 'approved']])
    expect((await reviews(message)).map(review => review.outcome.result)).toEqual(['z15c_own_termination'])
  })
  it('en egen Z18V som inte går att läsa gäller hela tillståndet', async () => {
    const permission = await openPermission()
    const z18 = await outbound('Z18', permission, [{ point: permission.points[0], permissionEnd: ENDING, endReason: 'B80' }])
    await seed('update ediel_messages set raw_payload=$1 where id=$2', ['oläsligt', z18])
    await seed('update metering_permissions set outbound_z18_message_id=$1 where id=$2', [z18, permission.id])
    await ends(permission)
    await expectStaysClosed(permission, 'z15c_own_termination')
  })
  it('en egen Z18V utan anläggning gäller hela tillståndet', async () => {
    const permission = await openPermission()
    const z18 = await outbound('Z18', permission, [{ point: permission.points[0], permissionEnd: ENDING, endReason: 'B80' }])
    await seed(`update ediel_messages set raw_payload=replace(raw_payload,$1,'LIN+1') where id=$2`, [`LIN+1++${permission.points[0]}:::9`, z18])
    expect(await query(`select o->>'point' point from ediel_messages m, jsonb_array_elements(gridex_received_sources.permission_wire_v1(m.raw_payload)->'objects') o where m.id=$1`, [z18])).toEqual([{ point: null }])
    await seed('update metering_permissions set outbound_z18_message_id=$1 where id=$2', [z18, permission.id])
    await ends(permission)
    await expectStaysClosed(permission, 'z15c_own_termination')
  })
  it.each([['gäller först senare', { at: '2027-01-21T09:00:00.001Z' }], ['inte är styrkt', { status: 'pending' }], ['gäller en äldre version av uppdraget', { version: 2 }]])('en uppsägning som %s hindrar inte att tillståndet öppnas', async (_name, own) => {
    const permission = await openPermission(), given = await consent(permission)
    await ends(permission)
    await terminationEvidence(given, 'B79', own)
    expect((await withdraws(permission)).result).toMatchObject({ applied: true, status: 'active' })
  })
  it('ett annat utgående meddelande på Z18V:s plats räknas inte som en egen Z18V', async () => {
    const permission = await openPermission()
    const other = await outbound('Z13', permission, [{ point: permission.points[0] }])
    await seed('update metering_permissions set outbound_z18_message_id=$1 where id=$2', [other, permission.id])
    await ends(permission)
    expect((await withdraws(permission)).result).toMatchObject({ applied: true, status: 'active' })
  })
  // Slutdatumet i Z14 är 1 februari 2027 kl. 00.00 svensk tid = 31 januari kl. 23.00 UTC.
  it.each([
    ['en millisekund före gränsen öppnas det', '2027-01-31T22:59:59.999Z', true],
    ['exakt på gränsen förblir det stängt', '2027-01-31T23:00:00.000Z', false],
    ['efter gränsen förblir det stängt', '2027-02-01T08:00:00.000Z', false],
  ])('tidsgränsen: %s', async (_name, now, opens) => {
    const permission = await openPermission({ end: '202702010000' })
    await consent(permission)
    await ends(permission)
    at(now)
    if (opens) expect((await withdraws(permission)).result).toMatchObject({ applied: true, status: 'active' })
    else await expectStaysClosed(permission, 'z15c_time_limit_reached')
  })
  it.each([['har inte nåtts', '2027-02-10T00:00:00Z', true], ['har nåtts', '2027-01-21T09:00:00Z', false]])('avtalad tidsgräns för mottagna uppgifter %s', async (_name, limit, opens) => {
    const permission = await openPermission()
    await seed('update metering_permissions set data_erase_at=$1 where id=$2', [limit, permission.id])
    await ends(permission)
    if (!opens) return void await expectStaysClosed(permission, 'z15c_time_limit_reached')
    expect((await withdraws(permission)).result).toMatchObject({ applied: true, status: 'active' })
    expect((await state(permission)).data_erase_at).toEqual(new Date(limit))
  })
  it('när medgivandets egen giltighet har gått ut', async () => {
    const permission = await openPermission(), given = await consent(permission)
    await ends(permission)
    await seed('update ediel_data_access_grants set valid_to=now() where id=$1', [given.grant])
    await expectStaysClosed(permission, 'z15c_time_limit_reached')
  })
  it('när medgivandet är markerat som utgånget', async () => {
    const permission = await openPermission(), given = await consent(permission)
    await ends(permission)
    await seed(`update ediel_data_access_grants set status='expired' where id=$1`, [given.grant])
    await expectStaysClosed(permission, 'z15c_time_limit_reached')
  })
  it.each([['har gått ut', '2027-01-21T09:00:00Z', false], ['gäller en millisekund till', '2027-01-21T09:00:00.001Z', true]])('när uppdragets egen giltighet %s', async (_name, until, opens) => {
    const permission = await openPermission(), given = await consent(permission)
    await ends(permission)
    await seed('update ediel_service_assignments set valid_to=$1 where id=$2', [until, given.assignment])
    if (opens) expect((await withdraws(permission)).result).toMatchObject({ applied: true, status: 'active' })
    else await expectStaysClosed(permission, 'z15c_time_limit_reached')
  })
  it('ett kommande avslut står kvar: tillståndet är öppet till dagen avslutet gäller och stängs då', async () => {
    const permission = await openPermission(), given = await consent(permission)
    await ends(permission, permission.points, '202702010000')
    await revoke(permission, given)
    const pending = await state(permission), { message, result } = await withdraws(permission, permission.points, '202702010000')
    expect(result).toMatchObject({ applied: true, status: 'active' })
    expect(await state(permission)).toEqual({ ...pending, market_state_version: pending.market_state_version + 1 })
    expect(await reviews(message)).toMatchObject([{ outcome: { result: 'z15c_consent_revoked' } }])
    at('2027-01-31T23:00:00Z')
    await query('select public.gridex_close_permissions_at_day_boundary_v1($1,now())', [A])
    expect(await state(permission)).toMatchObject({ status: 'ended', sites: [{ status: 'ended' }] })
  })
  it.each([['redan gäller', '202701190000', '2027-01-21T09:00:00Z'], ['har börjat gälla sedan dess', '202701250000', '2027-01-26T09:00:00Z']])('när ett tidigare avslut %s', async (_name, earlier, now) => {
    const permission = await openPermission()
    await ends(permission, permission.points, earlier, 'B78')
    await ends(permission)
    at(now)
    const { message, result } = await withdraws(permission)
    expect(result).toMatchObject({ applied: true, status: 'ended' })
    expect(await reviews(message)).toMatchObject([{ outcome: { result: 'z15c_earlier_ending' } }])
    expect((await state(permission)).data_erase_at).not.toBeNull()
  })
})

describe('NY.44: godkända anläggningar som uppdraget inte nämner', () => {
  const closedFor = async (permission: Permission, reason: string) => {
    const { message, result } = await withdraws(permission)
    expect(result).toMatchObject({ applied: true, status: 'ended' })
    const after = await state(permission)
    expect(after.sites.map(site => site.status)).toEqual(permission.points.map(() => 'ended'))
    expect((await reviews(message)).map(review => review.outcome.result)).toEqual(permission.points.map(() => reason))
  }
  it('två godkända, en i uppdraget, uppdraget avslutat med B79: båda förblir stängda', async () => {
    const permission = await openPermission({ points: 2 }), given = await consent(permission, [permission.points[0]], { assigned: [permission.points[0]] })
    await terminationEvidence(given, 'B79')
    await ends(permission)
    await endAssignment(permission, given)
    await closedFor(permission, 'z15c_consent_revoked')
  })
  it('en godkänd utanför uppdraget, uppdraget avslutat: stängt och larm', async () => {
    const permission = await openPermission(), given = await consent(permission, ['735999000099999999'], { assigned: ['735999000099999999'] })
    await ends(permission)
    await endAssignment(permission, given)
    await expectStaysClosed(permission, 'z15c_service_ended')
  })
  it('kunden har återkallat det enda medgivandet: även anläggningen utanför det förblir stängd', async () => {
    const permission = await openPermission({ points: 2 }), given = await consent(permission, [permission.points[0]], { assigned: [permission.points[0]] })
    await ends(permission)
    await revoke(permission, given)
    await closedFor(permission, 'z15c_consent_revoked')
    // Samma utfall när uppdraget nämner båda men medgivandet bara den ena.
    const listed = await openPermission({ points: 2 }), partial = await consent(listed, [listed.points[0]])
    await ends(listed)
    await revoke(listed, partial)
    await closedFor(listed, 'z15c_consent_revoked')
  })
  it('ett gällande uppdrag räcker för att öppna även den anläggning som inget uppdrag nämner', async () => {
    const permission = await openPermission({ points: 2 }), [listed] = permission.points
    await consent(permission, [listed], { assigned: [listed] })
    await endAssignment(permission, await consent(permission, ['735999000099999999'], { assigned: ['735999000099999999'] }), 'assignment_ended')
    await ends(permission)
    const { message, result } = await withdraws(permission)
    expect(result).toMatchObject({ applied: true, status: 'active' })
    expect((await state(permission)).sites.map(site => site.status)).toEqual(['approved', 'approved'])
    expect(await reviews(message)).toEqual([])
  })
  it('nämner ett avslutat uppdrag anläggningen räcker inte ett gällande uppdrag för en annan', async () => {
    const permission = await openPermission(), other = ['735999000099999999']
    const ended = await consent(permission, permission.points, { grant: null })
    await ends(permission)
    await endAssignment(permission, ended)
    await consent(permission, other, { assigned: other })
    await expectStaysClosed(permission, 'z15c_service_ended')
  })
  it('ett medgivande som ännu inte är godkänt räknas inte som ett gällande', async () => {
    const permission = await openPermission(), revoked = await consent(permission)
    await consent(permission, permission.points, { grant: 'held' })
    await ends(permission)
    await revoke(permission, revoked)
    // NY.44: kundens återkallelse gäller tills ett annat uppdrag har ett eget giltigt medgivande.
    // Larmet säger att det andra uppdraget finns men saknar det.
    await expectStaysClosed(permission, 'z15c_consent_revoked_other_assignment')
  })
  it('ett vilande uppdrag hindrar inte, men ett återkallat medgivande under det gör det', async () => {
    const waiting = await openPermission()
    await consent(waiting, waiting.points, { status: 'held', grant: null })
    await ends(waiting)
    expect((await withdraws(waiting)).result).toMatchObject({ applied: true, status: 'active' })
    const permission = await openPermission(), given = await consent(permission, permission.points, { status: 'held' })
    await ends(permission)
    await revoke(permission, given)
    await expectStaysClosed(permission, 'z15c_consent_revoked')
  })
})

describe('NY.44: flera uppdrag delar tillståndet', () => {
  const opens = async (permission: Permission) => {
    const { message, result } = await withdraws(permission)
    expect(result).toMatchObject({ applied: true, status: 'active' })
    expect((await state(permission)).sites.map(site => site.status)).toEqual(permission.points.map(() => 'approved'))
    expect(await reviews(message)).toEqual([])
  }
  const expire = (given: { grant: string }) => seed('update ediel_data_access_grants set valid_to=now() where id=$1', [given.grant])

  it.each([['utan medgivande', null], ['med ett medgivande som inte är godkänt', 'held'], ['med eget medgivande', 'active']])('det ena avslutas, det andra gäller %s: Z15C öppnar', async (_name, grant) => {
    const permission = await openPermission()
    await consent(permission, permission.points, { grant })
    await endAssignment(permission, await consent(permission), 'assignment_ended')
    await ends(permission)
    await opens(permission)
  })
  it('det enas medgivande har gått ut, det andra gäller utan medgivande: Z15C öppnar', async () => {
    const permission = await openPermission()
    await consent(permission, permission.points, { grant: null })
    await expire(await consent(permission))
    await ends(permission)
    await opens(permission)
  })
  it('medgivandet för en anläggning har gått ut: en annan i samma uppdrag utan eget medgivande öppnas', async () => {
    const permission = await openPermission({ points: 2 }), [expired, open] = permission.points
    await expire(await consent(permission, [expired]))
    await ends(permission)
    const { message } = await withdraws(permission)
    expect((await state(permission)).sites.map(site => [site.facility_id, site.status])).toEqual([[expired, 'ended'], [open, 'approved']])
    expect((await reviews(message)).map(review => review.outcome.result)).toEqual(['z15c_time_limit_reached'])
  })
  it('kunden har återkallat i det ena och det andra saknar medgivande: stängt, och larmet säger det', async () => {
    const permission = await openPermission()
    await consent(permission, permission.points, { grant: null })
    await revoke(permission, await consent(permission))
    await ends(permission)
    await expectStaysClosed(permission, 'z15c_consent_revoked_other_assignment')
  })
  it.each([['återkallat före avslutet', false], ['återkallelsen registrerad efter avslutet', true]])('kunden har återkallat och uppdraget är sedan avslutat, det andra saknar medgivande (%s): stängt', async (_name, late) => {
    const permission = await openPermission(), withdrawn = await consent(permission)
    await consent(permission, permission.points, { grant: null })
    if (!late) await revoke(permission, withdrawn)
    at('2027-01-21T10:00:00Z')
    await endAssignment(permission, withdrawn, 'assignment_ended')
    if (late) await seed(`insert into ediel_grant_revocation_bases(grant_id,company_id,effective_at,source_reference,recorded_by) values($1,$2,now(),'Kundens besked',$3)`, [withdrawn.grant, A, ACTOR_A])
    await ends(permission)
    await expectStaysClosed(permission, 'z15c_consent_revoked_other_assignment')
  })
  it('uppdraget avslutas och kunden återkallar sedan, utan registrerad grund: stängt', async () => {
    const permission = await openPermission(), withdrawn = await consent(permission)
    await consent(permission, permission.points, { grant: null })
    await endAssignment(permission, withdrawn, 'assignment_ended')
    at('2027-01-21T10:00:00Z')
    await revoke(permission, withdrawn)
    // Medgivandet var redan återkallat av avslutet. Bara kommandot visar kundens återkallelse.
    expect(await query('select g.revoked_at=a.updated_at same,(select count(*)::int from ediel_grant_revocation_bases b where b.grant_id=g.id) bases from ediel_data_access_grants g join ediel_service_assignments a on a.id=g.assignment_id where g.id=$1', [withdrawn.grant])).toEqual([{ same: true, bases: 0 }])
    await ends(permission)
    await expectStaysClosed(permission, 'z15c_consent_revoked_other_assignment')
  })
  it('ett avvisat återkallelsekommando räknas inte: Z15C öppnar', async () => {
    const permission = await openPermission(), ended = await consent(permission)
    await consent(permission, permission.points, { grant: null })
    await endAssignment(permission, ended, 'assignment_ended')
    await expect(asService('select public.ediel_service_administration_command_v1($1,$2,$3) r', [A, ACTOR_A,
      { action: 'revoke_grant', commandId: randomUUID(), assignmentId: ended.assignment, expectedVersion: 2, grantId: ended.grant, expectedGrantVersion: 1, fields: {} }])).rejects.toThrow('ediel_grant_version_stale')
    await ends(permission)
    await opens(permission)
  })
  it.each([['med', true], ['utan', false]])('avslutet började före återkallelsen men väntade på den, %s sparat kommando: stängt', async (_name, recorded) => {
    const permission = await openPermission(), withdrawn = await consent(permission)
    await consent(permission, permission.points, { grant: null })
    // now() är transaktionens början: avslutet får en tidigare tid än återkallelsen det väntade på.
    at('2027-01-21T10:00:00.050Z')
    await revoke(permission, withdrawn)
    at('2027-01-21T10:00:00.000Z')
    await endAssignment(permission, withdrawn, 'assignment_ended')
    if (!recorded) await seed(`delete from gridex_service_administration.commands where input->>'grantId'=$1`, [withdrawn.grant])
    await ends(permission)
    await expectStaysClosed(permission, 'z15c_consent_revoked_other_assignment')
  })
  it('ingen nämner anläggningen, kunden har återkallat det ena uppdraget och det andra saknar medgivande för den: stängt', async () => {
    const permission = await openPermission(), other = ['735999000099999999']
    await terminationEvidence(await consent(permission, other, { assigned: other }), 'B79')
    await consent(permission, other, { assigned: other, grant: null })
    await ends(permission)
    await expectStaysClosed(permission, 'z15c_consent_revoked_other_assignment')
  })
  it('det andra uppdragets medgivande måste gälla: ett utgånget räcker inte mot en återkallelse', async () => {
    const permission = await openPermission()
    await expire(await consent(permission))
    await revoke(permission, await consent(permission))
    await ends(permission)
    await expectStaysClosed(permission, 'z15c_consent_revoked')
  })
  it.each(['avslutat', 'återkallat'])('ett vilande uppdrag som nämner anläggningen döljer inte ett %s som inte gör det', async how => {
    const permission = await openPermission(), other = ['735999000099999999'], given = await consent(permission, other, { assigned: other })
    await consent(permission, permission.points, { status: 'held', grant: null })
    await ends(permission)
    if (how === 'återkallat') await revoke(permission, given)
    else await endAssignment(permission, given)
    await expectStaysClosed(permission, how === 'återkallat' ? 'z15c_consent_revoked' : 'z15c_service_ended')
  })
  it('B79 på det ena, vars medgivande står kvar som aktivt, och det andra saknar medgivande: stängt', async () => {
    const permission = await openPermission()
    await terminationEvidence(await consent(permission), 'B79')
    await consent(permission, permission.points, { grant: null })
    await ends(permission)
    await expectStaysClosed(permission, 'z15c_consent_revoked_other_assignment')
  })
  it('det andra uppdragets medgivande börjar gälla först senare: det räcker inte mot en återkallelse', async () => {
    const permission = await openPermission(), later = await consent(permission)
    await seed(`update ediel_data_access_grants set valid_from='2027-02-01Z' where id=$1`, [later.grant])
    await revoke(permission, await consent(permission))
    await ends(permission)
    await expectStaysClosed(permission, 'z15c_consent_revoked_other_assignment')
  })
  it('B79 på ett uppdrag som inte nämner anläggningen hindrar inte ett gällande som gör det: Z15C öppnar', async () => {
    const permission = await openPermission(), other = ['735999000099999999']
    await terminationEvidence(await consent(permission, other, { assigned: other }), 'B79')
    await consent(permission, permission.points, { grant: null })
    await ends(permission)
    await opens(permission)
  })
  it.each([['ensamt: stängt', false], ['bredvid ett gällande: Z15C öppnar', true]])('ett vilande uppdrag vars tid har gått ut, %s', async (_name, live) => {
    const permission = await openPermission(), held = await consent(permission, permission.points, { status: 'held', grant: null })
    await seed('update ediel_service_assignments set valid_to=now() where id=$1', [held.assignment])
    if (live) await consent(permission, permission.points, { grant: null })
    await ends(permission)
    if (live) await opens(permission)
    else await expectStaysClosed(permission, 'z15c_time_limit_reached')
  })
  it('ett uppdrag som börjar gälla först senare räknas inte som gällande', async () => {
    const permission = await openPermission(), later = await consent(permission, permission.points, { grant: null }), ended = await consent(permission)
    await seed(`update ediel_service_assignments set valid_from='2027-02-01Z' where id=$1`, [later.assignment])
    await ends(permission)
    await endAssignment(permission, ended)
    await expectStaysClosed(permission, 'z15c_service_ended')
  })
})

describe('NY.44: avvikande orsak och status', () => {
  it('en annan orsak än avslutets: meddelandet tas emot och öppnar, men en handläggare larmas', async () => {
    const permission = await openPermission()
    await ends(permission, permission.points, ENDING, 'B78')
    const { message, result } = await withdraws(permission, permission.points, ENDING, 'E37')
    expect(result).toMatchObject({ applied: true, status: 'active' })
    expect(await answerBasis(message)).toHaveLength(1)
    expect(await reviews(message)).toMatchObject([{ company_id: A, status: 'action_required', outcome: { result: 'z15c_end_reason_differs' } }])
    expect(RULE_REVIEW_RESULTS.z15c_end_reason_differs).toMatch(/\S/)
    // Samma orsak som avslutet är ingen avvikelse, även när den inte är E37.
    const same = await openPermission()
    await ends(same, same.points, ENDING, 'B78')
    const matched = await withdraws(same, same.points, ENDING, 'B78')
    expect(matched.result).toMatchObject({ applied: true, status: 'active' })
    expect(await reviews(matched.message)).toEqual([])
  })
  it.each([['E37', 'B79'], ['B80', 'E37']])('avslut %s återtaget med %s, utan egen Z18V: öppnat med larm', async (ending, withdrawal) => {
    const permission = await openPermission()
    await ends(permission, permission.points, ENDING, ending)
    const { message, result } = await withdraws(permission, permission.points, ENDING, withdrawal)
    expect(result).toMatchObject({ applied: true, status: 'active' })
    expect((await reviews(message)).map(review => review.outcome.result)).toEqual(['z15c_end_reason_differs'])
  })
  it('förblir anläggningen stängd är det skälet i larmet, även när orsaken avviker', async () => {
    const permission = await openPermission(), given = await consent(permission)
    await ends(permission, permission.points, ENDING, 'B78')
    await revoke(permission, given)
    await expectStaysClosed(permission, 'z15c_consent_revoked')
  })
  it.each(['före', 'efter'])('ett tillstånd som ett kundärende stoppade %s avslutet öppnas inte, och larmet säger det', async order => {
    const permission = await openPermission()
    // Samma ändring som applyCustomerCaseOperationalStops gör, med samma databasroll.
    const stop = () => asService(`update metering_permissions set status='cancelled',last_blocker='Stoppat av kundärende',updated_at=now() where id=$1`, [permission.id])
    if (order === 'före') await stop()
    await ends(permission)
    if (order === 'efter') await stop()
    const stopped = await state(permission), { message, result } = await withdraws(permission)
    expect(stopped.status).toBe('cancelled')
    expect(result).toMatchObject({ applied: false, manifest: [{ status: 'held', permissionId: permission.id, reason: 'permission_current_approved_source_required' }] })
    expect(await state(permission)).toEqual(stopped)
    expect(await reviews(message)).toMatchObject([{ outcome: { result: 'z15c_permission_stopped' } }])
  })
  it('en Z15C med ett annat tillstånds-id än avslutet öppnar inget och larmar', async () => {
    const permission = await openPermission()
    await ends(permission)
    const closed = await state(permission), { message, result } = await receive('Z15', permission,
      [{ point: permission.points[0], reason: 'Z24', end: permission.end, status: 'A74', permissionEnd: ENDING, endReason: 'E37', permissionId: 'PERM-ANNAN' }])
    expect(result).toMatchObject({ applied: false, manifest: [{ status: 'held', reason: 'z15_permission_object_mismatch' }] })
    expect(await state(permission)).toEqual(closed)
    expect(await reviews(message)).toMatchObject([{ outcome: { result: 'z15c_ending_not_matched' } }])
  })
  it('status A75 i en Z15C öppnar inte och larmar med rätt skäl', async () => {
    const permission = await openPermission()
    await ends(permission)
    const closed = await state(permission), { message } = await withdraws(permission, permission.points, ENDING, 'E37', 'A75')
    expect(await state(permission)).toEqual(closed)
    expect(await reviews(message)).toMatchObject([{ outcome: { result: 'z15c_status_differs' } }])
    expect(RULE_REVIEW_RESULTS.z15c_status_differs).toMatch(/\S/)
  })
})

describe('larmtexterna', () => {
  it('gäller den enskilda anläggningen, eftersom en annan i gruppen kan ha öppnats', () => {
    const texts = Object.entries(RULE_REVIEW_RESULTS).filter(([code]) => code.startsWith('z15c_'))
    expect(texts.map(([code]) => code).sort()).toEqual(['consent_revoked', 'consent_revoked_other_assignment', 'earlier_ending', 'end_date_differs', 'end_reason_differs', 'ending_not_matched', 'not_applied',
      'own_termination', 'permission_stopped', 'repeated', 'service_ended', 'status_differs', 'time_limit_reached'].map(code => `z15c_${code}`))
    for (const [code, text] of texts) {
      expect(text, code).toMatch(/anläggningen/)
      expect(text, code).not.toMatch(/Tillståndet (öppnades inte|är stängt)|Inget tillstånd öppnades|Det öppnades inte|kunden har återkallat/)
      // Varje text säger också vad handläggaren ska göra.
      expect(text, code).toMatch(/\b(Kontrollera|Fråga)\b/)
    }
  })
})

describe('NY.44: grupper, upprepning och bolag', () => {
  it('stänger bara anläggningen vars medgivande är återkallat', async () => {
    const permission = await openPermission({ points: 2 }), [kept, revoked] = permission.points
    await consent(permission, [kept])
    await revoke(permission, await consent(permission, [revoked]))
    await ends(permission)
    const { message, result } = await withdraws(permission)
    expect(result).toMatchObject({ applied: true, status: 'active', manifest: [{ status: 'applied' }, { status: 'applied' }] })
    const after = await state(permission)
    expect(after).toMatchObject({ status: 'active', data_erase_at: null, sites: [{ facility_id: kept, status: 'approved', permission_end_at: null }, { facility_id: revoked, status: 'ended' }] })
    expect(after.sites[1].permission_end_at).not.toBeNull()
    expect(await answerBasis(message)).toHaveLength(2)
    const alarms = await reviews(message), [point] = await query<{ id: string }>('select id from metering_points where metering_point_id=$1', [revoked])
    // NY.44: det andra uppdraget nämner anläggningen men har inget eget medgivande för den.
    expect(alarms).toMatchObject([{ metering_point_id: point.id, outcome: { result: 'z15c_consent_revoked_other_assignment' } }])
  })
  it('ett av flera medgivanden för samma anläggning är återkallat: tillståndet behövs fortfarande och öppnas', async () => {
    const permission = await openPermission()
    await consent(permission)
    await revoke(permission, await consent(permission))
    await ends(permission)
    const { message, result } = await withdraws(permission)
    expect(result).toMatchObject({ applied: true, status: 'active' })
    expect(await reviews(message)).toEqual([])
  })
  it('samma Z15C två gånger ändrar inget och larmar en gång', async () => {
    const permission = await openPermission(), given = await consent(permission)
    await ends(permission)
    await revoke(permission, given)
    const message = await expectStaysClosed(permission, 'z15c_consent_revoked'), before = await state(permission)
    expect(await apply(message)).toMatchObject({ applied: true, idempotent: true, status: 'ended' })
    expect(await state(permission)).toEqual(before)
    expect(await reviews(message)).toHaveLength(1)
  })
  it('en andra likadan Z15C ändrar inte ett öppnat tillstånd och går till en handläggare', async () => {
    const permission = await openPermission()
    await ends(permission)
    const first = await withdraws(permission), opened = await state(permission)
    expect(await apply(first.message)).toMatchObject({ applied: true, idempotent: true, status: 'active' })
    const again = await withdraws(permission)
    expect(again.result).toMatchObject({ applied: false, manifest: [{ status: 'held' }] })
    expect(await state(permission)).toEqual(opened)
    expect(await reviews(first.message)).toEqual([])
    expect(await reviews(again.message)).toMatchObject([{ status: 'action_required', outcome: { result: 'z15c_repeated' } }])
  })
  it('en ny Z15C med ett annat datum än den som öppnade är inte en upprepning', async () => {
    const permission = await openPermission()
    await ends(permission)
    await withdraws(permission)
    const { message } = await withdraws(permission, permission.points, '202701210000')
    expect((await reviews(message)).map(review => review.outcome.result)).toEqual(['z15c_ending_not_matched'])
  })
  it('en Z15C utan något tidigare avslut öppnar inget och larmar', async () => {
    const permission = await openPermission(), before = await state(permission), { message, result } = await withdraws(permission)
    expect(result).toMatchObject({ applied: false, manifest: [{ status: 'held', reason: 'z15c_original_ending_not_bound' }] })
    expect(await state(permission)).toEqual(before)
    expect(await reviews(message)).toMatchObject([{ outcome: { result: 'z15c_ending_not_matched' } }])
  })
  it('en Z15C med ett annat datum än avslutet öppnar inget och larmar', async () => {
    const permission = await openPermission()
    await ends(permission)
    const closed = await state(permission), { message, result } = await withdraws(permission, permission.points, '202701210000')
    expect(result).toMatchObject({ applied: false, manifest: [{ status: 'held', reason: 'z15c_original_ending_not_bound' }] })
    expect(await state(permission)).toEqual(closed)
    expect(await reviews(message)).toMatchObject([{ company_id: A, outcome: { result: 'z15c_end_date_differs' } }])
  })
  it('Z15C för ett annat bolags tillstånd rör varken tillståndet eller det bolaget', async () => {
    const permission = await openPermission()
    await ends(permission)
    const closed = await state(permission)
    const foreign = await withdraws({ ...permission, company: B })
    expect(foreign.result).toMatchObject({ applied: false, permissionId: null, manifest: [{ status: 'held', reason: 'permission_independent_source_unavailable' }] })
    expect(await state(permission)).toEqual(closed)
    expect(await answerBasis(foreign.message, B)).toEqual([])
    expect(await reviews(foreign.message)).toMatchObject([{ company_id: B, metering_point_id: null, input_refs: { edielMessageId: foreign.message, permissionId: null }, outcome: { result: 'z15c_ending_not_matched' } }])
    // B:s behörighet kan inte heller verkställa A:s mottagna meddelande.
    const own = await inbound('Z15', permission, permission.points.map(point => ({ point, reason: 'Z24', end: permission.end, status: 'A74', permissionEnd: ENDING, endReason: 'E37' })))
    expect(await apply(own, B)).toMatchObject({ applied: false, reason: 'permission_source_unavailable' })
    expect(await state(permission)).toEqual(closed)
  })
  it('ett vanligt Z15 larmar inte', async () => {
    const permission = await openPermission(), { message } = await ends(permission)
    expect(await reviews(message)).toEqual([])
  })
})

describe('NY.44: historik (VH) och energidelning (S)', () => {
  const delivery = async (permission: Permission) => (await query<{ state: string, restored: number }>(`select d.state,(select count(*)::int from gridex_vh_history.restorations r where r.permission_id=d.permission_id) restored
    from gridex_vh_history.deliveries d where d.permission_id=$1`, [permission.id]))[0]
  it('VH: ett återtaget avslut öppnar historikleveransen, även när den historiska perioden är slut', async () => {
    const permission = await openPermission({ mode: 'S18', end: '202612010000' })
    await ends(permission, permission.points, ENDING, 'B77')
    expect(await delivery(permission)).toEqual({ state: 'historical_delivery_closed', restored: 0 })
    expect((await withdraws(permission, permission.points, ENDING, 'B77')).result).toMatchObject({ applied: true, status: 'active' })
    expect(await delivery(permission)).toEqual({ state: 'approved_or_receiving', restored: 1 })
  })
  it('VH: historikleveransen förblir stängd när kunden har återkallat', async () => {
    const permission = await openPermission({ mode: 'S18', end: '202612010000' }), given = await consent(permission)
    await ends(permission)
    await revoke(permission, given)
    await expectStaysClosed(permission, 'z15c_consent_revoked')
    expect(await delivery(permission)).toEqual({ state: 'historical_delivery_closed', restored: 0 })
  })
  it('S: ett tillstånd för energidelning öppnas inte av Z15C utan går till en handläggare', async () => {
    const permission: Permission = { id: randomUUID(), li: `LI-${++serial}`, company: A, mode: 'S19', end: '202801010000', points: [`7359990000${String(++serial).padStart(8, '0')}`] }
    const z13 = await outbound('Z13', permission, [{ point: permission.points[0], reason: 'S19' }])
    await seed(`insert into metering_permissions(id,company_id,customer_id,status,source_z13_message_id,outbound_z13_message_id,rff_li_reference,grid_owner_ediel_id) values($1,$2,$3,'ended',$4,$4,$5,$6)`, [permission.id, A, CUSTOMER_A, z13, permission.li, DSO])
    const { message, result } = await withdraws(permission)
    expect(result).toMatchObject({ applied: false, manifest: [{ status: 'held', reason: 'permission_original_customer_scope_unavailable' }] })
    expect((await state(permission)).status).toBe('ended')
    expect(await reviews(message)).toMatchObject([{ outcome: { result: 'z15c_not_applied' } }])
  })
})

describe('radering vid Z15C', () => {
  const addValue = (permission: Permission) => seed(`insert into metering_values(metering_point_id,company_id,customer_id,permission_id,read_at,value_kwh) select id,$1,customer_id,$2,'2027-01-05Z',1 from metering_points where metering_point_id=$3`, [permission.company, permission.id, permission.points[0]])
  const values = async (permission: Permission) => (await query<{ n: number }>('select count(*)::int n from metering_values where permission_id=$1', [permission.id]))[0].n
  const purge = async () => { await query('select public.gridex_purge_permission_data_v1($1,$2,false)', [A, ACTOR_A]) }
  it('en schemalagd radering sker inte för ett öppnat tillstånd, och nästa avslut får en ny raderingstid', async () => {
    const permission = await openPermission()
    await addValue(permission)
    await ends(permission)
    const planned = (await state(permission)).data_erase_at!
    await withdraws(permission)
    at(new Date(planned.getTime() + 86_400_000).toISOString())
    await purge()
    expect(await values(permission)).toBe(1)
    // Avslutet i mars får sin egen tid. Den gamla tiden har passerats och får inte styra.
    at('2027-03-10T09:00:00Z')
    await ends(permission, permission.points, '202703100000')
    const next = await state(permission)
    expect(next.status).toBe('ended')
    expect(next.data_erase_at!.getTime()).toBeGreaterThan(Date.now())
    await purge()
    expect(await values(permission)).toBe(1)
  })
  it('ett stängt tillstånd behåller sin raderingstid', async () => {
    const permission = await openPermission(), given = await consent(permission)
    await ends(permission)
    await revoke(permission, given)
    const planned = (await state(permission)).data_erase_at
    await expectStaysClosed(permission, 'z15c_consent_revoked')
    expect((await state(permission)).data_erase_at).toEqual(planned)
  })
  it('nya mätvärden kan raderas igen när de gamla redan var raderade', async () => {
    const permission = await openPermission()
    await ends(permission)
    await seed('update metering_permissions set data_erased_at=now() where id=$1', [permission.id])
    await withdraws(permission)
    expect(await state(permission)).toMatchObject({ status: 'active', data_erase_at: null, data_erased_at: null })
  })
  it('migreringen tar bort en kvarlämnad raderingstid från tidigare öppnade tillstånd, men inte en avtalad', async () => {
    const stale = await openPermission(), agreed = await openPermission(), closed = await openPermission()
    await seed(`update metering_permissions set data_erase_at='2027-09-01Z' where id=$1`, [agreed.id])
    for (const permission of [stale, agreed, closed]) await ends(permission)
    const planned = (await state(stale)).data_erase_at, kept = await state(closed)
    for (const permission of [stale, agreed]) await withdraws(permission)
    // Så såg raden ut efter en Z15C före den här migreringen.
    await seed('update metering_permissions set data_erase_at=$1 where id=$2', [planned, stale.id])
    await runZ15cMigration(db)
    expect(await state(stale)).toMatchObject({ status: 'active', data_erase_at: null })
    expect((await state(agreed)).data_erase_at).toEqual(new Date('2027-09-01Z'))
    expect(await state(closed)).toEqual(kept)
  })
  it('migreringen rättar även tillstånd som fått ett nytt avslut efter en gammal Z15C', async () => {
    const closed = await openPermission(), pending = await openPermission(), agreed = await openPermission(), erased = await openPermission()
    await seed(`update metering_permissions set data_erase_at='2027-09-01Z' where id=$1`, [agreed.id])
    for (const permission of [closed, pending, agreed, erased]) await ends(permission)
    const stale = (await state(closed)).data_erase_at!
    // Den gamla koden: Z15C lämnade raderingstiden kvar, i raden och i kvittot.
    const oldReopen = async (permission: Permission) => {
      const { message } = await withdraws(permission)
      if (permission !== agreed) {
        await seed('update metering_permissions set data_erase_at=$1 where id=$2', [stale, permission.id])
        await seed(`update gridex_received_sources.permission_effect_receipts set resulting_state=resulting_state||jsonb_build_object('data_erase_at',$1::timestamptz) where source_message_id=$2`, [stale, message])
      }
    }
    await seed('update metering_permissions set data_erased_at=now() where id=$1', [erased.id])
    at('2027-01-22T09:00:00Z')
    for (const permission of [closed, pending, agreed, erased]) await oldReopen(permission)
    await seed(`update metering_permissions set data_erased_at='2027-01-21T09:00:00Z' where id=$1`, [erased.id])
    at('2027-03-10T09:00:00Z')
    for (const permission of [closed, agreed, erased]) await ends(permission, permission.points, '202703100000')
    await ends(pending, pending.points, '202703200000')
    expect((await state(closed)).data_erase_at).toEqual(stale)
    expect(stale.getTime()).toBeLessThan(Date.now())
    const fresh = await openPermission()
    await ends(fresh, fresh.points, '202703100000')
    const expected = (await state(fresh)).data_erase_at!
    expect(expected.getTime()).toBeGreaterThan(Date.now())

    await runZ15cMigration(db)
    expect(await state(closed)).toMatchObject({ status: 'ended', data_erase_at: expected })
    expect(await state(erased)).toMatchObject({ status: 'ended', data_erase_at: expected, data_erased_at: null })
    expect(await state(pending)).toMatchObject({ status: 'active', data_erase_at: null })
    expect((await state(agreed)).data_erase_at).toEqual(new Date('2027-09-01Z'))
    // En ny Z15C läser det gamla kvittot. Den passerade tiden där får inte räknas som en gräns.
    const { message, result } = await withdraws(closed, closed.points, '202703100000')
    expect(result).toMatchObject({ applied: true, status: 'active' })
    expect(await reviews(message)).toEqual([])
    expect((await state(closed)).data_erase_at).toBeNull()
  })
})

describe('radering som den kvarlämnade tiden redan har utlöst', () => {
  // Raderas ett öppet tillstånd för tidigt ska det som kommer in efteråt ändå raderas efter nästa avslut.
  type Case = { mode?: string, end?: string, next?: string, received?: string, erasedAt: string, kept?: true }
  it.each<[string, Case]>([
    ['öppet tillstånd', { erasedAt: '2027-02-25T00:00:00Z' }],
    ['öppet tillstånd för historik, vars period redan är slut', { mode: 'S18', end: '202612010000', erasedAt: '2027-02-25T00:00:00Z' }],
    ['nytt avslut efter raderingen', { next: '202703100000', erasedAt: '2027-02-25T00:00:00Z' }],
    ['nytt avslut som kom före raderingen men gäller efter den', { next: '202703100000', received: '2027-02-01T09:00:00Z', erasedAt: '2027-02-25T00:00:00Z' }],
    ['nytt avslut som kom efter raderingen men gäller före den', { next: '202703010000', erasedAt: '2027-03-05T00:00:00Z' }],
    // Värden kan komma in även efter avslutet, fram till den nya raderingstiden den 8 april.
    ['radering efter det nya avslutet men före den nya raderingstiden', { next: '202703100000', erasedAt: '2027-03-11T00:00:00Z' }],
    ['radering efter den nya raderingstiden', { next: '202703100000', erasedAt: '2027-04-10T00:00:00Z', kept: true }],
  ])('%s', async (_name, { mode, end, next, received, erasedAt, kept }) => {
    const permission = await openPermission({ mode, end })
    await ends(permission)
    const stale = (await state(permission)).data_erase_at!
    at('2027-01-22T09:00:00Z')
    const { message } = await withdraws(permission)
    await seed('update metering_permissions set data_erase_at=$1 where id=$2', [stale, permission.id])
    await seed(`update gridex_received_sources.permission_effect_receipts set resulting_state=resulting_state||jsonb_build_object('data_erase_at',$1::timestamptz) where source_message_id=$2`, [stale, message])
    at(received ?? '2027-03-10T09:00:00Z')
    if (next) await ends(permission, permission.points, next)
    at('2027-03-10T09:00:00Z')
    if (next) await query('select public.gridex_close_permissions_at_day_boundary_v1($1,now())', [A])
    expect((await state(permission)).status).toBe(next ? 'ended' : 'active')
    await seed('update metering_permissions set data_erased_at=$1 where id=$2', [erasedAt, permission.id])
    at(kept ? '2027-04-12T09:00:00Z' : '2027-03-12T09:00:00Z')
    await runZ15cMigration(db)
    const repaired = await state(permission)
    expect(repaired.data_erased_at).toEqual(kept ? new Date(erasedAt) : null)
    if (next) expect(repaired.data_erase_at!.getTime() > new Date(erasedAt).getTime()).toBe(!kept)
    else expect(repaired).toMatchObject({ status: 'active', data_erase_at: null })
    await runZ15cMigration(db)
    expect(await state(permission)).toEqual(repaired)
  })
})

describe('läsning efter Z15C', () => {
  it('ett återkallat medgivande stoppar läsningen, ett gällande passerar samma spärr', async () => {
    await db.exec(`create or replace function gridex_ediel_ack_replay.require_current_source_role_v2(c uuid, env text, source_id uuid) returns jsonb language sql as $$ select '{}'::jsonb $$`)
    const read = async (permission: Permission, grant: string) => {
      const series = randomUUID(), source = await inbound('Z14', permission, [{ point: permission.points[0], status: 'A74' }])
      await seed(`insert into meter_reading_series(id,company_id,dedupe_key,source_ediel_message_id) values($1,$2,$3,$4)`, [series, A, series, source])
      return asService(`select public.ediel_beneficiary_series_page_v1($1,$2,$3,(select version from public.ediel_data_access_grants where id=$3),'analys',$4,array['quantity'],'2026-02-01Z','2026-03-01Z')`,
        [READER_COMPANY, READER, grant, series])
    }
    const revoked = await openPermission(), given = await consent(revoked)
    await ends(revoked)
    await revoke(revoked, given)
    await withdraws(revoked)
    await expect(read(revoked, given.grant)).rejects.toThrow('ediel_grant_not_current')
    // Kontroll: med gällande medgivande är det nästa villkor (uppdragets granskning) som svarar.
    const open = await openPermission(), active = await consent(open)
    await ends(open)
    await withdraws(open)
    await expect(read(open, active.grant)).rejects.toThrow('ediel_assignment_not_authorized')
  })
})

describe('migreringen', () => {
  const signature = 'gridex_received_sources.apply_permission_group_v1(uuid,uuid,uuid,uuid,jsonb,uuid,jsonb,boolean)'
  it('ingen klientroll får köra de nya funktionerna', async () => {
    expect(await query(`select p.proname,r.rolname from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join (values('anon'),('authenticated'),('service_role')) r(rolname)
      where n.nspname='gridex_received_sources' and p.proname like 'z15c_%' and has_function_privilege(r.rolname,p.oid,'execute')`)).toEqual([])
    expect(await query<{ n: number }>(`select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_received_sources' and p.proname like 'z15c_%' and p.proconfig::text like '%search_path=pg_catalog%'`)).toEqual([{ n: 3 }])
  })
  it('kan köras igen utan att ändra skrivaren och vägrar en okänd föregångare', async () => {
    const body = async () => (await query<{ definition: string, prosrc: string, metadata: unknown }>(`select pg_get_functiondef(oid) definition,prosrc,to_jsonb(p)-'prosrc' metadata from pg_proc p where oid=$1::regprocedure`, [signature]))[0]
    const before = await body()
    await runZ15cMigration(db)
    expect(await body()).toEqual(before)
    await db.exec('begin')
    try {
      await db.exec(before.definition.replace(before.prosrc, () => `${before.prosrc}\n-- annan version\n`))
      await expect(runZ15cMigration(db)).rejects.toThrow('permission_ny44_predecessor_required')
    } finally { await db.exec('rollback') }
  })
})

/** NY.42, R5.15: ett Z13VH som har stängts hos oss. Nätföretagets meddelanden tas emot som vanligt. */
describe('ett Z13VH som en handläggare har stängt hos oss', () => {
  beforeAll(async () => {
    // Bara det som schemaexporten saknar körs. Äldre migreringar godtar inte en funktion som redan är nyare.
    const steps = [['gridex_service_permission.z13_sites_covered_v1(public.ediel_service_assignments,public.metering_permissions)', '20261227800000_ediel_z18v_send_date_z13_subtype'],
      ['public.gridex_energy_sharing_request_gate_v1(uuid,uuid)', '20261230600000_energy_sharing_v_requests'],
      ['public.ediel_close_history_permission_locally_v1(uuid,uuid,uuid,text)', '20261231000000_ediel_close_history_permission_locally']]
    for (const [signature, file] of steps) {
      if (!(await query<{ found: boolean }>('select to_regprocedure($1) is not null found', [signature]))[0].found) await db.exec(readFileSync(`supabase/migrations/${file}.sql`, 'utf8'))
    }
  }, 120_000)
  const VH = { mode: 'S18', end: '202612010000' }
  const close = async (permission: Permission, company = permission.company) => (await asService<{ r: { status: string, missing?: string[], alreadyClosed?: boolean } }>('select public.ediel_close_history_permission_locally_v1($1,$2,$3,$4) r',
    [company, ACTOR[company], permission.id, 'Z15VH har inte kommit.']))[0].r
  const rows = async (permission: Permission) => (await query<Record<string, number>>(`select (select count(*)::int from ediel_history_permission_local_closures where permission_id=$1) closures,
    (select count(*)::int from gridex_vh_history.closures where permission_id=$1) ended,(select count(*)::int from gridex_received_sources.permission_effect_transitions_v1 where permission_id=$1 and qualified_expected_message_code='Z15') z15`, [permission.id]))[0]
  const delivery = async (permission: Permission) => (await query<{ state: string }>('select state from gridex_vh_history.deliveries where permission_id=$1', [permission.id]))[0].state
  const snapshot = (permission: Permission) => query(`select to_jsonb(p) permission,(select jsonb_agg(to_jsonb(s) order by s.id) from metering_permission_sites s where s.metering_permission_id=p.id) sites,
    (select jsonb_agg(to_jsonb(d)) from gridex_vh_history.deliveries d where d.permission_id=p.id) deliveries,(select jsonb_agg(to_jsonb(g) order by g.id) from ediel_data_access_grants g join ediel_assignment_permission_links l on l.id=g.permission_link_id where l.permission_id=p.id) grants
    from metering_permissions p where p.id=$1`, [permission.id])

  it('stängningen ändrar varken tillståndet, historiken eller åtkomsten', async () => {
    const permission = await openPermission(VH)
    await consent(permission)
    const before = await snapshot(permission)
    expect(await close(permission)).toMatchObject({ status: 'closed_locally', alreadyClosed: false })
    expect(await snapshot(permission)).toEqual(before)
    expect((await state(permission)).data_erase_at).toBeNull()
  })
  it('Z15VH kommer efteråt: samma verkan, svar och koppling som utan stängning, och bara en gång', async () => {
    const plain = await openPermission(VH), permission = await openPermission(VH)
    for (const own of [plain, permission]) await consent(own)
    await close(permission)
    const usual = await ends(plain, plain.points, ENDING, 'B77'), late = await ends(permission, permission.points, ENDING, 'B77')
    expect(late.result).toMatchObject({ applied: true, status: usual.result.status, permissionId: permission.id })
    expect(await answerBasis(late.message)).toHaveLength(1)
    const shape = async (own: Permission) => ({ ...await state(own), sites: (await state(own)).sites.map(site => ({ ...site, facility_id: null })) })
    expect(await shape(permission)).toEqual(await shape(plain))
    expect(await query('select inbound_z15_message_id id from metering_permissions where id=$1', [permission.id])).toEqual([{ id: late.message }])
    expect(await delivery(permission)).toBe('historical_delivery_closed')
    const after = await snapshot(permission)
    expect(await apply(late.message)).toMatchObject({ applied: true, idempotent: true })
    expect(await snapshot(permission)).toEqual(after)
    expect(await rows(permission)).toEqual({ closures: 1, ended: 1, z15: 1 })
    // En omkörd stängning ändrar inget heller.
    expect(await close(permission)).toMatchObject({ status: 'closed_locally', alreadyClosed: true })
    expect(await snapshot(permission)).toEqual(after)
  })
  it('Z15VH hann före: stängningen nekas och inget sparas', async () => {
    const permission = await openPermission(VH)
    await consent(permission)
    await ends(permission, permission.points, ENDING, 'B77')
    expect(await close(permission)).toEqual({ status: 'held', missing: ['history_delivery_end_received'] })
    expect(await rows(permission)).toEqual({ closures: 0, ended: 1, z15: 1 })
  })
  describe('ett Z15VH som har kommit men inte är infört', () => {
    const objects = (permission: Permission, points = permission.points): Own[] => points.map(point => ({ point, reason: 'S18', end: permission.end, status: 'A75', permissionEnd: ENDING, endReason: 'B77' }))
    const arrives = (permission: Permission, own = objects(permission)) => inbound('Z15', permission, own)
    const REFUSED = { status: 'held', missing: ['history_delivery_end_unhandled'] }
    const states = async (permission: Permission, company = permission.company) => (await asService<{ r: Record<string, unknown>[] }>('select public.ediel_history_permission_states_v1($1,$2) r', [company, [permission.id]]))[0].r
    /** Vår egen kvittens på det mottagna meddelandet, så som sändvägen sparar den. */
    async function answered(source: string, own: { outcome?: string, scope?: string, reference?: string, status?: string, family?: string, company?: string } = {}) {
      const ack = randomUUID(), company = own.company ?? A, sent = (own.status ?? 'sent') === 'sent', family = own.family ?? 'APERAK', outcome = own.outcome ?? 'negative'
      await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,message_sent_at,related_message_id,ack_outcome,transaction_reference) values($1,$2,'test','outbound',$3,$3,'svar',$4,$5,$6,$7,$8)`,
        [ack, company, family, own.status ?? 'sent', sent ? new Date() : null, source, outcome, ack])
      if (family === 'APERAK') await seed(`insert into gridex_ediel_ack_guide.outbound_prodat_scopes(company_id,environment,source_message_id,source_payload_sha256,scope_kind,scope_reference,physical_source_reference,outcome,ack_message_id,ack_payload_sha256)
        select $1,'test',m.id,encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'),$2,$3,'{}',$4,$5,$6 from ediel_messages m where m.id=$7`, [company, own.scope ?? 'message', own.reference ?? 'DOC', outcome, ack, hash('svar'), source])
    }
    const firstLine = async (message: string, index = 0) => (await query<{ l: string }>(`select gridex_received_sources.permission_partition_wire_v1(raw_payload)#>>array['objects',$2::text,'firstLineIndex'] l from ediel_messages where id=$1`, [message, String(index)]))[0].l

    it('stängningen nekas, sidan får meddelandet, och efter införandet är slutbeskedet mottaget', async () => {
      const permission = await openPermission(VH)
      await consent(permission)
      const message = await arrives(permission)
      expect(await close(permission)).toEqual(REFUSED)
      expect(await states(permission)).toEqual([{ permissionId: permission.id, closure: null, approved: true, rejected: false, answer: null, ended: false, partlyEnded: false, unhandledEnds: [{ messageId: message, receivedAt: expect.any(String), readable: true }] }])
      expect((await rows(permission)).closures).toBe(0)
      expect(await apply(message)).toMatchObject({ applied: true })
      expect(await close(permission)).toEqual({ status: 'held', missing: ['history_delivery_end_received'] })
      expect(await states(permission)).toMatchObject([{ ended: true, unhandledEnds: [] }])
    })
    it.each([
      ['hela meddelandet är avvisat', async (message: string) => answered(message)],
      ['anläggningen är avvisad', async (message: string) => answered(message, { scope: 'object', reference: await firstLine(message) })],
      ['filen är avvisad för syntaxen', async (message: string) => answered(message, { family: 'CONTRL' })],
    ])('%s med en sänd negativ kvittens: stängningen går', async (_name, answer) => {
      const permission = await openPermission(VH)
      await consent(permission)
      await answer(await arrives(permission))
      expect(await states(permission)).toMatchObject([{ unhandledEnds: [] }])
      expect(await close(permission)).toMatchObject({ status: 'closed_locally' })
    })
    it.each([
      ['den negativa kvittensen är inte sänd', async (message: string) => answered(message, { status: 'queued' })],
      ['bara en annan rad är avvisad', async (message: string) => answered(message, { scope: 'object', reference: '9999' })],
      ['kvittensen är positiv men inget är infört', async (message: string) => answered(message, { outcome: 'positive' })],
      ['syntaxsvaret är positivt', async (message: string) => answered(message, { family: 'CONTRL', outcome: 'positive' })],
      ['kvittensen hör till ett annat bolag', async (message: string) => answered(message, { company: B })],
    ])('%s: stängningen nekas', async (_name, answer) => {
      const permission = await openPermission(VH)
      await consent(permission)
      await answer(await arrives(permission))
      expect(await close(permission)).toEqual(REFUSED)
    })
    it('samma avvisade fil igen hindrar inte, men en ny fil gör det', async () => {
      const permission = await openPermission(VH)
      await consent(permission)
      const message = await arrives(permission)
      await answered(message)
      await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,customer_id) select gen_random_uuid(),company_id,environment,direction,message_family,message_code,raw_payload,status,customer_id from ediel_messages where id=$1`, [message])
      expect(await states(permission)).toMatchObject([{ unhandledEnds: [] }])
      await arrives(permission)
      expect(await close(permission)).toEqual(REFUSED)
    })
    it('två anläggningar, bara den ena avvisad: den andra hindrar', async () => {
      const permission = await openPermission({ ...VH, points: 2 })
      await consent(permission)
      const message = await arrives(permission)
      await answered(message, { scope: 'object', reference: await firstLine(message, 0) })
      expect(await close(permission)).toEqual(REFUSED)
      await answered(message, { scope: 'object', reference: await firstLine(message, 1) })
      expect(await close(permission)).toMatchObject({ status: 'closed_locally' })
    })
    it.each<[string, (permission: Permission) => Promise<unknown>]>([
      ['ett annat ärende', permission => arrives({ ...permission, li: `LI-${++serial}` })],
      ['en annan anläggning', permission => arrives(permission, objects(permission, ['735999000099999999']))],
      ['ett annat bolag', permission => arrives({ ...permission, company: B })],
      ['ett återtaget avslut', permission => arrives(permission, objects(permission).map(own => ({ ...own, reason: 'Z24' })))],
      ['en annan miljö', async permission => { await seed(`update ediel_messages set environment='production' where id=$1`, [await arrives(permission)]) }],
    ])('%s hindrar inte', async (_name, other) => {
      const permission = await openPermission(VH)
      await consent(permission)
      await other(permission)
      expect(await close(permission)).toMatchObject({ status: 'closed_locally' })
    })
    describe('ett Z15 som inte går att tolka', () => {
      const UNREADABLE = { status: 'held', missing: ['history_delivery_end_unreadable'] }
      /** Filen som den kom, utan prövning: den har aldrig gått att tolka. */
      async function broken(permission: Permission, change: (raw: string) => string) {
        const source = await arrives(permission), message = randomUUID()
        const [{ raw }] = await query<{ raw: string }>('select raw_payload raw from ediel_messages where id=$1', [source])
        await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status) values($1,$2,'test','inbound','PRODAT','Z15',$3,'received')`, [message, permission.company, change(raw)])
        // Den hela filen var bara underlag för den trasiga.
        await answered(source, { company: permission.company })
        expect(change(raw)).not.toBe(raw)
        expect(await query('select gridex_received_sources.permission_partition_wire_v1(raw_payload) w from ediel_messages where id=$1', [message])).toEqual([{ w: null }])
        return message
      }
      const cut = (raw: string) => raw.slice(0, raw.lastIndexOf('RFF+LI:')) + /RFF\+LI:[^']*/.exec(raw.slice(raw.lastIndexOf('RFF+LI:')))![0]
      const DAMAGE: [string, (raw: string) => string][] = [
        ['avkapad', cut],
        ['skräp före', raw => `Hej\r\n${raw}`],
        ['fel kod i NAD', raw => raw.replace(/(NAD\+FR\+[^:']*):160/, '$1:999')],
      ]
      it.each(DAMAGE)('%s: stängningen nekas och sidan får meddelandet', async (_name, change) => {
        const permission = await openPermission(VH)
        await consent(permission)
        const message = await broken(permission, change)
        expect(await close(permission)).toEqual(UNREADABLE)
        expect(await states(permission)).toMatchObject([{ closure: null, unhandledEnds: [{ messageId: message, readable: false }] }])
        expect((await rows(permission)).closures).toBe(0)
      })
      it.each([['CONTRL'], ['APERAK']])('en sänd negativ %s på filen: stängningen går, men inte förrän den är sänd', async family => {
        const permission = await openPermission(VH)
        await consent(permission)
        const message = await broken(permission, cut)
        // Kvittens på en fil som inte går att tolka har ingen omfattning per anläggning.
        const reply = (status: string, outcome: string) => seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,message_sent_at,related_message_id,ack_outcome,transaction_reference)
          select i,$1,'test','outbound',$2,$2,'svar',$3,$4,$5,$6,i::text from gen_random_uuid() i`, [permission.company, family, status, status === 'sent' ? new Date() : null, message, outcome])
        await reply('queued', 'negative')
        expect(await close(permission)).toEqual(UNREADABLE)
        await seed('delete from ediel_messages where related_message_id=$1', [message])
        await reply('sent', 'positive')
        expect(await close(permission)).toEqual(UNREADABLE)
        await seed('delete from ediel_messages where related_message_id=$1', [message])
        await reply('sent', 'negative')
        expect(await close(permission)).toMatchObject({ status: 'closed_locally' })
      })
      it.each<[string, (permission: Permission) => Permission]>([
        ['ett annat bolag', permission => ({ ...permission, company: B })],
        ['en annan referens', permission => ({ ...permission, li: `LI-${++serial}` })],
        ['en längre referens som börjar likadant', permission => ({ ...permission, li: `${permission.li}-2` })],
        ['en längre referens som slutar likadant', permission => ({ ...permission, li: `X${permission.li}` })],
      ])('%s hindrar inte', async (_name, other) => {
        const permission = await openPermission(VH)
        await consent(permission)
        for (const [, change] of DAMAGE) await broken(other(permission), change)
        expect(await close(permission)).toMatchObject({ status: 'closed_locally' })
      })
      it('en referens med särskilda tecken hittas även när filen skriver om dem', async () => {
        const permission = await openPermission(VH), own = ++serial, li = `A+B:(${own})`
        await consent(permission)
        await seed('update metering_permissions set rff_li_reference=$1 where id=$2', [li, permission.id])
        await broken(permission, raw => cut(raw).replaceAll(permission.li, `A?+B?:(${own}0)`))
        expect(await states(permission)).toMatchObject([{ unhandledEnds: [] }])
        const message = await broken(permission, raw => cut(raw).replaceAll(permission.li, `A?+B?:(${own})`))
        expect(await states(permission)).toMatchObject([{ unhandledEnds: [{ messageId: message, readable: false }] }])
      })
    })
    it('läget är bara det egna bolagets och bara servern får läsa det', async () => {
      const permission = await openPermission(VH)
      await arrives(permission)
      expect(await states(permission, B)).toEqual([])
      expect(await query(`select r,f from unnest(array['anon','authenticated','service_role']) r, unnest(array['public.ediel_history_permission_states_v1(uuid,uuid[])','gridex_service_permission.unhandled_history_ends_v1(uuid,uuid)','gridex_service_permission.unapplied_history_messages_v1(uuid,uuid,text)','gridex_service_permission.history_request_answer_v1(uuid,uuid)']) f where has_function_privilege(r,f,'execute')`))
        .toEqual([{ r: 'service_role', f: 'public.ediel_history_permission_states_v1(uuid,uuid[])' }])
    })
    describe('en begäran som inte var besvarad vid stängningen', () => {
      const denial = (permission: Permission, status = 'A13') => permission.points.map(point => ({ point, reason: 'Z96', end: permission.end, status }))
      async function closedRequest() {
        const permission = await openPermission({ ...VH, answered: false }), { assignment } = await consent(permission)
        // Kopplingen mellan begäran och uppdraget, som sändvägen sparar den.
        await seed(`insert into gridex_service_permission.origins(intent_id,company_id,assignment_id,permission_id,actor_user_id,message_code,command_key,basis) values(gen_random_uuid(),$1,$2,$3,$4,'Z13','z13','{}')`, [A, assignment, permission.id, ACTOR_A])
        expect(await close(permission)).toMatchObject({ status: 'closed_locally' })
        expect(await states(permission)).toMatchObject([{ closure: { awaitingAnswer: true }, approved: false, rejected: false, ended: false, partlyEnded: false, answer: 'none' }])
        return permission
      }
      it.each([['A13', 'rejected_active'], ['A76', 'rejected_passive_timeout']])('nätföretaget nekar (Z14 %s): läget är nekat, inte öppet', async (status, stored) => {
        const permission = await closedRequest()
        expect((await receive('Z14', permission, denial(permission, status))).result).toMatchObject({ applied: true, status: stored })
        expect(await states(permission)).toMatchObject([{ approved: false, rejected: true, answer: null }])
      })
      it.each<[string, (permission: Permission) => Own[]]>([
        ['ett nekande', denial],
        ['ett godkännande', permission => permission.points.map(point => ({ point, reason: 'S18', end: permission.end, status: 'A74' }))],
      ])('%s har kommit men är inte infört: svaret väntar tills det är infört', async (_name, own) => {
        const permission = await closedRequest(), message = await inbound('Z14', permission, own(permission))
        expect(await states(permission)).toMatchObject([{ approved: false, rejected: false, answer: 'received' }])
        expect(await apply(message)).toMatchObject({ applied: true })
        expect(await states(permission)).toMatchObject([{ answer: null }])
      })
      it('vi har avvisat svaret: det räknas först när kvittensen är sänd, och ett nytt svar väntar igen', async () => {
        const permission = await closedRequest(), message = await inbound('Z14', permission, denial(permission))
        await answered(message, { status: 'queued' })
        expect(await states(permission)).toMatchObject([{ answer: 'received' }])
        await seed(`update ediel_messages set status='sent',message_sent_at=now() where related_message_id=$1`, [message])
        expect(await states(permission)).toMatchObject([{ answer: 'answer_refused' }])
        await inbound('Z14', permission, denial(permission))
        expect(await states(permission)).toMatchObject([{ answer: 'received' }])
      })
      it('ett svar som inte går att tolka väntar också på granskning', async () => {
        const permission = await closedRequest(), raw = `Hej\r\n${wire('Z14', permission.li, A, denial(permission))}`
        await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status) values(gen_random_uuid(),$1,'test','inbound','PRODAT','Z14',$2,'received')`, [A, raw])
        expect(await query('select gridex_received_sources.permission_partition_wire_v1($1) w', [raw])).toEqual([{ w: null }])
        expect(await states(permission)).toMatchObject([{ answer: 'received' }])
      })
      it.each<[string, (permission: Permission) => Permission]>([
        ['ett annat bolag', permission => ({ ...permission, company: B })],
        ['ett annat ärende', permission => ({ ...permission, li: `LI-${++serial}` })],
      ])('ett svar till %s räknas inte', async (_name, other) => {
        const permission = await closedRequest()
        await inbound('Z14', other(permission), denial(permission))
        expect(await states(permission)).toMatchObject([{ answer: 'none' }])
      })
    })
    it('efter stängningen: ett nytt slutbesked syns, och när det är infört är tillståndet avslutat', async () => {
      const permission = await openPermission({ ...VH, points: 2 })
      await consent(permission)
      await close(permission)
      const closure = { reason: 'Z15VH har inte kommit.', closedAt: expect.any(String), awaitingAnswer: false }
      expect((await ends(permission, [permission.points[0]], ENDING, 'B77')).result).toMatchObject({ applied: true })
      expect(await states(permission)).toMatchObject([{ closure, ended: false, partlyEnded: true, unhandledEnds: [] }])
      const message = await arrives(permission, objects(permission, [permission.points[1]]))
      expect(await states(permission)).toMatchObject([{ closure, unhandledEnds: [{ messageId: message }] }])
      await apply(message)
      expect(await states(permission)).toMatchObject([{ closure, ended: true, partlyEnded: false, unhandledEnds: [] }])
    })
  })
  it('Z15C efter ett sent Z15VH öppnar historiken igen, även när vi har stängt', async () => {
    const permission = await openPermission(VH)
    await consent(permission)
    await close(permission)
    await ends(permission, permission.points, ENDING, 'B77')
    expect((await withdraws(permission, permission.points, ENDING, 'B77')).result).toMatchObject({ applied: true, status: 'active' })
    expect(await delivery(permission)).toBe('approved_or_receiving')
    expect((await state(permission)).data_erase_at).toBeNull()
  })
  it('ett nytt godkänt tillstånd för samma anläggning: ett sent Z15VH träffar bara det gamla', async () => {
    const first = await openPermission(VH)
    await consent(first)
    await close(first)
    const second: Permission = { ...first, id: randomUUID(), li: `LI-${++serial}` }, requested = second.points.map(point => ({ point, reason: 'S18', end: second.end, permissionId: 'PERM-NY' }))
    const z13 = await outbound('Z13', second, requested)
    await seed(`insert into metering_permissions(id,company_id,customer_id,status,source_z13_message_id,outbound_z13_message_id,rff_li_reference,grid_owner_ediel_id) values($1,$2,$3,'z13_sent',$4,$4,$5,$6)`, [second.id, A, CUSTOMER_A, z13, second.li, DSO])
    expect((await receive('Z14', second, requested.map(own => ({ ...own, status: 'A74' })))).result).toMatchObject({ applied: true, status: 'active', permissionId: second.id })
    const untouched = await snapshot(second)
    expect((await ends(first, first.points, ENDING, 'B77')).result).toMatchObject({ applied: true, permissionId: first.id })
    expect(await snapshot(second)).toEqual(untouched)
    expect(await delivery(first)).toBe('historical_delivery_closed')
  })
  it('ett annat bolag kan inte stänga', async () => {
    const permission = await openPermission(VH)
    await consent(permission)
    await expect(close(permission, B)).rejects.toThrow('ediel_service_manual_permission_not_owned')
    expect((await rows(permission)).closures).toBe(0)
  })
})
