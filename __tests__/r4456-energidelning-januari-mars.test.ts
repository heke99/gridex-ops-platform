// r4456: SV.10, R5.04, D26, NY.04
// Energidelning januari till mars 2027: handläggaren kopplar delningsärendet till ett tjänsteuppdrag,
// och begäran sänds som Z13V med S17 bara när allt är styrkt. Flödet körs mot databasens egna
// funktioner i PGlite med hela exportschemat: koppling, samordning, tidskvitto, reservation, bindning,
// renderare och kontrollen före sändning. Ersatta portar mot andra ägare: vägvalet, lagringen av
// avsikt och utkast och styrkandet av uppdraget. Databasens klocka följer provets. Påhittade parter, inget sänds.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { createEdielMessageIntent } from '@/lib/ediel/intent/intentEngine'
import type { finalizeOutboundDraft, queuePreparedEdielMessage } from '@/lib/ediel/flows/shared'

const ports = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), route: vi.fn(), createIntent: vi.fn(), loadIntent: vi.fn(), finalize: vi.fn(), queue: vi.fn(), message: vi.fn(), actor: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: ports.rpc, from: ports.from } }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: ports.actor }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: ports.route }))
vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: async () => '26.A' }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: ports.createIntent, getEdielMessageIntentById: ports.loadIntent,
  evaluateIntentValidation: () => ({ ok: true }), updateIntentLifecycle: vi.fn() }))
vi.mock('@/lib/cis/db', () => ({ createOutboundRequest: async (input: { sourceId: string }) => ({ id: input.sourceId }) }))
vi.mock('@/lib/ediel/flows/shared', () => ({ finalizeOutboundDraft: ports.finalize, queuePreparedEdielMessage: ports.queue }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: ports.message }))

import { prepareAndQueueServicePermissionZ13 } from '@/lib/ediel/flows/prodatServicePermission'
import { runEnergySharingStartDay, type DueEnergySharingRequest, runDefaultEnergySharingStartDay } from '@/lib/ediel/energySharing/serviceRequest'
import { energySharingStartWindow } from '@/lib/ediel/energySharing/startWindow'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION = '20261230600000_energy_sharing_v_requests'
const uid = (n: number) => `d3100000-0000-4000-8000-${String(n).padStart(12, '0')}`
type Tenant = { company: string, actor: string, provider: string, profile: string, customer: string, ediel: string }
const tenant = (n: number, ediel: string): Tenant => ({ company: uid(n), actor: uid(n + 1), provider: uid(n + 2), profile: uid(n + 3), customer: uid(n + 4), ediel })
const A = tenant(10, '12345'), B = tenant(20, '67890'), OTHER_CUSTOMER = uid(30), DSO = uid(31), READER = uid(33), CLERK = uid(34)
const DSO_EDIEL = '54321', PRODUCT = '8716867000030'
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

