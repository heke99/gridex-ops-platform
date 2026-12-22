// r4456: NY.44, R5.15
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
const withdraws = (permission: Permission, points = permission.points, permissionEnd = ENDING, endReason = 'E37') => receive('Z15', permission,
  points.map(point => ({ point, reason: 'Z24', end: permission.end, status: 'A74', permissionEnd, endReason })))

async function state(permission: Permission): Promise<State> {
  const [row] = await query<State>(`select p.status,p.data_erase_at,p.data_erased_at,p.approved_end_at,p.market_state_version::int market_state_version,
    (select jsonb_agg(jsonb_build_object('facility_id',s.facility_id,'status',s.status,'end_at',s.end_at,'permission_end_at',s.permission_end_at) order by s.facility_id)
      from metering_permission_sites s where s.metering_permission_id=p.id) sites from metering_permissions p where p.id=$1`, [permission.id])
  return row
}
const reviews = (message: string) => query<Review>(`select company_id,environment,status,subject_key,metering_point_id,input_refs,outcome from ediel_rule_reviews where rule_id='NY.44' and input_refs->>'edielMessageId'=$1 order by subject_key`, [message])
/** Underlaget för positiv APERAK: skrivarens eget, beständiga kvitto per anläggning. */
const answerBasis = async (message: string, company = A) => (await query<{ r: unknown[] }>('select gridex_received_sources.committed_permission_effects_v1($1,$2,null) r', [company, message]))[0].r

