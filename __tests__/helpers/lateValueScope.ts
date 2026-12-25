// r4456: NY.42, NY.46
// Full canonical schema, synthetic parties. The transport receipt, application
// assessment and inbound identity come from the Z15C fixture.
import { createHash, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest'
import { createFullCanonicalDatabase } from './fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './forwardMigration'

const id = (n: number) => `d1700000-0000-4000-8000-${String(n).padStart(12, '0')}`
const C = id(20), ACTOR_C = id(21), CUSTOMER_C = id(22), A = id(1), B = id(2), ACTOR_A = id(3), ACTOR_B = id(4), READER = id(5), READER_COMPANY = id(6), CUSTOMER_A = id(7), CUSTOMER_B = id(8)
const ESCO: Record<string, string> = { [A]: '12345', [B]: '67890', [C]: '21660' }
const ACTOR: Record<string, string> = { [A]: ACTOR_A, [B]: ACTOR_B, [C]: ACTOR_C }
const CUSTOMER: Record<string, string> = { [A]: CUSTOMER_A, [B]: CUSTOMER_B, [C]: CUSTOMER_C }
const DSO = '54321', PRODUCT = '8716867000030'
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

type Envelope = { date: string; association: string }
type Own = { frequency?: string, point: string, start?: string, end?: string | null, status?: string, reason?: string, permissionEnd?: string, endReason?: string, permissionId?: string }
type Permission = { customer?: string, id: string, li: string, company: string, mode: string, points: string[], end: string | null }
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

function wire(code: string, li: string, company: string, objects: Own[], customer = CUSTOMER[company], envelope = { date: '270110', association: 'E2SE6A' }) {
  const outbound = code === 'Z13' || code === 'Z18', sender = outbound ? ESCO[company] : DSO, receiver = outbound ? DSO : ESCO[company]
  const segments = [`UNB+UNOC:3+${sender}:14+${receiver}:14+${envelope.date}:1200+I++23-DGI-PRODAT`, `UNH+M+PRODAT:D:97A:UN:${envelope.association}`, `BGM+${code}+DOC${++serial}+9`,
    `NAD+FR+${sender}:160:SVK`, `NAD+DO+${receiver}:160:SVK`, ...objects.flatMap((own, i) => [
      `LIN+${i + 1}++${own.point}:::9`, `RFF+LI:${li}`, 'RFF+Z05:TES', `RFF+Z09:${own.permissionId ?? `PERM-${own.point.slice(-5)}`}`, customer === CUSTOMER[company] ? 'NAD+UD+PERSON-A:SE1:260' : 'NAD+UD+PERSON-NEW:SE1:260', 'CCI++Z13', `CAV+${own.reason ?? 'S17'}`,
      ...(own.status ? ['CCI++Z23', `CAV+${own.status}`] : []), `DTM+90:${own.start ?? '202601010000'}:203`, ...(own.end === null ? [] : [`DTM+91:${own.end ?? '202801010000'}:203`]),
      ...(own.permissionEnd ? [`DTM+164:${own.permissionEnd}:203`] : []), ...(own.endReason ? ['CCI++Z25', `CAV+${own.endReason}`] : []), ...(own.frequency ? ['CCI++Z12', `CAV+:::${own.frequency}`] : []), 'CCI++Z14', `CAV+::::${PRODUCT}`]), 'UNT', 'UNZ+1+I']
  segments[segments.length - 2] = `UNT+${segments.length - 2}+M`
  return `${segments.join("'")}'`
}

async function outbound(code: string, permission: Pick<Permission, 'li' | 'company' | 'customer'>, objects: Own[], status = 'sent', envelope?: Envelope) {
  const message = randomUUID(), raw = wire(code, permission.li, permission.company, objects, permission.customer, envelope)
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,message_sent_at,immutable_rendered_at,immutable_payload_hash,customer_id)
    values($1,$2,'test','outbound','PRODAT',$3,$4,$5,now(),now(),$6,$7)`, [message, permission.company, code, raw, status, hash(raw), permission.customer ?? CUSTOMER[permission.company]])
  return message
}
async function inbound(code: string, permission: Pick<Permission, 'li' | 'company' | 'customer'>, objects: Own[], envelope?: Envelope) {
  const message = randomUUID(), assessment = randomUUID(), raw = wire(code, permission.li, permission.company, objects, permission.customer, envelope), company = permission.company
  const [{ w }] = await query<{ w: { objects: { firstLineIndex: number, point: string, identityAgency: string }[] } }>('select gridex_received_sources.permission_partition_wire_v1($1) w', [raw])
  const scopes = w.objects.map((o, i) => ({ messageIndex: 0, messageReference: 'M', objectId: o.point, identityAgency: o.identityAgency,
    registers: [{ lineIndex: i, lineNumber: String(i + 1), registerIndex: null, registerPosition: 0, segmentIndex: o.firstLineIndex }] }))
  const facts = JSON.stringify({ syntaxDecision: 'accepted', functionalDecision: 'accepted', applicationDecision: 'accepted', rulePackEvidence: { declared: 'fixture' },
    registerValidation: { owner: 'validateProdatRegisterPolicy', coverage: 'canonical_register_only', objects: scopes.map(scope => ({ ...scope, disposition: 'accepted', reasons: [] })) } })
  const application = JSON.stringify({ version: 1, owner: 'canonical-prodat-application-all-v1', coverage: 'canonical_own_application_only', sourcePayloadHash: hash(raw), headerDecision: 'accepted',
    objects: scopes.map(scope => ({ ...scope, applicationDecision: 'accepted', reasonCodes: [] })) })
  const responses = JSON.stringify({ responses: scopes.map(scope => ({ scope: 'object', lineIndex: scope.registers[0].segmentIndex, ercCode: '100' })) })
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,customer_id) values($1,$2,'test','inbound','PRODAT',$3,$4,'received',$5)`,
    [message, company, code, raw, permission.customer ?? CUSTOMER[company]])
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
async function openPermission(input: { customer?: string, start?: string, permissionId?: string, mode?: string, points?: number, end?: string | null, company?: string, answered?: false, facilities?: string[], envelope?: Envelope } = {}): Promise<Permission> {
  const mode = input.mode ?? 'S17', company = input.company ?? A, end = input.end === undefined ? '202801010000' : input.end
  const customer = input.customer ?? CUSTOMER[company]
  const permission: Permission = { customer, id: randomUUID(), li: `LI-${++serial}`, company, mode, end, points: input.facilities ?? Array.from({ length: input.points ?? 1 }, () => `7359990000${String(++serial).padStart(8, '0')}`) }
  const requested = permission.points.map(point => ({ point, reason: mode, end, start: input.start, permissionId: input.permissionId }))
  const z13 = await outbound('Z13', permission, requested, 'sent', input.envelope)
  await seed(`insert into metering_permissions(id,company_id,customer_id,status,source_z13_message_id,outbound_z13_message_id,rff_li_reference,grid_owner_ediel_id) values($1,$2,$3,'z13_sent',$4,$4,$5,$6)`,
    [permission.id, company, customer, z13, permission.li, DSO])
  for (const point of permission.points) await seed(`insert into metering_points(id,company_id,customer_id,site_id,metering_point_id) select gen_random_uuid(),$1,$2,$3,$4 where not exists(select from metering_points where company_id=$1 and metering_point_id=$4)`, [company, customer, id(9), point])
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
async function consent(permission: Permission, points = permission.points, own: { assigned?: string[], status?: string, grant?: string | null, assignment?: string, profile?: string } = {}) {
  const assignment = own.assignment ?? randomUUID(), link = randomUUID(), grant = randomUUID()
  await seed(`insert into ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,actor_profile_id,customer_id,dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,data_start,valid_from,status,scope_basis_version)
    values($1,$2,$3,$4,$5,$6,$7,'test',$8,'analys',$9,$10,array['quantity'],'2026-01-01Z','2026-01-01Z',$11,1)`,
  [assignment, permission.company, READER_COMPANY, randomUUID(), own.profile ?? randomUUID(), permission.customer ?? CUSTOMER[permission.company], randomUUID(), permission.mode === 'S18' ? 'VH' : 'V', own.assigned ?? permission.points, [PRODUCT], own.status ?? 'active'])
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
const revoke = async (permission: Permission, given: { assignment: string, grant: string }, effectiveAt?: string) => {
  const [{ v }] = await query<{ v: { a: number, g: number } }>(`select jsonb_build_object('a',(select version from ediel_service_assignments where id=$1),'g',(select version from ediel_data_access_grants where id=$2)) v`, [given.assignment, given.grant])
  const [{ r }] = await asService<{ r: { status: string } }>('select public.ediel_service_administration_command_v1($1,$2,$3) r', [permission.company, ACTOR[permission.company],
    { action: 'revoke_grant', commandId: randomUUID(), assignmentId: given.assignment, expectedVersion: v.a, grantId: given.grant, expectedGrantVersion: v.g, fields: effectiveAt ? { revocation_effective_at:effectiveAt, revocation_source_reference:'test' } : {} }])
  expect(r.status).toBe('revoked')
}

export function setupLateValueScope(extraMigrations: string[] = []) {
beforeAll(async () => {
  // Registreringar och beviljanden i beforeAll måste föregå provens
  // första prövning, även när värddatorn har passerat januari 2027.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-21T08:59:00Z') })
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
      $$ select jsonb_build_object('actorRole','energy_service_company','legalEdielId',case p_company_id when '${A}' then '${ESCO[A]}' when '${C}' then '${ESCO[C]}' else '${ESCO[B]}' end,'environment',m.environment,'family',m.message_family,'code',m.message_code)
         from public.ediel_messages m where m.id=p_message_id and m.company_id=p_company_id $$`)
  await seed(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [[ACTOR_A, ACTOR_B, ACTOR_C, READER]])
  await seed(`insert into user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [[ACTOR_A, ACTOR_B, ACTOR_C, READER]])
  await seed(`insert into companies(id,name,status) values($1,'ALFA','active'),($2,'BETA','active'),($3,'LASARE','active')`, [A, B, READER_COMPANY])
  await seed(`insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values($1,$2,'member','active',true,now()),($3,$4,'member','active',true,now()),($5,$6,'member','active',true,now())`,
    [A, ACTOR_A, B, ACTOR_B, READER_COMPANY, READER])
  await seed(`insert into permissions(key,name,is_active) values('metering.write','metering.write',true),('metering.read','metering.read',true) on conflict do nothing`)
  await seed(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select m.u,m.c,p.id,p.key,'allow','active',true
    from (values($1::uuid,$2::uuid,'metering.write'),($3,$4,'metering.write'),($5,$6,'metering.read')) m(u,c,k) join permissions p on p.key=m.k`, [ACTOR_A, A, ACTOR_B, B, READER, READER_COMPANY])
  await seed(`insert into customers(id,company_id,customer_type,status,customer_number,full_name) values($1,$2,'private','active','K-1','Testkund A'),($3,$4,'private','active','K-2','Testkund B')`, [CUSTOMER_A, A, CUSTOMER_B, B])
  await seed("insert into companies(id,name,status) values($1,'Egen elhandel','active')",[C])
  await seed("insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values($1,$2,'member','active',true,now())",[C,ACTOR_C])
  await seed("insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select $1,$2,id,key,'allow','active',true from permissions where key='metering.write'",[ACTOR_C,C])
  await seed("insert into customers(id,company_id,customer_type,status,customer_number,full_name) values($1,$2,'private','active','K-3','Testkund C')",[CUSTOMER_C,C])
  for (const name of ['20270120170000_metering_permission_locks','20270120170001_metering_locked_reads',
    '20270120190000_late_value_scope',...extraMigrations]) await applyForwardMigration(db,name)
}, 300_000)
afterAll(async () => { vi.useRealTimers(); await db?.close() })
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-21T09:00:00Z') }) })
afterEach(() => { vi.useRealTimers() })
}

export { db, id, query, seed, asService, at, hash, wire, inbound, outbound, apply, receive, openPermission, ends, withdraws, state,
  reviews, answerBasis, consent, endAssignment, terminationEvidence, revoke, A, B, C, ACTOR_A, ACTOR_B, ACTOR_C, READER, READER_COMPANY,
  CUSTOMER_A, CUSTOMER_B, CUSTOMER_C, ESCO, ACTOR, CUSTOMER, DSO, PRODUCT, ENDING }
export type { Permission, Own, Result, State, Review }

const network = id(200)
const provider: Record<string,string> = { [A]:id(201), [B]:id(202), [C]:id(203) }

function setupApproval() {
beforeAll(async () => {
  // Synthetic reviews. Approvals, publication, revocation, histories, identity
  // checks and market transitions run through the canonical database.
  await db.exec(`create or replace function public.ediel_service_assignment_assessment_v1(
    p_provider_company_id uuid, p_assignment_id uuid) returns jsonb language sql as $$
    select case when exists(select from public.ediel_service_assignments a
      join gridex_service_administration.scope_versions sv on sv.company_id=a.company_id and sv.assignment_id=a.id
        and sv.scope_basis_version=a.scope_basis_version and sv.scope=gridex_service_administration.scope_v1(a)
      where a.company_id=p_provider_company_id and a.id=p_assignment_id and a.status='active')
      then '{"status":"authorized"}'::jsonb else '{"status":"held"}'::jsonb end $$`)
  for (const company of [A,B,C]) await seed(`insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value)
    values ($1,'test',$2,'EdielId',$3)`,[company,provider[company],ESCO[company]])
  await seed("insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ($1,'EdielId',$2,true)",[network,DSO])
})
}
type Receipt = { status:string, assignmentVersion:number, grantVersion:number, grantId:string }
async function publish(p: Permission, options: { assignment?: string, profile?: string, dataStart?: string } = {}) {
  const { assignment, link } = await consent(p,p.points,{grant:null,status:'held',assignment:options.assignment,profile:options.profile})
  await seed('update ediel_service_assignments set provider_actor_id=$1,dso_actor_id=$2 where id=$3',[provider[p.company],network,assignment])
  await seed(`insert into gridex_service_administration.scope_versions(company_id,assignment_id,scope_basis_version,scope)
    select company_id,id,scope_basis_version,gridex_service_administration.scope_v1(a) from ediel_service_assignments a where id=$1`,[assignment])
  const command = async (input:object) => (await asService<{r:Receipt}>('select public.ediel_service_administration_command_v1($1,$2,$3) r',
    [p.company,ACTOR[p.company],{commandId:randomUUID(),assignmentId:assignment,fields:{},...input}]))[0].r
  expect((await command({action:'approve_assignment',expectedVersion:1})).status).toBe('approved_waiting_permission')
  const g = await command({action:'create_grant',expectedVersion:2,fields:{
    permission_link_id:link,object_ids:p.points,product_ids:[PRODUCT],fields:['quantity'],
    data_start:options.dataStart ?? '2026-01-01T00:00:00Z',data_end:'2027-01-01T00:00:00Z',valid_from:'2026-01-01T00:00:00Z',
  }})
  expect((await command({action:'publish_grant',expectedVersion:g.assignmentVersion,grantId:g.grantId,expectedGrantVersion:g.grantVersion})).status).toBe('active')
  const [{profile}] = await query<{profile:string}>('select actor_profile_id profile from ediel_service_assignments where id=$1',[assignment])
  return {assignment,grant:g.grantId,profile}
}

export { publish, setupApproval, provider, network }