vi.setConfig({ testTimeout: 120_000 })
let db: PGlite, serial = 0
const at = (iso: string) => { vi.setSystemTime(new Date(iso)) }
const query = async <T>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows
/** Bara fixturrader: utan främmande nycklar och triggrar. Koden som prövas körs alltid med dem på. */
async function seed(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role = replica')
  try { return await db.query(sql, args) } finally { await db.exec('set session_replication_role = origin') }
}
const SETS = ['gridex_energy_sharing_due_requests_v1', 'gridex_sharing_start_candidates_v1']
/** Som service_role. */
async function rpc(name: string, args: Record<string, unknown>) {
  const call = `public.${name}(${Object.keys(args).map((key, i) => `${key} => $${i + 1}`).join(',')})`
  await db.exec('set role service_role')
  try {
    if (SETS.includes(name)) return { data: await query(`select * from ${call}`, Object.values(args)), error: null }
    return { data: (await query<{ r: unknown }>(`select ${call} r`, Object.values(args)))[0].r, error: null }
  } catch (error) { return { data: null, error } } finally { await db.exec('reset role') }
}
/** Som inloggad användare. */
async function asUser<T>(user: string, sql: string, args: unknown[] = []) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: user, role: 'authenticated' })])
  await db.exec('set role authenticated')
  try { return await query<T>(sql, args) } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`) }
}
function from(table: string) {
  const where: string[] = [], args: unknown[] = []
  let columns = '*', limit = ''
  const compare = (column: string, operator: string, value: unknown) => { args.push(value); where.push(`${column} ${operator.replace('?', `$${args.length}`)}`); return chain }
  const run = async () => ({ data: (await query<{ r: Record<string, unknown> }>(`select to_jsonb(x) r from (select ${columns} from public.${table} where ${where.join(' and ')}${limit}) x`, args)).map(row => row.r), error: null })
  const chain = {
    select: (value: string) => { columns = value; return chain }, eq: (column: string, value: unknown) => compare(column, '= ?', value), neq: (column: string, value: unknown) => compare(column, '<> ?', value),
    in: (column: string, value: unknown[]) => compare(`${column}::text`, '= any(?)', value), contains: (column: string, value: unknown) => compare(column, '@> ?', value),
    is: (column: string) => { where.push(`${column} is null`); return chain }, not: (column: string) => { where.push(`${column} is not null`); return chain },
    order: () => chain, limit: (value: number) => { limit = ` limit ${value}`; return chain },
    maybeSingle: async () => { const { data } = await run(); return { data: data[0] ?? null, error: null } },
    then: (resolve: (value: { data: unknown, error: null }) => unknown, reject: (reason: unknown) => unknown) => run().then(resolve, reject),
  }
  return chain
}

/** Ett påhittat organisationsnummer med rätt kontrollsiffra. */
function organisation() {
  const digits = `556${String(++serial).padStart(6, '0')}`
  const sum = [...digits].reduce((total, digit, i) => { const value = Number(digit) * (i % 2 ? 1 : 2); return total + (value > 9 ? value - 9 : value) }, 0)
  return `${digits}${(10 - sum % 10) % 10}`
}
const newPoint = () => `7359990000${String(++serial).padStart(8, '0')}`
const addPoint = (t: Tenant, point: string, own: { customer?: string | null, dso?: string | null, test?: boolean } = {}) => seed(`insert into metering_points(company_id,customer_id,site_id,metering_point_id,ediel_metering_point_id,grid_owner_ediel_id,is_test_data)
  values($1,$2,gen_random_uuid(),$3,$3,$4,$5)`, [t.company, own.customer === undefined ? t.customer : own.customer, point, own.dso === undefined ? DSO_EDIEL : own.dso, own.test ?? true])
const addRole = (t: Tenant, sharingCase: string, point: string, type: string) => seed(`insert into energy_sharing_case_points(company_id,case_id,metering_point_id,point_type,share,valid_from,created_by) values($1,$2,$3,$4,0.5,'2026-01-01',$5)`,
  [t.company, sharingCase, point, type, t.actor])

type Sharing = { tenant: Tenant, assignment: string, case: string, point: string }
type Own = { tenant?: Tenant, start?: string, network?: string | null, method?: string, mode?: 'V' | 'VH', role?: string | null, status?: string, customer?: string, environment?: string, link?: boolean, caseStart?: string | null }
/** Ett ärende och ett uppdrag för samma anläggning. `start` är dagen i fält 302 (UTC+1). */
async function sharing(own: Own = {}): Promise<Sharing> {
  const t = own.tenant ?? A, assignment = randomUUID(), sharingCase = randomUUID(), point = newPoint(), customer = own.customer ?? t.customer, start = `${own.start ?? '2027-02-01'}T00:00:00+01:00`
  await addPoint(t, point)
  await seed(`insert into energy_sharing_cases(id,company_id,customer_id,metering_point_id,status,notified_at,confirmed_at,created_by,sharing_start_date) values($1,$2,$3,$4,$5,'2026-12-01Z','2026-12-02Z',$6,$7)`,
    [sharingCase, t.company, t.customer, point, own.status ?? 'bekraftad', t.actor, own.caseStart === undefined ? own.start ?? '2027-02-01' : own.caseStart])
  if (own.role !== null) await addRole(t, sharingCase, point, own.role ?? 'uttag')
  await seed(`insert into ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,actor_profile_id,customer_id,dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,data_start,data_end,valid_from,status,scope_basis_version)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,'energidelning',$10,$11,array['quantity'],$12,null,'2026-01-01Z','active',1)`,
  [assignment, t.company, READER, t.provider, t.profile, customer, DSO, own.environment ?? 'test', own.mode ?? 'V', [point], [PRODUCT], start])
  await seed(`insert into gridex_service_administration.scope_versions(company_id,assignment_id,scope_basis_version,scope) select company_id,id,1,gridex_service_administration.scope_v1(a) from ediel_service_assignments a where id=$1`, [assignment])
  await seed(`insert into ediel_service_evidence(company_id,assignment_id,kind,source_reference,source_sha256,source_version,valid_from,status,approved_by,approved_at,approved_assignment_version,permission_purpose_code,permission_reporting_frequency,permission_request_grid_area,permission_reporting_term_kind,permission_customer_classification,permission_agreement_reference,permission_requested_method)
    values($1,$2,'end_user_contract','avtal',$3,'1','2026-01-01Z','verified',$4,'2026-01-01Z',1,'B72','D','TES','indefinite','nonprivate','AVTAL-1',$5)`, [t.company, assignment, hash('avtal'), t.actor, own.method ?? 'Z04'])
  await seed(`insert into ediel_service_evidence(company_id,assignment_id,kind,source_reference,source_sha256,source_version,valid_from,status,approved_by,approved_at,approved_assignment_version,permission_network_contract_start)
    values($1,$2,'dso_contract','natavtal',$3,'1','2026-01-01Z','verified',$4,'2026-01-01Z',1,$5)`, [t.company, assignment, hash('natavtal'), t.actor, own.network === undefined ? '2025-01-01' : own.network])
  const m = { tenant: t, assignment, case: sharingCase, point }
  if (own.link !== false) await link(m)
  return m
}
const link = async (m: Sharing, own: { user?: string, company?: string, case?: string } = {}) =>
  (await asUser<{ id: string }>(own.user ?? m.tenant.actor, 'select public.gridex_energy_sharing_link_service_v1($1,$2,$3) id', [own.company ?? m.tenant.company, own.case ?? m.case, m.assignment]))[0].id
const activate = (t: Tenant, own: { environment?: string, from?: string, ediel?: string, edition?: string, code?: string } = {}) => seed(`insert into ediel_energy_sharing_s_activations(company_id,environment,dgi_ediel_id,dgi_role_verification_ref,legal_authority_decision_ref,process_authority_decision_ref,capability_owner_register_ref,individual_test_result_ref,role,purpose,quarter_metering_ref,tested_families,tested_messages,edition,tested_association_code,effective_from,recorded_by)
  values($1,$2,$3,'x','x','x','x','x','DGI','energy_sharing','x',array['PRODAT','APERAK'],array['Z13','Z14','Z15','Z18'],$4,$5,$6,$7)`, [t.company, own.environment ?? 'test', own.ediel ?? t.ediel, own.edition ?? 'P26', own.code ?? 'E2SE6A', own.from ?? '2027-01-01', t.actor])

type Sent = { status: string, missing?: string[], sendDay?: string, message?: { id: string } | null }
const request = async (m: Sharing) => await prepareAndQueueServicePermissionZ13({ providerCompanyId: m.tenant.company, assignmentId: m.assignment, actorUserId: m.tenant.actor, expectedVersion: 1 }) as Sent
async function queued(m: Sharing) {
  const result = await request(m)
  expect(result).toMatchObject({ status: 'queued', message: { id: expect.any(String) } })
  return result.message!.id
}
const wire = async (id: string) => (await query<{ raw_payload: string }>('select raw_payload from ediel_messages where id=$1', [id]))[0].raw_payload
const direction = (raw: string) => [...raw.matchAll(/CCI\+\+Z22'CAV\+(E\d\d)/g)].map(match => match[1])
/** Den verkliga sändvägen: samma steg som transporten tar när försöket förbereds och börjar. */
const send = async (m: Sharing, id: string) => { return query(`select gridex_ediel_transport.mutate_before_source_retry_v1($1)`, [{ action: 'enter', companyId: m.tenant.company, messageId: id }]) }
/** Bara energidelningens egen kontroll, när resten av sändvägen saknar underlag i provet. */
const maySend = async (m: Sharing, id: string) => { return query('select public.gridex_energy_sharing_require_send_v1($1,$2)', [m.tenant.company, id]) }
const receipts = (m: Sharing) => query('select request_day::text from gridex_service_permission.request_timing_receipts where assignment_id=$1', [m.assignment])

const setStart = (m: Sharing, date: string | null, user = m.tenant.actor) => asUser(user, 'select public.gridex_energy_sharing_set_start_v1($1,$2,$3)', [m.tenant.company, m.case, date])
const shown = async (m: Sharing) => (await asUser<{ o: { links: { assignmentId: string }[] } }>(m.tenant.actor, 'select public.gridex_energy_sharing_link_overview_v1($1) o', [m.tenant.company]))[0].o.links.find(own => own.assignmentId === m.assignment)

type Intent = Parameters<typeof createEdielMessageIntent>[0] & { id: string }
const intents = new Map<string, Intent>()

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`set row_security = on;
    grant usage on schema auth to authenticated;
    alter role service_role with bypassrls;
    alter table public.ediel_messages disable trigger user;
    alter table public.ediel_messages enable trigger ediel_service_permission_message_bind;
    alter table public.ediel_messages enable trigger ediel_service_permission_agreement_source;
    alter table public.ediel_messages enable trigger ediel_service_permission_requested_method_source;
    create or replace function gridex_ediel_services.review_current_v1(e public.ediel_service_evidence) returns boolean language sql stable as $$ select true $$;
    create or replace function public.ediel_service_assignment_assessment_v1(p_provider_company_id uuid,p_assignment_id uuid) returns jsonb language sql as $$ select '{"status":"authorized"}'::jsonb $$;`)
  // Saknas i schemafilen tills den fångas efter 2.20. Migreringen går att köra om.
  await db.exec(readFileSync('supabase/migrations/20261227800000_ediel_z18v_send_date_z13_subtype.sql', 'utf8'))
  await applyForwardMigration(db, MIGRATION)
  // Granskningsraden för underlaget finns inte här. Resten av tidskvittot är det verkliga.
  for (const name of ['current_request_timing_v1', 'request_timing_source_v1']) {
    const [{ body }] = await query<{ body: string }>(`select pg_get_functiondef(p.oid) body from pg_proc p where p.pronamespace='gridex_service_permission'::regnamespace and p.proname=$1`, [name])
    expect(body).toContain("'reviewId',review.id")
    await db.exec(body.replaceAll("'reviewId',review.id,'reviewerUserId',review.reviewer_user_id,'reviewSequence',review.review_sequence", "'reviewId',e.id,'reviewerUserId',e.approved_by,'reviewSequence',1"))
  }
  // Raderna finns i drift. Schemafilen har bara tabellerna.
  await seed(`insert into gridex_ediel_retention.process_class_catalog values('correction_process_fact_body','facts','fixture') on conflict do nothing`)
  await seed(`insert into gridex_correction_process.epochs(table_name) values('metering_points') on conflict do nothing`)
  await seed(`insert into permissions(key,name,is_active) values('metering.write','metering.write',true),('ediel.send','ediel.send',true),('ediel.energy_sharing.manage','x',true) on conflict do nothing`)
  const user = async (id: string, company: string, keys: string[]) => {
    await seed('insert into auth.users(id,email_confirmed_at) values($1,now())', [id])
    await seed(`insert into user_profiles(id,user_status) values($1,'active')`, [id])
    await seed(`insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values($1,$2,'member','active',true,now())`, [company, id])
    await seed(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select $1,$2,id,key,'allow','active',true from permissions where key=any($3)`, [id, company, keys])
  }
  for (const t of [A, B]) {
    await seed(`insert into companies(id,name,status) values($1,'BOLAG','active')`, [t.company])
    await user(t.actor, t.company, ['metering.write', 'ediel.send', 'ediel.energy_sharing.manage'])
    for (const customer of t === A ? [t.customer, OTHER_CUSTOMER] : [t.customer]) await seed(`insert into customers(id,company_id,customer_type,status,customer_number,company_name,org_number,billing_street,billing_postal_code,billing_city)
      values($1,$2,'business','active',$3,'Testkund',$4,'Provgatan 1','11122','Provstad')`, [customer, t.company, `K-${++serial}`, organisation()])
    await seed(`insert into tenant_ediel_profiles(id,company_id,environment,is_enabled,valid_from) values($1,$2,'test',true,'2026-01-01Z')`, [t.profile, t.company])
    await seed(`insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values($1,'test',$2,'energy_service_company','2026-01-01Z')`, [t.company, t.provider])
    await seed(`insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values($1,'test',$2,'EdielId',$3,'2026-01-01Z')`, [t.company, t.provider, t.ediel])
  }
  await user(CLERK, A.company, ['ediel.energy_sharing.manage'])
  await seed(`insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values($1,'EdielId',$2,true)`, [DSO, DSO_EDIEL])
}, 120_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-04T09:00:00Z') })
  await seed('delete from ediel_energy_sharing_s_activations')
  await seed('delete from energy_sharing_service_links')
  ports.actor.mockResolvedValue(undefined)
  ports.from.mockImplementation(from)
  ports.rpc.mockImplementation(rpc)
  ports.route.mockImplementation(async ({ companyId, receiverEdielId }: { companyId: string, receiverEdielId: string }) => {
    const t = [A, B].find(own => own.company === companyId)!
    return { companyId, environment: 'test', actor: { tenantIdentity: { legalActorId: t.provider }, legalActorEdielId: t.ediel, marketRoles: ['energy_service_company'] }, senderEdielId: t.ediel, receiverEdielId,
      senderSubAddress: null, receiverSubAddress: null, receiverMessageSubAddress: null, applicationReference: '23-DGI-PRODAT', route: { id: uid(1) }, routeRuntime: { route_profile_id: uid(2) }, mailbox: null, receiverEmail: 'dso@example.invalid' }
  })
  ports.createIntent.mockImplementation(async (input: Parameters<typeof createEdielMessageIntent>[0]) => {
    const known = [...intents.values()].find(own => own.companyId === input.companyId && own.idempotencyKey === input.idempotencyKey)
    if (known) return known
    const intent = { ...input, id: randomUUID() }
    intents.set(intent.id, intent)
    await seed(`insert into ediel_message_intents(id,company_id,environment,message_family,message_code,business_process,sender_ediel_id,receiver_ediel_id,application_reference,interchange_reference,message_reference,transaction_reference,payload,idempotency_key,customer_id)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`, [intent.id, input.companyId, input.environment, input.messageFamily, input.messageCode, input.businessProcess, input.senderEdielId, input.receiverEdielId,
      input.applicationReference, input.interchangeReference, input.messageReference, input.transactionReference, input.payload, input.idempotencyKey, input.customerId])
    return intent
  })
  ports.loadIntent.mockImplementation(async (id: string) => intents.get(id))
  ports.finalize.mockImplementation(async ({ draft }: Parameters<typeof finalizeOutboundDraft>[0]) => (await query(`insert into ediel_messages(company_id,environment,direction,message_family,message_code,raw_payload,status,intent_id,outbound_request_id,customer_id,source_operation_id,transaction_reference,parsed_payload,receiver_ediel_id,immutable_rendered_at,immutable_payload_hash,rule_profile_version_id,rule_pack_checksum)
      values($1,$2,'outbound','PRODAT',$3,$4,'draft',$5,$6,$7,$8,$9,$10,$11,now(),$12,gen_random_uuid(),'fixture') returning *`, [draft.companyId, draft.environment, draft.messageCode, draft.rawPayload, draft.intentId, draft.outboundRequestId, draft.customerId, draft.sourceOperationId,
    draft.transactionReference, draft.parsedPayload, draft.receiverEdielId, hash(draft.rawPayload!)]))[0])
  ports.queue.mockImplementation(async ({ messageId }: Parameters<typeof queuePreparedEdielMessage>[0]) => { await seed(`update ediel_messages set status='queued' where id=$1`, [messageId]) })
  ports.message.mockImplementation(async (id: string) => (await query('select * from ediel_messages where id=$1', [id]))[0] ?? null)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