/** Ett uppdrag hos oss med ett aktivt medgivande för de angivna anläggningarna. */
async function consent(permission: Permission, points = permission.points) {
  const assignment = randomUUID(), link = randomUUID(), grant = randomUUID()
  await seed(`insert into ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,actor_profile_id,customer_id,dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,data_start,valid_from,status,scope_basis_version)
    values($1,$2,$3,$4,$5,$6,$7,'test',$8,'analys',$9,$10,array['quantity'],'2026-01-01Z','2026-01-01Z','active',1)`,
  [assignment, permission.company, READER_COMPANY, randomUUID(), randomUUID(), CUSTOMER[permission.company], randomUUID(), permission.mode === 'S18' ? 'VH' : 'V', permission.points, [PRODUCT]])
  await seed('insert into ediel_assignment_permission_links(id,company_id,assignment_id,permission_id) values($1,$2,$3,$4)', [link, permission.company, assignment, permission.id])
  await seed(`insert into ediel_data_access_grants(id,company_id,beneficiary_company_id,assignment_id,permission_link_id,object_ids,product_ids,fields,purpose,data_start,valid_from,status)
    values($1,$2,$3,$4,$5,$6,$7,array['quantity'],'analys','2026-01-01Z','2026-01-01Z','active')`, [grant, permission.company, READER_COMPANY, assignment, link, points, [PRODUCT]])
  return { assignment, link, grant }
}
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
    metering_point_id: expect.any(String), input_refs: { edielMessageId: message, permissionId: permission.id, segmentIndex: expect.any(Number) }, outcome: { result: reason } }])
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
    await expectStaysClosed(permission, 'z15c_customer_revoked')
  })
  it('när kunden återkallade före avslutet', async () => {
    const permission = await openPermission(), given = await consent(permission)
    await revoke(permission, given)
    await ends(permission)
    await expectStaysClosed(permission, 'z15c_customer_revoked')
  })
  it('när återkallelsen är styrkt hos oss men uppdraget ännu inte är avslutat', async () => {
    const permission = await openPermission(), given = await consent(permission)
    await ends(permission)
    await seed(`insert into ediel_service_evidence(company_id,assignment_id,kind,source_reference,source_sha256,source_version,valid_from,status,approved_by,approved_at,approved_assignment_version,permission_termination_reason,permission_termination_at)
      values($1,$2,'service_contract','aterkallelse',$3,'1','2026-01-01Z','verified',$4,now(),1,'B79',now())`, [A, given.assignment, hash('aterkallelse'), ACTOR_A])
    await expectStaysClosed(permission, 'z15c_customer_revoked')
  })
  it('när tjänsteavtalet har upphört', async () => {
    const permission = await openPermission(), given = await consent(permission)
    await ends(permission)
    const [{ r }] = await query<{ r: { status: string } }>(`select gridex_service_administration.coordinate_before_manual_resolution_v1($1,$2,$3,1,'end_assignment') r`, [A, given.assignment, ACTOR_A])
    expect(r.status).toBe('market_termination_required')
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
  it('ett kommande avslut står kvar: tillståndet är öppet till dagen avslutet gäller och stängs då', async () => {
    const permission = await openPermission(), given = await consent(permission)
    await ends(permission, permission.points, '202702010000')
    await revoke(permission, given)
    const pending = await state(permission), { message, result } = await withdraws(permission, permission.points, '202702010000')
    expect(result).toMatchObject({ applied: true, status: 'active' })
    expect(await state(permission)).toEqual({ ...pending, market_state_version: pending.market_state_version + 1 })
    expect(await reviews(message)).toMatchObject([{ outcome: { result: 'z15c_customer_revoked' } }])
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
    expect(alarms).toMatchObject([{ metering_point_id: point.id, outcome: { result: 'z15c_customer_revoked' } }])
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
    const message = await expectStaysClosed(permission, 'z15c_customer_revoked'), before = await state(permission)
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
    expect(await reviews(again.message)).toMatchObject([{ status: 'action_required', outcome: { result: 'z15c_ending_not_matched' } }])
  })
  it('en Z15C med ett annat datum än avslutet öppnar inget och larmar', async () => {
    const permission = await openPermission()
    await ends(permission)
    const closed = await state(permission), { message, result } = await withdraws(permission, permission.points, '202701210000')
    expect(result).toMatchObject({ applied: false, manifest: [{ status: 'held', reason: 'z15c_original_ending_not_bound' }] })
    expect(await state(permission)).toEqual(closed)
    expect(await reviews(message)).toMatchObject([{ company_id: A, outcome: { result: 'z15c_ending_not_matched' } }])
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
    await expectStaysClosed(permission, 'z15c_customer_revoked')
    expect(await delivery(permission)).toEqual({ state: 'historical_delivery_closed', restored: 0 })
  })
  it('S: ett tillstånd för energidelning öppnas inte av Z15C utan går till en handläggare', async () => {
    const permission: Permission = { id: randomUUID(), li: `LI-${++serial}`, company: A, mode: 'S19', end: '202801010000', points: [`7359990000${String(++serial).padStart(8, '0')}`] }
    const z13 = await outbound('Z13', permission, [{ point: permission.points[0], reason: 'S19' }])
    await seed(`insert into metering_permissions(id,company_id,customer_id,status,source_z13_message_id,outbound_z13_message_id,rff_li_reference,grid_owner_ediel_id) values($1,$2,$3,'ended',$4,$4,$5,$6)`, [permission.id, A, CUSTOMER_A, z13, permission.li, DSO])
    const { message, result } = await withdraws(permission)
    expect(result).toMatchObject({ applied: false, manifest: [{ status: 'held', reason: 'permission_original_customer_scope_unavailable' }] })
    expect((await state(permission)).status).toBe('ended')
    expect(await reviews(message)).toMatchObject([{ outcome: { result: 'z15c_ending_not_matched' } }])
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
    await expectStaysClosed(permission, 'z15c_customer_revoked')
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
    await db.exec(readFileSync(MIGRATION, 'utf8'))
    expect(await state(stale)).toMatchObject({ status: 'active', data_erase_at: null })
    expect((await state(agreed)).data_erase_at).toEqual(new Date('2027-09-01Z'))
    expect(await state(closed)).toEqual(kept)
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
    expect(await query<{ n: number }>(`select count(*)::int n from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_received_sources' and p.proname like 'z15c_%' and p.proconfig::text like '%search_path=pg_catalog%'`)).toEqual([{ n: 2 }])
  })
  it('kan köras igen utan att ändra skrivaren och vägrar en okänd föregångare', async () => {
    const body = async () => (await query<{ definition: string, prosrc: string, metadata: unknown }>(`select pg_get_functiondef(oid) definition,prosrc,to_jsonb(p)-'prosrc' metadata from pg_proc p where oid=$1::regprocedure`, [signature]))[0]
    const before = await body()
    await db.exec(readFileSync(MIGRATION, 'utf8'))
    expect(await body()).toEqual(before)
    await db.exec('begin')
    try {
      await db.exec(before.definition.replace(before.prosrc, () => `${before.prosrc}\n-- annan version\n`))
      await expect(db.exec(readFileSync(MIGRATION, 'utf8'))).rejects.toThrow('permission_ny44_predecessor_required')
    } finally { await db.exec('rollback') }
  })
})