describe('SV.10, R5.04: startfönstret', () => {
  const cases: [string, string, string | null, string, string | null][] = [
    ['2027-02-01', '2027-02-04', '2025-01-01', 'ok', '2027-02-04'],
    ['2027-02-04', '2027-02-04', '2025-01-01', 'ok', '2027-02-04'],
    ['2027-04-01', '2027-04-04', '2025-01-01', 'ok', '2027-04-04'],
    // Aldrig före den 1 januari 2027, även om nätavtalet är äldre.
    ['2026-12-15', '2027-01-10', '2026-01-01', 'outside', null],
    ['2026-12-31', '2027-01-10', null, 'outside', null],
    ['2027-01-01', '2027-01-10', null, 'ok', '2027-01-10'],
    // Nätavtalets start.
    ['2027-02-01', '2027-02-15', '2027-02-10', 'outside', null],
    ['2027-02-10', '2027-02-15', '2027-02-10', 'ok', '2027-02-15'],
    // En framtida start väntar till startdagen.
    ['2027-05-01', '2027-04-20', '2025-01-01', 'wait', '2027-05-01'],
    ['2027-05-01', '2027-05-01', '2025-01-01', 'ok', '2027-05-01'],
    ['2027-05-01', '2027-04-20', '2027-06-01', 'outside', null],
    ['2027-01-01', '2026-12-23', '2025-01-01', 'wait', '2027-01-01'],
    ['2026-12-20', '2026-12-23', '2025-01-01', 'outside', null],
    // Tre år bakåt, också från en skottdag.
    ['2027-06-01', '2030-06-01', '2025-01-01', 'ok', '2030-06-01'],
    ['2027-05-31', '2030-06-01', '2025-01-01', 'outside', null],
    ['2029-02-28', '2032-02-29', null, 'ok', '2032-02-29'],
    ['2029-02-27', '2032-02-29', null, 'outside', null],
  ]
  it.each(cases)('start %s, dag %s, nätavtal %s ger %s i både TypeScript och databas', async (start, day, networkStart, result, sendDay) => {
    const own = energySharingStartWindow({ start, day, networkStart })
    expect(own).toMatchObject({ result, sendDay })
    expect(await query('select public.gridex_energy_sharing_start_window_v1($1,$2,$3) w', [start, day, networkStart])).toEqual([{ w: own }])
  })
})

describe('SV.10, D26: ett kopplat uppdrag', () => {
  it('start 1 februari sänds den 4 februari som Z13V med S17, kvart och ärendet i avsikten', async () => {
    await activate(A)
    const m = await sharing(), id = await queued(m), raw = await wire(id)
    expect(raw).toContain('E2SE6A')
    expect(raw).toMatch(/\+S17\b/)
    expect(raw).not.toMatch(/\+S1[89]\b/)
    expect(raw).toContain('202702010000')
    expect(direction(raw)).toEqual(['E17'])
    expect([...intents.values()].at(-1)!.payload).toMatchObject({ energySharingCaseId: m.case })
    await expect(maySend(m, id)).resolves.toHaveLength(1)
  })
  it.each([
    ['före den 1 januari 2027', { start: '2026-12-15', network: '2026-01-01' }, '2027-02-04T09:00:00Z', ['energy_sharing_start_outside_window']],
    ['före nätavtalet', { start: '2027-02-01', network: '2027-02-10' }, '2027-02-15T09:00:00Z', ['energy_sharing_start_outside_window']],
    ['okänd start på nätavtalet', { network: null }, '2027-02-04T09:00:00Z', ['energy_sharing_network_start_missing']],
    ['ärendet börjar senare än uppdraget', { caseStart: '2027-03-10' }, '2027-02-04T09:00:00Z', ['energy_sharing_case_start_mismatch']],
    ['ärendet börjar tidigare än uppdraget', { caseStart: '2027-01-31' }, '2027-02-04T09:00:00Z', ['energy_sharing_case_start_mismatch']],
    ['ärendet saknar startdatum', { caseStart: null }, '2027-02-04T09:00:00Z', ['energy_sharing_case_start_missing']],
    ['obekräftat ärende', { status: 'granskning' }, '2027-02-04T09:00:00Z', ['energy_sharing_case_not_confirmed']],
    ['inte kvart', { method: 'Z03' }, '2027-02-04T09:00:00Z', ['energy_sharing_quarter_metering_required']],
    ['okänd roll', { role: null }, '2027-02-04T09:00:00Z', ['energy_sharing_role_unknown']],
    ['den 1 april', {}, '2027-04-01T09:00:00Z', ['sharing_s19_required']],
  ] as [string, Own, string, string[]][])('hålls: %s', async (_name, own, now, missing) => {
    await activate(A)
    at(now)
    const m = await sharing(own)
    expect(await request(m)).toMatchObject({ status: 'held', missing })
    expect(await receipts(m)).toEqual([])
    expect(ports.createIntent).not.toHaveBeenCalled()
  })
  it('känt nätavtal från 1 januari tillåter en start 1 februari', async () => {
    await activate(A)
    expect(await wire(await queued(await sharing({ network: '2027-01-01' })))).toContain('202702010000')
  })
  it('utan bolagets aktivering, eller med fel miljö, dag eller Ediel-id, hålls begäran', async () => {
    const m = await sharing(), held = { status: 'held', missing: ['energy_sharing_activation_required'] }
    expect(await request(m)).toMatchObject(held)
    await activate(A, { environment: 'production' })
    await activate(B)
    expect(await request(m)).toMatchObject(held)
    await seed('delete from ediel_energy_sharing_s_activations')
    await activate(A, { from: '2027-02-05' })
    expect(await request(m)).toMatchObject(held)
    await seed('delete from ediel_energy_sharing_s_activations')
    await activate(A, { ediel: '99999' })
    expect(await request(m)).toMatchObject(held)
    expect(ports.createIntent).not.toHaveBeenCalled()
  })
  it('utan koppling ändras inget: ingen aktivering krävs, E19, och en start före 2027 går', async () => {
    const m = await sharing({ link: false, start: '2026-12-15', role: 'uttag' }), id = await queued(m), raw = await wire(id)
    expect(raw).toMatch(/\+S17\b/)
    expect(direction(raw)).toEqual(['E19'])
    expect([...intents.values()].at(-1)!.payload).not.toHaveProperty('energySharingCaseId')
    at('2027-04-01T09:00:00Z')
    await expect(maySend(m, id)).resolves.toHaveLength(1)
  })
  it('den 31 mars går Z13V, men en som ligger kvar i kön vid svensk midnatt sänds inte', async () => {
    await activate(A)
    at('2027-03-31T21:59:59Z')
    const m = await sharing(), id = await queued(m)
    await expect(maySend(m, id)).resolves.toHaveLength(1)
    at('2027-03-31T22:00:00Z')
    await expect(send(m, id)).rejects.toThrow('energy_sharing_request_held:["sharing_s19_required"]')
  })
  it('ett ärende som stängs eller en aktivering som återkallas stoppar begäran i kön', async () => {
    await activate(A)
    const m = await sharing(), id = await queued(m)
    await seed(`update ediel_energy_sharing_s_activations set revoked_at=now(),revoked_by=$1`, [A.actor])
    await expect(send(m, id)).rejects.toThrow('energy_sharing_activation_required')
    await activate(A)
    await seed(`update energy_sharing_cases set status='avslutad',closed_at=now(),retain_until=now() where id=$1`, [m.case])
    await expect(send(m, id)).rejects.toThrow('energy_sharing_case_not_confirmed')
  })
  it('ett startdatum som ändras efter köläggningen stoppar begäran, och samma datum släpper den', async () => {
    await activate(A)
    const m = await sharing(), id = await queued(m)
    expect(await shown(m)).toMatchObject({ status: 'queued', caseStartDate: '2027-02-01', startDate: '2027-02-01' })
    await setStart(m, '2027-03-10')
    await expect(send(m, id)).rejects.toThrow('energy_sharing_request_held:["energy_sharing_case_start_mismatch"]')
    expect(await shown(m)).toMatchObject({ status: 'stopped', missing: ['energy_sharing_case_start_mismatch'], caseStartDate: '2027-03-10', startDate: '2027-02-01' })
    await setStart(m, '2027-02-01')
    await expect(maySend(m, id)).resolves.toHaveLength(1)
    await seed(`update ediel_messages set status='sent',message_sent_at=now() where id=$1`, [id])
    at('2027-04-01T09:00:00Z')
    expect(await shown(m)).toMatchObject({ status: 'requested' })
  })
  it('sidan skiljer på sänd, i kö, stoppad, misslyckad och annullerad begäran', async () => {
    await activate(A)
    const m = await sharing(), id = await queued(m)
    expect(await shown(m)).toMatchObject({ status: 'queued', missing: [], reason: null })
    // En Z13V som ligger kvar i kön får inte sändas från april.
    at('2027-04-02T09:00:00Z')
    expect(await shown(m)).toMatchObject({ status: 'stopped', missing: ['sharing_s19_required'] })
    at('2027-02-04T09:00:00Z')
    await seed(`update ediel_messages set status='failed',failure_reason='mottagaren saknas' where id=$1`, [id])
    expect(await shown(m)).toMatchObject({ status: 'failed', reason: 'mottagaren saknas' })
    await seed(`update ediel_messages set status='cancelled',failure_reason='fel kund' where id=$1`, [id])
    expect(await shown(m)).toMatchObject({ status: 'cancelled', reason: 'fel kund' })
    await seed(`update ediel_messages set status='sent',message_sent_at=now(),failure_reason=null where id=$1`, [id])
    expect(await shown(m)).toMatchObject({ status: 'requested', reason: null })
  })
  it('handläggaren fyller i ett datum som saknas. Annat bolag, stängt ärende och orimligt datum nekas', async () => {
    await activate(A)
    const m = await sharing({ caseStart: null })
    await expect(setStart(m, '2027-02-01', B.actor)).rejects.toThrow('energy_sharing_forbidden')
    await expect(asUser(B.actor, 'select public.gridex_energy_sharing_set_start_v1($1,$2,$3)', [B.company, m.case, '2027-02-01'])).rejects.toThrow('energy_sharing_case_not_found')
    for (const date of ['infinity', '290000-01-01', null]) await expect(setStart(m, date)).rejects.toThrow('energy_sharing_start_date_invalid')
    await setStart(m, '2027-02-01')
    expect(await query(`select actor_user_id,old_values,new_values from audit_logs where entity_id=$1 and action='energy_sharing.start_date_set'`, [m.case]))
      .toEqual([{ actor_user_id: A.actor, old_values: { sharing_start_date: null }, new_values: { sharing_start_date: '2027-02-01' } }])
    await queued(m)
    await seed(`update energy_sharing_cases set status='avslutad',closed_at=now(),retain_until=now() where id=$1`, [m.case])
    await expect(setStart(m, '2027-02-02')).rejects.toThrow('energy_sharing_case_closed')
  })
  it('databasen vägrar en avsikt som går förbi prövningen', async () => {
    const m = await sharing()
    await expect(db.query(`insert into gridex_service_permission.origins(intent_id,company_id,assignment_id,permission_id,actor_user_id,message_code,command_key,basis) values($1,$2,$3,$1,$4,'Z13','original','{}')`,
      [randomUUID(), A.company, m.assignment, A.actor])).rejects.toThrow('energy_sharing_activation_required')
  })
})

describe('NY.04: fält 513 ur ärendets punkter', () => {
  it.each([['uttag', 'E17'], ['inmatning', 'E18']])('%s ger %s', async (role, code) => {
    await activate(A)
    expect(direction(await wire(await queued(await sharing({ role }))))).toEqual([code])
  })
  it('kunden har båda hos nätföretaget: E19. Andra kunders punkter och andra nätföretag räknas inte', async () => {
    await activate(A)
    const both = await sharing(), own = newPoint()
    await addPoint(A, own)
    await addRole(A, both.case, own, 'inmatning')
    expect(direction(await wire(await queued(both)))).toEqual(['E19'])
    const alone = await sharing(), neighbour = newPoint(), elsewhere = newPoint()
    await addPoint(A, neighbour, { customer: OTHER_CUSTOMER })
    await addRole(A, alone.case, neighbour, 'inmatning')
    await addPoint(A, elsewhere, { dso: '54322' })
    await addRole(A, alone.case, elsewhere, 'inmatning')
    expect(direction(await wire(await queued(alone)))).toEqual(['E17'])
  })
  it('en punkt med okänd kund håller begäran', async () => {
    await activate(A)
    const m = await sharing(), unknown = newPoint()
    await addPoint(A, unknown, { customer: null })
    await addRole(A, m.case, unknown, 'inmatning')
    expect(await request(m)).toMatchObject({ status: 'held', missing: ['energy_sharing_role_unknown'] })
  })
  it('en mottagande anläggning med E18 lämnar oss inte', async () => {
    await activate(A)
    const m = await sharing(), id = await queued(m)
    await seed(`update ediel_messages set raw_payload=replace(raw_payload,'CAV+E17','CAV+E18') where id=$1`, [id])
    await expect(maySend(m, id)).rejects.toThrow('energy_sharing_direction_mismatch')
  })
})

describe('SV.10: startdagen', () => {
  const sweep = async () => { vi.stubEnv('EDIEL_AUTOMATION_ACTOR_USER_ID', A.actor); return runDefaultEnergySharingStartDay(['test']) }
  it('en begäran med start 1 mars väntar och sänds av jobbet vid svensk midnatt, inte sekunden före', async () => {
    await activate(A)
    at('2027-02-20T09:00:00Z')
    const m = await sharing({ start: '2027-03-01' })
    expect(await request(m)).toEqual({ status: 'held', missing: ['energy_sharing_waiting_for_start_day'], sendDay: '2027-03-01' })
    expect(await receipts(m)).toEqual([])
    at('2027-02-28T22:59:59Z')
    expect(await sweep()).toEqual({ skipped: null, failedWrites: 0, runs: [] })
    at('2027-02-28T23:00:00Z')
    expect(await sweep()).toEqual({ skipped: null, failedWrites: 0, runs: [{ companyId: A.company, assignmentId: m.assignment, status: 'queued' }] })
    expect(await receipts(m)).toEqual([{ request_day: '2027-03-01' }])
    expect(await sweep()).toEqual({ skipped: null, failedWrites: 0, runs: [] })
  })
  it('i sommartid är startdagen svensk dag: släpps 22:00Z, inte 21:59:59Z, och kräver då Z13S', async () => {
    await activate(A)
    at('2027-03-20T09:00:00Z')
    const m = await sharing({ start: '2027-05-01' }), state = async () => (await query<{ s: { missing: string[] } }>('select public.gridex_energy_sharing_request_state_v1($1,$2) s', [A.company, m.assignment]))[0].s.missing
    at('2027-04-30T21:59:59Z')
    expect(await state()).toEqual(['energy_sharing_waiting_for_start_day', 'sharing_s19_required'])
    at('2027-04-30T22:00:00Z')
    expect(await state()).toEqual(['sharing_s19_required'])
    expect(await sweep()).toEqual({ skipped: null, failedWrites: 0, runs: [] })
  })
  it('en start som redan hade passerat vid kopplingen sänds bara av handläggaren', async () => {
    await activate(A)
    const m = await sharing()
    expect(await sweep()).toEqual({ skipped: null, failedWrites: 0, runs: [] })
    await queued(m)
  })
  it('begäranden som hålls varje dag tränger inte undan nya, och orsaken sparas och visas', async () => {
    await activate(A)
    at('2027-02-10T09:00:00Z')
    const old = [await sharing({ start: '2027-02-15' }), await sharing({ start: '2027-02-15' })], today = await sharing({ start: '2027-03-01' })
    const first = async () => ((await rpc('gridex_energy_sharing_due_requests_v1', { p_environment: 'test', p_limit: 1 })).data as { assignment_id: string }[])[0].assignment_id
    at('2027-02-15T09:00:00Z')
    vi.stubEnv('EDIEL_AUTOMATION_ACTOR_USER_ID', A.actor)
    // Spärren mot upprepning och de andra hållen svarar så här från flödet.
    await runEnergySharingStartDay({ actorUserId: () => A.actor, listDue: async () => (await rpc('gridex_energy_sharing_due_requests_v1', { p_environment: 'test', p_limit: 50 })).data as DueEnergySharingRequest[],
      request: async () => ({ status: 'held', missing: ['z13_repeat_within_21_days'] }), alarm: async () => undefined,
      record: async (due, hold) => { expect((await rpc('gridex_energy_sharing_record_attempt_v1', { p_company_id: due.company_id, p_assignment_id: due.assignment_id, p_hold: hold })).error).toBeNull() } }, ['test'])
    for (const m of old) expect(await shown(m)).toMatchObject({ status: 'authorized', lastHold: ['z13_repeat_within_21_days'], lastAttemptAt: expect.any(String) })
    at('2027-03-01T09:00:00Z')
    expect(await first()).toBe(today.assignment)
    await rpc('gridex_energy_sharing_record_attempt_v1', { p_company_id: A.company, p_assignment_id: today.assignment, p_hold: ['z13_repeat_within_21_days'] })
    expect(old.map(m => m.assignment)).toContain(await first())
    // Ett annat bolag kan inte skriva på raden, och klientroller når inte funktionen.
    await rpc('gridex_energy_sharing_record_attempt_v1', { p_company_id: B.company, p_assignment_id: today.assignment, p_hold: null })
    expect(await shown(today)).toMatchObject({ lastHold: ['z13_repeat_within_21_days'] })
    await expect(asUser(A.actor, 'select public.gridex_energy_sharing_record_attempt_v1($1,$2,null)', [A.company, today.assignment])).rejects.toThrow('permission denied')
  })
  it('ett orimligt datum i ett bolag stoppar varken startfrågorna eller startdagen för ett annat', async () => {
    await activate(B)
    at('2027-02-20T09:00:00Z')
    const b = await sharing({ tenant: B, start: '2027-03-01' }), outside = await sharing({ tenant: B, caseStart: '2026-12-15', link: false })
    const broken = [await sharing({ caseStart: 'infinity' }), await sharing({ caseStart: '300000-01-01' }), await sharing({ caseStart: '-infinity' })]
    const late = await sharing({ caseStart: '2027-02-01' }), network = await sharing({ start: '2027-02-25', network: 'infinity' })
    await seed(`update energy_sharing_cases set notified_at='infinity' where id=$1`, [late.case])
    const { data, error } = await rpc('gridex_sharing_start_candidates_v1', { p_limit: 100 })
    expect(error).toBeNull()
    const order = (data as { case_id: string }[]).map(row => row.case_id)
    expect(order).toContain(outside.case)
    // De som inte går att pröva kommer sist.
    for (const m of [...broken, late]) expect(order.indexOf(m.case)).toBeGreaterThan(order.indexOf(outside.case))
    at('2027-03-01T09:00:00Z')
    const due = await rpc('gridex_energy_sharing_due_requests_v1', { p_environment: 'test', p_limit: 50 })
    expect(due).toMatchObject({ error: null, data: [{ assignment_id: b.assignment }] })
    expect(await shown(network)).toMatchObject({ status: 'held', missing: expect.arrayContaining(['energy_sharing_start_outside_window']) })
    await seed('delete from energy_sharing_cases where id=any($1)', [[...broken, late].map(m => m.case)])
  })
  it('registreringen nekar orimliga datum', async () => {
    const register = (notified: string, start: string | null) => asUser(A.actor, 'select public.gridex_energy_sharing_register_v1($1,$2,$3,$4,$5,null)', [A.company, A.customer, newPoint(), notified, start])
    for (const date of ['infinity', '-infinity', '290000-01-01', '1999-12-31']) {
      await expect(register('2027-02-01T09:00:00Z', date)).rejects.toThrow('energy_sharing_start_date_invalid')
      await expect(register(date, '2027-02-01')).rejects.toThrow('energy_sharing_notified_at_invalid')
    }
    await expect(register('2027-02-01T09:00:00Z', null)).resolves.toHaveLength(1)
  })
  it('saknar automationsaktören behörighet sänds inget, och sidan visar att begäran kan sändas i dag', async () => {
    await activate(A)
    at('2027-02-20T09:00:00Z')
    const m = await sharing({ start: '2027-03-01' })
    at('2027-03-01T09:00:00Z')
    ports.actor.mockRejectedValue(new Error('ediel_tenant_permission_forbidden'))
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await sweep()).toMatchObject({ runs: [{ assignmentId: m.assignment, status: 'failed' }] })
    vi.stubEnv('EDIEL_AUTOMATION_ACTOR_USER_ID', '')
    expect(await runDefaultEnergySharingStartDay(['test'])).toEqual({ skipped: 'automation_actor_missing', failedWrites: 0, runs: [] })
    // Båda felen larmas för bolaget, och larmen stängs när inget längre väntar.
    const alarms = () => query(`select company_id,alarm_key,severity,status from ediel_drift_alarms where alarm_kind='energy_sharing_start_day' order by alarm_key`)
    const alarm = { company_id: A.company, severity: 'critical', status: 'open' }
    expect(await alarms()).toEqual([{ ...alarm, alarm_key: 'ediel_automation_actor_unavailable' }, { ...alarm, alarm_key: 'energy_sharing_request_failed' }])
    expect(await shown(m)).toMatchObject({ status: 'authorized', lastHold: ['energy_sharing_request_failed'] })
    ports.actor.mockResolvedValue(undefined)
    expect(await sweep()).toMatchObject({ runs: [{ status: 'queued' }] })
    expect(await shown(m)).toMatchObject({ status: 'queued', lastHold: [] })
    expect(await alarms()).toEqual(['ediel_automation_actor_unavailable', 'energy_sharing_request_failed'].map(alarm_key => ({ ...alarm, alarm_key, status: 'resolved' })))
  })
})

describe('kopplingen', () => {
  it('ett annat bolag kan varken koppla, läsa eller släppa', async () => {
    const a = await sharing(), b = await sharing({ tenant: B, link: false })
    await expect(link(a, { user: B.actor })).rejects.toThrow('energy_sharing_forbidden')
    await expect(link(b, { case: a.case })).rejects.toThrow('energy_sharing_case_not_found')
    await expect(link({ ...b, assignment: a.assignment })).rejects.toThrow('energy_sharing_assignment_not_found')
    expect(await asUser(B.actor, 'select id from energy_sharing_service_links')).toEqual([])
    expect(await asUser(A.actor, 'select case_id from energy_sharing_service_links')).toEqual([{ case_id: a.case }])
    await expect(asUser(B.actor, 'select public.gridex_energy_sharing_link_overview_v1($1)', [A.company])).rejects.toThrow('energy_sharing_forbidden')
    // Främmande nyckeln bär bolaget.
    await expect(db.query('insert into energy_sharing_service_links(company_id,case_id,assignment_id,created_by) values($1,$2,$3,$4)', [B.company, a.case, b.assignment, B.actor])).rejects.toThrow('energy_sharing_service_links_case_fkey')
    await expect(db.query('insert into energy_sharing_service_links(company_id,case_id,assignment_id,created_by) values($1,$2,$3,$4)', [B.company, b.case, a.assignment, B.actor])).rejects.toThrow('energy_sharing_service_links_assignment_fkey')
  })
  it('klientroller kan inte skriva raden eller anropa de inre funktionerna', async () => {
    const m = await sharing()
    for (const sql of [`insert into energy_sharing_service_links(company_id,case_id,assignment_id,created_by) values('${A.company}','${m.case}','${m.assignment}','${A.actor}')`, 'delete from energy_sharing_service_links',
      `select public.gridex_energy_sharing_request_state_v1('${A.company}','${m.assignment}')`, `select * from public.gridex_energy_sharing_due_requests_v1('test',1)`]) {
      await expect(asUser(A.actor, sql)).rejects.toThrow('permission denied')
    }
  })
  it('kräver också rätten att begära mätvärden', async () => {
    const m = await sharing({ link: false })
    await expect(link(m, { user: CLERK })).rejects.toThrow('energy_sharing_forbidden')
  })
  it.each([['annan kund', { customer: OTHER_CUSTOMER }], ['annan miljö', { environment: 'production' }], ['historik (VH, S18)', { mode: 'VH' }]] as [string, Own][])('nekas: %s', async (_name, own) => {
    await expect(sharing(own)).rejects.toThrow('energy_sharing_link_scope_mismatch')
  })
  it('ett ärende för en skyddad kund syns inte och kan inte kopplas av en vanlig medarbetare', async () => {
    const linked = await sharing(), open = await sharing({ link: false })
    const read = async () => JSON.stringify(await asUser(A.actor, 'select public.gridex_energy_sharing_link_overview_v1($1) o', [A.company]))
    const visible = await read()
    for (const m of [linked, open]) expect(visible).toContain(m.case)
    await seed(`insert into customer_protected_identities(company_id,customer_id,registered_by) values($1,$2,$3)`, [A.company, A.customer, CLERK])
    try {
      const hidden = await read()
      for (const m of [linked, open]) { expect(hidden).not.toContain(m.case); expect(hidden).not.toContain(m.assignment) }
      expect(await asUser(A.actor, 'select id from energy_sharing_service_links')).toEqual([])
      await expect(link(open)).rejects.toThrow('protected_customer_handler_required')
    } finally { await seed('delete from customer_protected_identities') }
  })
  it('nekas när anläggningen är en annan, och uppdraget kan då inte väljas på sidan', async () => {
    const a = await sharing({ link: false }), other = await sharing({ link: false })
    await expect(link(a, { case: other.case })).rejects.toThrow('energy_sharing_link_scope_mismatch')
    const [{ o }] = await asUser<{ o: { options: { caseId: string, assignmentId: string }[] } }>(A.actor, 'select public.gridex_energy_sharing_link_overview_v1($1) o', [A.company])
    expect(o.options.filter(option => [a.assignment, other.assignment].includes(option.assignmentId)).map(option => [option.caseId, option.assignmentId]).sort())
      .toEqual([[a.case, a.assignment], [other.case, other.assignment]].sort())
  })
  it('kan inte göras i efterhand, och flyttas bara från ett stängt ärende', async () => {
    const sent = await sharing({ link: false })
    await queued(sent)
    await expect(link(sent)).rejects.toThrow('energy_sharing_link_already_requested')
    const m = await sharing(), next = randomUUID(), other = newPoint()
    expect(await link(m)).toBe(await link(m))
    await addPoint(A, other)
    await seed('update ediel_service_assignments set object_ids=$2 where id=$1', [m.assignment, [m.point, other]])
    await seed(`insert into energy_sharing_cases(id,company_id,customer_id,metering_point_id,status,notified_at,confirmed_at,created_by,sharing_start_date) values($1,$2,$3,$4,'bekraftad','2027-01-01Z','2027-01-02Z',$5,'2027-02-01')`, [next, A.company, A.customer, other, A.actor])
    await addRole(A, next, m.point, 'uttag')
    await expect(link(m, { case: next })).rejects.toThrow('energy_sharing_already_linked')
    await seed(`update energy_sharing_cases set status='avvisad',closed_at=now(),retain_until=now() where id=$1`, [m.case])
    await link(m, { case: next })
    expect(await query('select case_id from energy_sharing_service_links where assignment_id=$1', [m.assignment])).toEqual([{ case_id: next }])
  })
  it('gallras med ärendet', async () => {
    const m = await sharing()
    await seed(`update energy_sharing_cases set status='avvisad',closed_at='2020-01-01Z',retain_until='2023-01-01Z' where id=$1`, [m.case])
    expect((await rpc('gridex_purge_energy_sharing_cases_v1', { p_company_id: A.company, p_actor_user_id: A.actor, p_dry_run: false })).data).toMatchObject({ deleted: 1 })
    expect(await query('select id from energy_sharing_service_links where assignment_id=$1', [m.assignment])).toEqual([])
  })
})
