// r4456: NY.42, NY.43, NY.44, NY.45, D27
// Eget Z18V bär dagens datum när det sänds, och en andra Z13 prövas mot samma undertyp. Det verkliga
// flödet körs mot databasens egna funktioner i PGlite med hela exportschemat: underlaget,
// reservationen, bindningen av meddelandet, renderaren och kontrollen före sändning är verkliga.
// Fixturer är bara portar mot andra ägare: vägvalet, lagringen av avsikt och utkast, styrkandet av
// uppdraget och nätföretagets godkännande. Påhittade parter, inget sänds.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { createEdielMessageIntent } from '@/lib/ediel/intent/intentEngine'
import type { finalizeOutboundDraft, queuePreparedEdielMessage } from '@/lib/ediel/flows/shared'

const ports = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), route: vi.fn(), createIntent: vi.fn(), loadIntent: vi.fn(), finalize: vi.fn(), queue: vi.fn(), message: vi.fn(), task: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: ports.rpc, from: ports.from } }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: vi.fn() }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: ports.route }))
vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: async () => '26.A' }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: ports.createIntent, getEdielMessageIntentById: ports.loadIntent,
  evaluateIntentValidation: () => ({ ok: true }), updateIntentLifecycle: vi.fn() }))
vi.mock('@/lib/cis/db', () => ({ createOutboundRequest: async (input: { sourceId: string }) => ({ id: input.sourceId }) }))
vi.mock('@/lib/ediel/flows/shared', () => ({ finalizeOutboundDraft: ports.finalize, queuePreparedEdielMessage: ports.queue }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: ports.message }))
vi.mock('@/lib/customers/dataTasks', () => ({ createCustomerDataTask: ports.task }))

import { prepareAndQueueServicePermissionZ13, prepareAndQueueServicePermissionZ18 } from '@/lib/ediel/flows/prodatServicePermission'
import { loadRecoveryReportingValidationContext } from '@/lib/ediel/recovery/reportingContext'
import { executeEdielServiceAdministration } from '@/lib/ediel/services/administration'
import { gridOwnerStateText, readHistoryPermissionStates } from '@/lib/ediel/services/closeHistoryPermission'
import { prepareManualServicePermission } from '@/lib/ediel/services/manualPermission'
import { createZ18TerminationTask } from '@/lib/ediel/services/z18Trigger'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION = 'supabase/migrations/20261227800000_ediel_z18v_send_date_z13_subtype.sql'
const CLOSING = 'supabase/migrations/20261231000000_ediel_close_history_permission_locally.sql'
const SHARING_END = '20270120659001_energy_sharing_end_held'
const uid = (n: number) => `d2200000-0000-4000-8000-${String(n).padStart(12, '0')}`
type Tenant = { company: string, actor: string, provider: string, profile: string, customer: string, ediel: string }
const tenant = (n: number, ediel: string): Tenant => ({ company: uid(n), actor: uid(n + 1), provider: uid(n + 2), profile: uid(n + 3), customer: uid(n + 4), ediel })
const A = tenant(10, '12345'), B = tenant(20, '67890'), OTHER_CUSTOMER = uid(30), DSO = uid(31), OTHER_DSO = uid(32), READER = uid(33)
const DSO_EDIEL: Record<string, string> = { [DSO]: '54321', [OTHER_DSO]: '54322' }
const PRODUCT = '8716867000030'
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
/** Datalagret som flödet talar med: samma tabeller och funktioner, som service_role. */
async function rpc(name: string, args: Record<string, unknown>) {
  const keys = Object.keys(args)
  await db.exec('set role service_role')
  try {
    const { rows } = await db.query<{ r: unknown }>(`select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(',')}) r`, Object.values(args))
    return { data: rows[0].r, error: null }
  } catch (error) { return { data: null, error } } finally { await db.exec('reset role') }
}
function from(table: string) {
  const where: string[] = [], args: unknown[] = []
  let columns = '*', limit = ''
  const compare = (column: string, operator: string, value: unknown) => { args.push(value); where.push(`${column} ${operator.replace('?', `$${args.length}`)}`); return chain }
  const run = async () => ({ data: (await query<{ r: Record<string, unknown> }>(`select to_jsonb(x) r from (select ${columns} from public.${table} where ${where.join(' and ')}${limit}) x`, args)).map(row => row.r), error: null })
  const chain = {
    select: (value: string) => { columns = value; return chain }, eq: (column: string, value: unknown) => compare(column, '= ?', value), neq: (column: string, value: unknown) => compare(column, '<> ?', value),
    in: (column: string, value: unknown[]) => compare(`${column}::text`, '= any(?)', value), contains: (column: string, value: unknown) => compare(column, '@> ?', value),
    not: (column: string) => { where.push(`${column} is not null`); return chain }, order: () => chain, limit: (value: number) => { limit = ` limit ${value}`; return chain },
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
const addCustomer = (id: string, company: string) => seed(`insert into customers(id,company_id,customer_type,status,customer_number,company_name,org_number,billing_street,billing_postal_code,billing_city)
  values($1,$2,'business','active',$3,'Testkund',$4,'Provgatan 1','11122','Provstad')`, [id, company, `K-${++serial}`, organisation()])

type Mission = { tenant: Tenant, assignment: string, permission: string, points: string[] }
async function mission(own: { tenant?: Tenant, mode?: 'V' | 'VH', points?: string[], status?: string, permissionStatus?: string, purpose?: string, customer?: string, dso?: string, environment?: string, start?: string, end?: string | null, permission?: string } = {}): Promise<Mission> {
  const t = own.tenant ?? A, assignment = randomUUID(), permission = own.permission ?? randomUUID(), points = own.points ?? [`7359990000${String(++serial).padStart(8, '0')}`]
  const customer = own.customer ?? t.customer, dso = own.dso ?? DSO, mode = own.mode ?? 'V'
  await seed(`insert into ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,actor_profile_id,customer_id,dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,data_start,data_end,valid_from,status,scope_basis_version)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,array['quantity'],$13,$14,'2026-01-01Z',$15,1)`,
  [assignment, t.company, READER, t.provider, t.profile, customer, dso, own.environment ?? 'test', mode, own.purpose ?? 'analys', points, [PRODUCT], own.start ?? '2026-06-30T23:00:00Z', own.end === undefined ? '2027-12-31T23:00:00Z' : own.end, own.status ?? 'active'])
  await seed(`insert into gridex_service_administration.scope_versions(company_id,assignment_id,scope_basis_version,scope) select company_id,id,1,gridex_service_administration.scope_v1(a) from ediel_service_assignments a where id=$1`, [assignment])
  if (!own.permission) await seed(`insert into metering_permissions(id,company_id,customer_id,status,permission_scope,rff_li_reference,grid_owner_ediel_id,metadata) values($1,$2,$3,$4,$5,$6,$7,$8)`,
    [permission, t.company, customer, own.permissionStatus ?? 'draft', mode, own.permissionStatus ? `LI-${++serial}` : null, DSO_EDIEL[dso],
      { marketPermission: { legalActor: t.ediel, dsoActor: DSO_EDIEL[dso], mode: mode === 'V' ? 'S17' : 'S18' } }])
  await seed('insert into ediel_assignment_permission_links(company_id,assignment_id,permission_id) values($1,$2,$3)', [t.company, assignment, permission])
  await seed(`insert into ediel_service_evidence(company_id,assignment_id,kind,source_reference,source_sha256,source_version,valid_from,status,approved_by,approved_at,approved_assignment_version,permission_purpose_code,permission_reporting_frequency,permission_request_grid_area,permission_reporting_term_kind,permission_customer_classification,permission_agreement_reference,permission_requested_method)
    values($1,$2,'end_user_contract','avtal',$3,'1','2026-01-01Z','verified',$4,'2026-01-01Z',1,'B72','D','TES',$5,'nonprivate','AVTAL-1','Z04')`, [t.company, assignment, hash('avtal'), t.actor, own.end === null ? 'indefinite' : 'bounded'])
  return { tenant: t, assignment, permission, points }
}
/** Nätföretaget har godkänt anläggningarna. */
async function approve(m: Mission, own: { points?: string[], start?: string, end?: string | null, stopped?: string } = {}) {
  await seed(`update metering_permissions set status='active' where id=$1`, [m.permission])
  for (const point of own.points ?? m.points) await seed(`insert into metering_permission_sites(company_id,metering_permission_id,customer_id,facility_id,status,start_at,end_at,permission_end_at,grid_area_code,metadata)
    values($1,$2,$3,$4,'approved',$5,$6,$7,'TES',$8)`, [m.tenant.company, m.permission, m.tenant.customer, point, own.start ?? '2026-06-30T23:00:00Z', own.end === undefined ? '2027-12-31T23:00:00Z' : own.end, own.stopped ?? null, { permissionId: `PERM-${point.slice(-5)}`, product: PRODUCT }])
}
/** Avtalet har upphört hos oss och grunden är styrkt. */
async function ended(own: { at: string, reason?: string, tenant?: Tenant } = { at: '2026-12-21T09:30:00Z' }) {
  const m = await mission({ tenant: own.tenant, status: 'ended', permissionStatus: 'active' })
  await approve(m)
  await terminationEvidence(m, own.at, own.reason)
  return m
}
const terminationEvidence = (m: Mission, when: string, reason = 'B80') => seed(`insert into ediel_service_evidence(company_id,assignment_id,kind,source_reference,source_sha256,source_version,valid_from,status,approved_by,approved_at,approved_assignment_version,permission_termination_reason,permission_termination_at)
  values($1,$2,'service_contract','uppsagning',$3,'1','2026-01-01Z','verified',$4,'2026-01-01Z',1,$5,$6)`, [m.tenant.company, m.assignment, hash('uppsagning'), m.tenant.actor, reason, when])

const command = (m: Mission) => ({ providerCompanyId: m.tenant.company, assignmentId: m.assignment, actorUserId: m.tenant.actor, expectedVersion: 1 })
type Sent = { status: string, missing?: string[], message?: { id: string } | null, blockingReasons?: { code: string, message: string }[] }
const requestZ18 = async (m: Mission) => await prepareAndQueueServicePermissionZ18({ ...command(m), permissionId: m.permission }) as Sent
const requestZ13 = async (m: Mission) => {
  coordinated = m.permission
  return await prepareAndQueueServicePermissionZ13(command(m)) as Sent
}
async function queued(request: Promise<Sent>) {
  const result = await request
  expect(result).toMatchObject({ status: 'queued', message: { id: expect.any(String) } })
  return result.message!.id
}
const held = (code: string) => ({ status: 'held', missing: [code] })
type Stored = { status: string, processing_status: string | null, failure_reason: string | null, raw_payload: string }
const stored = async (message: string) => (await query<Stored>('select status,processing_status,failure_reason,raw_payload from ediel_messages where id=$1', [message]))[0]
const wireDate = async (message: string) => /DTM\+164:(\d{12}):203/.exec((await stored(message)).raw_payload)?.[1]
const messages = async (m: Mission, code: string) => (await query<{ id: string }>('select o.message_id id from gridex_service_permission.origins o where o.permission_id=$1 and o.message_code=$2 and o.message_id is not null order by o.created_at', [m.permission, code])).map(row => row.id)
async function correct(m: Mission & { message: string }) {
  const operation = randomUUID(), message = randomUUID(), raw = `rättelse ${operation}`
  await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,message_sent_at) values($1,$2,'test','outbound','PRODAT','Z13',$3,'sent',now())`, [message, m.tenant.company, raw])
  await seed(`insert into gridex_received_sources.prodat_recovery_operations(id,company_id,environment,original_message_id,original_payload_hash,kind,source_ack_message_id,source_ack_hash,corrected_payload_hash,corrected_raw_payload,actor_user_id)
    values($1,$2,'test',$3,$4,'aperak_correction',gen_random_uuid(),$4,$5,$6,$7)`, [operation, m.tenant.company, m.message, hash('original'), hash(raw), raw, m.tenant.actor])
  await seed('insert into gridex_received_sources.prodat_recovery_messages(operation_id,message_id) values($1,$2)', [operation, message])
  return message
}
/** Den verkliga kontrollen när arbetaren ska sända: både när försöket förbereds och när det börjar. */
const mayLeave = (m: Mission, message: string) => query('select public.ediel_require_service_permission_origin_current_v1($1,$2)', [m.tenant.company, message])
/** Den första kontrollen i sändvägen, innan försöket förbereds: samma anrop som transporten gör. */
const loads = async (m: Mission, message: string) => loadRecoveryReportingValidationContext((await query<EdielMessageRow>('select * from ediel_messages where id=$1', [message]))[0], m.tenant.actor)
const failure = (check: Promise<unknown>) => check.then(() => 'gick', (reason: { message: string }) => reason.message)
const refused = (m: Mission, message: string, scope = 'object') => seed(`insert into gridex_ack_authority.source_correlations(ack_message_id,source_message_id,company_id,environment,ack_payload_hash,source_payload_hash,canonical_assessment_id,ack_family,ack_outcome,ack_scope,acknowledged_references,scope_outcomes,actor_user_id)
  values(gen_random_uuid(),$1,$2,'test',$3,$3,gen_random_uuid(),'APERAK','negative',$5,'[]','[]',$4)`, [message, m.tenant.company, hash('svar'), m.tenant.actor, scope])
const leaves = async (message: string) => { await seed(`update ediel_messages set status='sent',message_sent_at=now() where id=$1`, [message]); await seed(`update ediel_outbox set status='sent' where ediel_message_id=$1`, [message]) }
const attempt = (m: Mission, message: string, classification: string | null) => seed(`insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at,observed_at,classification)
  values(gen_random_uuid(),$1,$2,'test',$3,'{}','{}',now(),case when $4::text is null then null else now() end,$4)`, [message, m.tenant.company, m.tenant.actor, classification])

type Intent = Parameters<typeof createEdielMessageIntent>[0] & { id: string }
const intents = new Map<string, Intent>()
let coordinated = ''

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`alter role service_role with bypassrls;
    alter table public.ediel_messages disable trigger user;
    alter table public.ediel_messages enable trigger ediel_service_permission_message_bind;
    alter table public.ediel_messages enable trigger ediel_service_permission_agreement_source;
    alter table public.ediel_messages enable trigger ediel_service_permission_requested_method_source;
    create or replace function public.ediel_permission_source_is_current_v1(p_company_id uuid,p_permission_id uuid,p_source_z14_message_id uuid) returns boolean language sql stable as $$ select true $$;
    create or replace function public.ediel_service_assignment_assessment_v1(p_provider_company_id uuid,p_assignment_id uuid) returns jsonb language sql as $$ select '{"status":"authorized"}'::jsonb $$;
    create or replace function gridex_service_permission.request_timing_source_v1(c uuid,aid uuid,expected_version bigint,require_recorded boolean) returns jsonb language sql as
      $$ select jsonb_build_object('status','authorized','permissionId',l.permission_id,'proof',jsonb_build_object('version',1,'evidenceId',e.id,'sourceHash',e.source_sha256,'sourceReference',e.source_reference,'sourceVersion',e.source_version,
          'networkStart','2026-01-01','networkEnd',null,'reviewId',e.id,'reviewerUserId',e.approved_by,'reviewSequence',1,'scopeBasisVersion',1,'requestDay','2026-12-01'))
         from public.ediel_assignment_permission_links l join public.ediel_service_evidence e on e.assignment_id=l.assignment_id and e.kind='end_user_contract' where l.company_id=c and l.assignment_id=aid $$;
    create or replace function gridex_service_permission.current_request_timing_v1(c uuid,aid uuid,actor uuid,expected_version bigint,require_recorded boolean) returns jsonb language sql as
      $$ select gridex_service_permission.request_timing_source_v1(c,aid,expected_version,require_recorded) $$`)
  // Raderna finns i drift. Schemafilen har bara tabellerna.
  await seed(`insert into gridex_ediel_retention.process_class_catalog values('correction_process_fact_body','facts','fixture') on conflict do nothing`)
  await seed(`insert into gridex_correction_process.epochs(table_name) values('customer_operation_tasks') on conflict do nothing`)
  await seed(`insert into permissions(key,name,is_active) values('metering.write','metering.write',true),('ediel.send','ediel.send',true) on conflict do nothing`)
  for (const t of [A, B]) {
    await seed('insert into auth.users(id,email_confirmed_at) values($1,now())', [t.actor])
    await seed(`insert into user_profiles(id,user_status) values($1,'active')`, [t.actor])
    await seed(`insert into companies(id,name,status) values($1,'BOLAG','active')`, [t.company])
    await seed(`insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values($1,$2,'member','active',true,now())`, [t.company, t.actor])
    await seed(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) select $1,$2,id,key,'allow','active',true from permissions where key in ('metering.write','ediel.send')`, [t.actor, t.company])
    for (const customer of t === A ? [t.customer, OTHER_CUSTOMER] : [t.customer]) await addCustomer(customer, t.company)
    await seed(`insert into tenant_ediel_profiles(id,company_id,environment,is_enabled,valid_from) values($1,$2,'test',true,'2026-01-01Z')`, [t.profile, t.company])
    await seed(`insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values($1,'test',$2,'energy_service_company','2026-01-01Z')`, [t.company, t.provider])
    await seed(`insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values($1,'test',$2,'EdielId',$3,'2026-01-01Z')`, [t.company, t.provider, t.ediel])
  }
  for (const [actor, value] of Object.entries(DSO_EDIEL)) await seed(`insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values($1,'EdielId',$2,true)`, [actor, value])
  await db.exec(readFileSync(MIGRATION, 'utf8'))
  await applyForwardMigration(db, SHARING_END)
}, 120_000)
afterAll(async () => { await db?.close() })
beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T09:00:00Z') })
  ports.from.mockImplementation(from)
  ports.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => ['ediel_coordinate_service_permission_v1', 'ediel_resolve_service_permission_command_v1'].includes(name)
    ? { data: { status: 'permission_required', permissionId: coordinated }, error: null } : rpc(name, args))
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
  ports.finalize.mockImplementation(async ({ draft }: Parameters<typeof finalizeOutboundDraft>[0]) => {
    const raw = draft.rawPayload!
    return (await query(`insert into ediel_messages(company_id,environment,direction,message_family,message_code,raw_payload,status,intent_id,outbound_request_id,customer_id,source_operation_id,transaction_reference,parsed_payload,receiver_ediel_id,immutable_rendered_at,immutable_payload_hash,rule_profile_version_id,rule_pack_checksum)
      values($1,$2,'outbound','PRODAT',$3,$4,'draft',$5,$6,$7,$8,$9,$10,$11,now(),$12,gen_random_uuid(),'fixture') returning *`, [draft.companyId, draft.environment, draft.messageCode, raw, draft.intentId, draft.outboundRequestId, draft.customerId, draft.sourceOperationId,
      draft.transactionReference, draft.parsedPayload, draft.receiverEdielId, hash(raw)]))[0]
  })
  ports.queue.mockImplementation(async ({ messageId }: Parameters<typeof queuePreparedEdielMessage>[0]) => {
    await seed(`update ediel_messages set status='queued' where id=$1`, [messageId])
    await seed(`insert into ediel_outbox(company_id,ediel_message_id,status,lock_key) select company_id,id,'queued',id::text from ediel_messages where id=$1`, [messageId])
  })
  ports.message.mockImplementation(async (id: string) => (await query('select * from ediel_messages where id=$1', [id]))[0] ?? null)
})
afterEach(() => { vi.useRealTimers() })

describe('NY.43: Z18V bär dagens datum när det sänds', () => {
  it('avtalet upphörde i går, Z18V sänds i dag med dagens datum', async () => {
    const m = await ended({ at: '2026-12-21T09:30:00Z' }), message = await queued(requestZ18(m))
    expect(await wireDate(message)).toBe('202612220000')
    expect((await stored(message)).raw_payload).toContain('CAV+B80')
    await expect(mayLeave(m, message)).resolves.toHaveLength(1)
    // Underlaget behåller dagen då avtalet upphörde.
    expect(await query(`select permission_termination_at at from ediel_service_evidence where assignment_id=$1 and kind='service_contract'`, [m.assignment])).toEqual([{ at: new Date('2026-12-21T09:30:00Z') }])
  })
  it('ett Z18V från i går lämnar oss inte, och en ny begäran ger ett nytt med rätt datum', async () => {
    at('2026-12-21T14:00:00Z')
    const m = await ended({ at: '2026-12-21T09:30:00Z' }), old = await queued(requestZ18(m))
    expect(await wireDate(old)).toBe('202612210000')
    at('2026-12-22T07:00:00Z')
    await expect(mayLeave(m, old)).rejects.toThrow('ediel_permission_termination_date_not_today')
    const fresh = await queued(requestZ18(m))
    expect(fresh).not.toBe(old)
    expect(await wireDate(fresh)).toBe('202612220000')
    await expect(mayLeave(m, fresh)).resolves.toHaveLength(1)
    await expect(mayLeave(m, old)).rejects.toThrow('ediel_service_permission_message_cancelled')
    expect(await stored(old)).toMatchObject({ status: 'cancelled', processing_status: 'cancelled', failure_reason: 'ediel_permission_termination_replaced' })
    expect(await query('select status from ediel_outbox where ediel_message_id=$1', [old])).toEqual([{ status: 'superseded' }])
    expect(await query('select company_id,event_type,event_status,created_by from ediel_message_events where ediel_message_id=$1', [old])).toEqual([{ company_id: A.company, event_type: 'cancelled', event_status: 'warning', created_by: A.actor }])
    expect(await query('select outbound_z18_message_id id from metering_permissions where id=$1', [m.permission])).toEqual([{ id: fresh }])
  })
  it('dagen efter kan bytas igen, och bara det senaste får lämna oss', async () => {
    at('2026-12-21T14:00:00Z')
    const m = await ended({ at: '2026-12-21T09:30:00Z' }), first = await queued(requestZ18(m))
    at('2026-12-22T14:00:00Z')
    const second = await queued(requestZ18(m))
    at('2026-12-23T14:00:00Z')
    const third = await queued(requestZ18(m))
    expect(await wireDate(third)).toBe('202612230000')
    for (const old of [first, second]) { expect((await stored(old)).status).toBe('cancelled'); await expect(mayLeave(m, old)).rejects.toThrow('ediel_service_permission_message_cancelled') }
    await expect(mayLeave(m, third)).resolves.toHaveLength(1)
    expect(await query(`select count(*)::int n from ediel_message_events where ediel_message_id=any($1)`, [[first, second]])).toEqual([{ n: 2 }])
  })
  it('ett annullerat Z18V lämnar oss inte', async () => {
    const m = await ended(), message = await queued(requestZ18(m))
    await seed(`update ediel_messages set status='cancelled' where id=$1`, [message])
    await expect(mayLeave(m, message)).rejects.toThrow('ediel_service_permission_message_cancelled')
  })
  it('ett Z18V som stoppas vid dygnsskiftet ger en uppgift, och bara en', async () => {
    at('2026-12-21T14:00:00Z')
    const m = await ended({ at: '2026-12-21T09:30:00Z' }), message = await queued(requestZ18(m))
    at('2026-12-22T00:10:00Z')
    const error = await failure(loads(m, message))
    expect(error).toBe('ediel_permission_termination_date_not_today')
    expect(await failure(mayLeave(m, message))).toBe(error)
    const fail = async (text: string) => { await db.query(`update ediel_outbox set status='failed',last_error=$2 where ediel_message_id=$1`, [message, text]); await seed(`update ediel_outbox set status='queued' where ediel_message_id=$1`, [message]) }
    const tasks = () => query(`select company_id,customer_id,status,priority,assigned_to,title,description from customer_operation_tasks where metadata->>'edielMessageId'=$1 and task_type<>'ediel_outbox_unsent'`, [message])
    await fail('ett annat fel')
    expect(await tasks()).toEqual([])
    await fail(`P0001: ${error}`)
    await fail(`P0001: ${error}`)
    expect(await tasks()).toEqual([{ company_id: A.company, customer_id: A.customer, status: 'open', priority: 'high', assigned_to: A.actor, title: 'Uppsägningen av tillståndet skickades inte', description: expect.stringContaining('Begär uppsägningen igen') }])
  })
  it('dagens Z18V går igenom den första kontrollen, ett annullerat från i går ger ingen uppgift om fel datum', async () => {
    const m = await ended(), message = await queued(requestZ18(m))
    await expect(loads(m, message)).resolves.toBeUndefined()
    await seed(`update ediel_messages set status='cancelled' where id=$1`, [message])
    at('2026-12-23T09:00:00Z')
    expect(await failure(loads(m, message))).toBe('ediel_service_permission_message_cancelled')
  })
  it('dagens Z18V är annullerat: en ny begäran samma dag säger det, och nästa dag blir det ett nytt', async () => {
    const m = await ended(), message = await queued(requestZ18(m))
    expect(await requestZ18(m)).not.toHaveProperty('notice')
    expect(ports.task).not.toHaveBeenCalled()
    await seed(`update ediel_messages set status='cancelled' where id=$1`, [message])
    expect(await requestZ18(m)).toMatchObject({ status: 'existing', message: { id: message }, notice: expect.stringContaining('igen i morgon') })
    expect(ports.task).toHaveBeenCalledWith(expect.objectContaining({ companyId: A.company, customerId: A.customer, actorUserId: A.actor, requirePersisted: true, description: expect.stringContaining('annullerat') }))
    at('2026-12-23T09:00:00Z')
    expect(await wireDate(await queued(requestZ18(m)))).toBe('202612230000')
  })
  it('samma dag ger en ny begäran samma Z18V', async () => {
    const m = await ended(), message = await queued(requestZ18(m))
    at('2026-12-22T20:00:00Z')
    expect(await requestZ18(m)).toMatchObject({ status: 'existing', message: { id: message } })
    expect(await messages(m, 'Z18')).toEqual([message])
  })
  it('redan sänt: nästa dag blir det inget andra Z18V', async () => {
    const m = await ended(), message = await queued(requestZ18(m))
    await leaves(message)
    at('2026-12-23T09:00:00Z')
    expect(await requestZ18(m)).toMatchObject({ status: 'existing', message: { id: message } })
    expect(await messages(m, 'Z18')).toEqual([message])
    expect((await stored(message)).status).toBe('sent')
  })
  it.each([['utan svar från servern', null], ['med okänt utfall', 'unknown'], ['delvis mottaget', 'partial']])('osäker sändning (%s): det befintliga lämnas tillbaka nästa dag', async (_name, classification) => {
    const m = await ended(), message = await queued(requestZ18(m))
    await attempt(m, message, classification)
    at('2026-12-23T09:00:00Z')
    expect(await requestZ18(m)).toMatchObject({ status: 'existing', message: { id: message } })
    expect(await messages(m, 'Z18')).toEqual([message])
    // Datumet ligger fast, så samma meddelande kan följas upp.
    await expect(mayLeave(m, message)).resolves.toHaveLength(1)
  })
  it.each(['sent', 'delivery_uncertain'])('utkorgen säger %s: det räknas som sänt, även när meddelandet inte har hunnit märkas', async status => {
    const m = await ended(), message = await queued(requestZ18(m))
    await seed('update ediel_outbox set status=$2 where ediel_message_id=$1', [message, status])
    at('2026-12-23T09:00:00Z')
    expect(await requestZ18(m)).toMatchObject({ status: 'existing', message: { id: message } })
    expect(await messages(m, 'Z18')).toEqual([message])
    await expect(mayLeave(m, message)).resolves.toHaveLength(1)
  })
  it.each(['pre_connect_negative', 'explicit_negative', 'all_rejected'])('ett försök som bevisligen inte gick fram (%s) räknas inte som sänt', async classification => {
    const m = await ended(), old = await queued(requestZ18(m))
    await attempt(m, old, classification)
    at('2026-12-23T09:00:00Z')
    await expect(mayLeave(m, old)).rejects.toThrow('ediel_permission_termination_date_not_today')
    expect(await wireDate(await queued(requestZ18(m)))).toBe('202612230000')
    expect((await stored(old)).status).toBe('cancelled')
  })
  it('avtalets slut ligger framåt: inget Z18V ännu', async () => {
    const m = await ended({ at: '2026-12-22T09:01:00Z' })
    expect(await requestZ18(m)).toEqual(held('permission_termination_not_reached'))
    expect(await messages(m, 'Z18')).toEqual([])
    at('2026-12-22T09:01:00Z')
    expect(await wireDate(await queued(requestZ18(m)))).toBe('202612220000')
  })
  it.each([
    ['kl. 23.59 svensk vintertid', '2026-12-22T22:59:00Z', '202612220000'],
    ['kl. 00.01 svensk vintertid', '2026-12-22T23:01:00Z', '202612230000'],
    ['den 1 juli', '2026-07-01T08:00:00Z', '202607010000'],
    ['kl. 23.59 svensk sommartid', '2026-07-01T21:59:00Z', '202607010000'],
    ['kl. 00.01 svensk sommartid', '2026-07-01T22:01:00Z', '202607020000'],
    ['dagen då sommartiden börjar', '2027-03-28T10:00:00Z', '202703280000'],
    ['dagen då sommartiden slutar', '2026-10-25T10:00:00Z', '202610250000'],
  ])('%s är det den svenska dagens datum', async (_name, now, expected) => {
    at(now)
    const m = await ended({ at: '2026-06-30T10:00:00Z' }), message = await queued(requestZ18(m))
    expect(await wireDate(message)).toBe(expected)
    await expect(mayLeave(m, message)).resolves.toHaveLength(1)
  })
  describe('Z18V från tiden före regeln', () => {
    /** Underlaget och nyckeln som de sparades förut: avtalets slut och ingen dag i nyckeln. */
    async function before(m: Mission, sent: boolean) {
      const message = await queued(requestZ18(m)), [origin] = await query<{ intent_id: string, command_key: string }>('select intent_id,command_key from gridex_service_permission.origins where message_id=$1', [message])
      const intent = intents.get(origin.intent_id)!, old = JSON.stringify('2026-12-21T09:30:00+00:00'), undated = (key: string) => key.replace(/:\d{4}-\d{2}-\d{2}$/, '')
      expect(undated(origin.command_key)).not.toBe(origin.command_key)
      intent.idempotencyKey = undated(intent.idempotencyKey)
      await seed(`update gridex_service_permission.origins set command_key=$2,basis=jsonb_set(basis,'{objects,0,permissionEnd}',$3::jsonb) where intent_id=$1`, [intent.id, undated(origin.command_key), old])
      await seed(`update ediel_message_intents set idempotency_key=$2,payload=jsonb_set(payload,'{sourcePermissionBasis,objects,0,permissionEnd}',$3::jsonb) where id=$1`, [intent.id, intent.idempotencyKey, old])
      if (sent) await leaves(message)
      return message
    }
    it('sänt: det befintliga lämnas tillbaka', async () => {
      const m = await ended(), message = await before(m, true)
      at('2026-12-23T09:00:00Z')
      expect(await requestZ18(m)).toMatchObject({ status: 'existing', message: { id: message } })
      expect(await messages(m, 'Z18')).toEqual([message])
    })
    it('inte sänt: det lämnar oss inte och ersätts', async () => {
      const m = await ended(), message = await before(m, false)
      await expect(mayLeave(m, message)).rejects.toThrow('ediel_permission_termination_date_not_today')
      expect(await wireDate(await queued(requestZ18(m)))).toBe('202612220000')
      expect((await stored(message)).status).toBe('cancelled')
    })
  })
  it('ett annat uppdrags Z18V för samma tillstånd går ut i dag: inget andra', async () => {
    const m = await ended(), message = await queued(requestZ18(m))
    const shared = await mission({ status: 'ended', permission: m.permission, points: m.points })
    await terminationEvidence(shared, '2026-12-21T09:30:00Z')
    expect(await requestZ18(shared)).toEqual(held('prior_termination_cycle_not_source_cancelled'))
    await expect(mayLeave(m, message)).resolves.toHaveLength(1)
    // Nästa dag gäller det inte längre, så det andra uppdraget kan avsluta tillståndet.
    at('2026-12-23T09:00:00Z')
    expect(await wireDate(await queued(requestZ18(shared)))).toBe('202612230000')
    expect((await stored(message)).status).toBe('cancelled')
  })
  it('ett annat bolags Z18V rörs inte', async () => {
    at('2026-12-21T14:00:00Z')
    const own = await ended({ at: '2026-12-21T09:30:00Z' }), other = await ended({ at: '2026-12-21T09:30:00Z', tenant: B })
    await queued(requestZ18(own))
    const foreign = await queued(requestZ18(other))
    at('2026-12-22T09:00:00Z')
    await queued(requestZ18(own))
    expect((await stored(foreign)).status).toBe('queued')
    const crossed = await prepareAndQueueServicePermissionZ18({ ...command(own), assignmentId: other.assignment, permissionId: other.permission }).then(() => 'gick', () => 'nekad')
    expect(crossed).toBe('nekad')
    expect(await messages(other, 'Z18')).toEqual([foreign])
  })
})

describe('NY.44: orsaken i eget Z18V', () => {
  it.each(['B79', 'B80'])('%s sänds', async reason => {
    const message = await queued(requestZ18(await ended({ at: '2026-12-21T09:30:00Z', reason })))
    expect((await stored(message)).raw_payload).toContain(`CAV+${reason}`)
  })
  it('B77 följt av ett rättat underlag med B80: Z18V sänds med B80', async () => {
    const m = await ended({ at: '2026-12-21T09:30:00Z', reason: 'B77' })
    expect(await requestZ18(m)).toEqual(held('own_termination_reason_not_allowed'))
    await terminationEvidence(m, '2026-12-21T09:30:00Z', 'B80')
    expect((await stored(await queued(requestZ18(m)))).raw_payload).toContain('CAV+B80')
  })
  it('två tillåtna underlag som säger olika hålls fortfarande', async () => {
    const m = await ended({ at: '2026-12-21T09:30:00Z', reason: 'B79' })
    await terminationEvidence(m, '2026-12-21T09:30:00Z', 'B80')
    expect(await requestZ18(m)).toEqual(held('source_assessed_permission_termination'))
  })
  describe('ett skickat Z18V med en orsak som inte längre är tillåten', () => {
    async function sentWith(reason: string, points = 1) {
      const m = await ended()
      if (points > 1) await approve(m, { points: ['735999000090000090'] })
      const message = await queued(requestZ18(m))
      await seed(`update gridex_service_permission.origins set basis=jsonb_set(basis,'{terminationReason}',to_jsonb($2::text)) where message_id=$1`, [message, reason])
      await seed(`update ediel_service_evidence set permission_termination_reason=$2 where assignment_id=$1 and kind='service_contract'`, [m.assignment, reason])
      await leaves(message)
      at('2026-12-23T09:00:00Z')
      return { m, message, replace: () => terminationEvidence(m, '2026-12-21T09:30:00Z', 'B80') }
    }
    it.each(['B77', 'B78'])('%s nekades: ett nytt med B80 och dagens datum sänds', async reason => {
      const { m, message, replace } = await sentWith(reason)
      await refused(m, message)
      expect(await requestZ18(m)).toEqual(held('own_termination_reason_not_allowed'))
      await replace()
      const fresh = await queued(requestZ18(m))
      expect((await stored(fresh)).raw_payload).toContain('CAV+B80')
      expect(await wireDate(fresh)).toBe('202612230000')
      await expect(mayLeave(m, fresh)).resolves.toHaveLength(1)
      await expect(loads(m, fresh)).resolves.toBeUndefined()
      expect((await stored(message)).status).toBe('sent')
    })
    it('utan negativt svar blir det inget andra', async () => {
      const { m, replace } = await sentWith('B77')
      await replace()
      expect(await requestZ18(m)).toEqual(held('prior_termination_cycle_not_source_cancelled'))
    })
    it('ett annat bolags svar räknas inte', async () => {
      const { m, message, replace } = await sentWith('B77')
      await refused({ ...m, tenant: B }, message)
      await replace()
      expect(await requestZ18(m)).toEqual(held('prior_termination_cycle_not_source_cancelled'))
    })
    it('flera anläggningar: bara när hela meddelandet nekades', async () => {
      const { m, message, replace } = await sentWith('B77', 2)
      await refused(m, message)
      await replace()
      expect(await requestZ18(m)).toEqual(held('prior_termination_cycle_not_source_cancelled'))
      await refused(m, message, 'message')
      await queued(requestZ18(m))
    })
    it('en tillåten orsak som nekades öppnar inget nytt: det rättas', async () => {
      const { m, message, replace } = await sentWith('B79')
      await refused(m, message)
      await seed(`delete from ediel_service_evidence where assignment_id=$1 and kind='service_contract'`, [m.assignment])
      await replace()
      expect(await requestZ18(m)).toEqual(held('prior_termination_cycle_not_source_cancelled'))
    })
  })
  it.each(['B77', 'B78', 'E37'])('%s sänds inte, och den sparade raden ändras inte', async reason => {
    // Spärren mot E37 gäller nya rader. Äldre rader kan finnas kvar.
    const guard = 'ediel_service_evidence_own_z18_reason_v2', [{ rule }] = await query<{ rule: string }>('select pg_get_constraintdef(oid) rule from pg_constraint where conname=$1', [guard])
    await db.exec(`alter table ediel_service_evidence drop constraint ${guard}`)
    const m = await ended({ at: '2026-12-21T09:30:00Z', reason })
    await db.exec(`alter table ediel_service_evidence add constraint ${guard} ${rule}`)
    expect(await requestZ18(m)).toEqual(held('own_termination_reason_not_allowed'))
    expect(await messages(m, 'Z18')).toEqual([])
    expect(await query(`select permission_termination_reason reason from ediel_service_evidence where assignment_id=$1 and kind='service_contract'`, [m.assignment])).toEqual([{ reason }])
  })
})

describe('NY.45: en andra Z13 prövas mot samma undertyp', () => {
  /** En egen kund per prov, så att proven inte ser varandras begäran. */
  const customer = async () => {
    const id = randomUUID()
    await addCustomer(id, A.company)
    return id
  }
  const HISTORY = { mode: 'VH' as const, start: '2026-06-30T23:00:00Z', end: '2026-09-30T23:00:00Z' }
  const SAME = 'z13_same_sites_open_or_approved'
  async function waiting(own: Parameters<typeof mission>[0]) {
    const m = await mission(own), message = await queued(requestZ13(m))
    await leaves(message)
    await seed(`update metering_permissions set status='waiting_for_customer_approval' where id=$1`, [m.permission])
    return { ...m, message }
  }
  it('Z13V väntar på svar sedan fem dagar: Z13VH för samma anläggning sänds', async () => {
    const own = { customer: await customer(), points: ['735999000090000001'] }
    at('2026-12-17T09:00:00Z')
    await waiting(own)
    at('2026-12-22T09:00:00Z')
    const message = await queued(requestZ13(await mission({ ...own, ...HISTORY })))
    expect((await stored(message)).raw_payload).toContain('CAV+S18')
  })
  it('Z13V är godkänd: Z13VH för samma anläggning sänds, och tvärtom', async () => {
    const own = { customer: await customer(), points: ['735999000090000002'] }
    await approve(await waiting(own))
    const history = await mission({ ...own, ...HISTORY })
    await queued(requestZ13(history))
    const reverse = { customer: await customer(), points: ['735999000090000003'] }
    await approve(await waiting({ ...reverse, ...HISTORY }), { start: HISTORY.start, end: HISTORY.end })
    await queued(requestZ13(await mission(reverse)))
  })
  it('Z13V är godkänd för en anläggning: ny Z13V sänds när kunden har en till', async () => {
    const own = { customer: await customer() }
    await approve(await waiting({ ...own, points: ['735999000090000004'] }))
    await queued(requestZ13(await mission({ ...own, points: ['735999000090000004', '735999000090000005'] })))
  })
  it('Z13V är godkänd för samma anläggning: ingen ny för ett annat ändamål', async () => {
    const own = { customer: await customer(), points: ['735999000090000006'] }
    await approve(await waiting(own))
    const again = await mission({ ...own, purpose: 'styrning' })
    expect(await requestZ13(again)).toEqual(held(SAME))
    expect(await messages(again, 'Z13')).toEqual([])
  })
  it('Z13V är obesvarad sedan 30 dagar: ingen ny för samma anläggning', async () => {
    const own = { customer: await customer(), points: ['735999000090000007'] }
    at('2026-11-22T09:00:00Z')
    await waiting(own)
    at('2026-12-22T09:00:00Z')
    expect(await requestZ13(await mission({ ...own, purpose: 'styrning' }))).toEqual(held(SAME))
  })
  describe('nätföretaget nekade begäran med ett negativt kvitto', () => {
    const refuse = (m: Mission & { message: string }, message = m.message) => seed(`insert into gridex_ack_authority.source_correlations(ack_message_id,source_message_id,company_id,environment,ack_payload_hash,source_payload_hash,canonical_assessment_id,ack_family,ack_outcome,ack_scope,acknowledged_references,scope_outcomes,actor_user_id)
      values(gen_random_uuid(),$1,$2,'test',$3,$3,gen_random_uuid(),'APERAK','negative','object','[]','[]',$4)`, [message, m.tenant.company, hash('svar'), m.tenant.actor])
    const refused = async (own: Parameters<typeof mission>[0]) => {
      const m = await waiting(own)
      await seed(`update metering_permissions set status='z13_ready' where id=$1`, [m.permission])
      await refuse(m)
      return m
    }
    it('ny Z13V sänds', async () => {
      const own = { customer: await customer(), points: ['735999000090000040'] }
      await refused(own)
      await queued(requestZ13(await mission(own)))
    })
    it('den nekade begäran rättas inte när en ny redan är öppen', async () => {
      const own = { customer: await customer(), points: ['735999000090000042'] }, first = await refused(own)
      await mayLeave(first, first.message)
      await waiting(own)
      await expect(mayLeave(first, first.message)).rejects.toThrow('ediel_permission_origin_basis_stale')
    })
    it('en rättelse som väntar på svar är en öppen begäran, en nekad rättelse är det inte', async () => {
      const own = { customer: await customer(), points: ['735999000090000041'] }, first = await refused(own), correction = await correct(first), again = await mission(own)
      expect(await requestZ13(again)).toEqual(held(SAME))
      await refuse(first, correction)
      await queued(requestZ13(again))
    })
  })
  it('två anläggningar täcks av var sitt tillstånd: ingen ny för båda', async () => {
    const own = { customer: await customer() }
    await approve(await waiting({ ...own, points: ['735999000090000008'] }))
    await waiting({ ...own, points: ['735999000090000009'] })
    expect(await requestZ13(await mission({ ...own, points: ['735999000090000008', '735999000090000009'] }))).toEqual(held(SAME))
  })
  it.each(['partially_approved', 'active'])('nätföretaget godkände bara en av två (%s): den andra väntar till dag 22', async status => {
    const own = { customer: await customer() }, [yes, no] = status === 'active' ? ['735999000090000010', '735999000090000011'] : ['735999000090000050', '735999000090000051']
    await approve(await waiting({ ...own, points: [yes, no] }), { points: [yes] })
    await seed('update metering_permissions set status=$2 where customer_id=$1', [own.customer, status])
    expect(await requestZ13(await mission({ ...own, points: [yes] }))).toEqual(held(SAME))
    const again = await mission({ ...own, points: [no] })
    expect(await requestZ13(again)).toEqual({ ...held('z13_repeat_within_21_days'), earliestRepeatDate: '2027-01-13' })
    at('2027-01-12T22:59:00Z')
    expect(await requestZ13(again)).toMatchObject(held('z13_repeat_within_21_days'))
    at('2027-01-12T23:00:00Z')
    await queued(requestZ13(again))
  })
  it.each([['rapportperioden har löpt ut', { end: '2026-12-22T09:00:00Z' }], ['tillståndet har upphört', { stopped: '2026-12-22T09:00:00Z' }]])('%s: ny Z13V sänds', async (_name, over) => {
    const own = { customer: await customer(), points: [`7359990000900001${_name.length}`] }
    await approve(await waiting(own), over)
    await queued(requestZ13(await mission(own)))
  })
  it('Z13VH är godkänd eller väntar: ingen ny Z13VH för samma anläggning, oavsett period', async () => {
    const own = { customer: await customer(), points: ['735999000090000014'] }, other = { ...own, ...HISTORY, end: '2026-10-31T23:00:00Z' }
    const first = await waiting({ ...own, ...HISTORY })
    expect(await requestZ13(await mission(other))).toEqual(held(SAME))
    await approve(first, { start: HISTORY.start, end: HISTORY.end })
    expect(await requestZ13(await mission({ ...own, ...HISTORY, purpose: 'styrning' }))).toEqual(held(SAME))
    expect(await requestZ13(await mission(other))).toEqual(held(SAME))
    await seed(`update metering_permissions set status='ended' where id=$1`, [first.permission])
    await queued(requestZ13(await mission(other)))
  })
  describe('annullerad Z13 som ligger kvar i utkorgen', () => {
    const cancel = (message: string) => seed(`update ediel_messages set status='cancelled' where id=$1`, [message])
    it.each(['prepared', 'queued', 'sending'])('%s: den lämnar oss inte, och ingen ny skapas förrän raden är avgjord', async status => {
      const own = { customer: await customer(), points: [`7359990000900006${String(status.length).padStart(2, '0')}`] }
      const first = await mission(own), message = await queued(requestZ13(first)), again = await mission({ ...own, purpose: 'styrning' })
      await cancel(message)
      await seed('update ediel_outbox set status=$2 where ediel_message_id=$1', [message, status])
      await expect(mayLeave(first, message)).rejects.toThrow('ediel_service_permission_message_cancelled')
      expect(await requestZ13(again)).toEqual(held(SAME))
      await seed(`update ediel_outbox set status='failed' where ediel_message_id=$1`, [message])
      await queued(requestZ13(again))
    })
    it('annullerad efter att den gått ut är fortfarande öppen', async () => {
      const own = { customer: await customer(), points: ['735999000090000070'] }, first = await waiting(own)
      await cancel(first.message)
      expect(await requestZ13(await mission({ ...own, purpose: 'styrning' }))).toEqual(held(SAME))
    })
  })
  it.each([
    ['ett annat nätföretag', { dso: OTHER_DSO }],
    ['en annan kund', { customer: OTHER_CUSTOMER }],
    ['ett annat bolag', { tenant: B, customer: B.customer }],
  ])('en begäran för %s hindrar inte', async (_name, other) => {
    const own = { customer: await customer(), points: [`7359990000900002${String(_name.length).padStart(2, '0')}`] }
    await approve(await waiting({ ...own, ...other }))
    await queued(requestZ13(await mission(own)))
  })
  it('en begäran i driftmiljön hindrar inte testmiljön', async () => {
    const own = { customer: await customer(), points: ['735999000090000030'] }
    const live = await waiting(own)
    await approve(live)
    await seed(`update ediel_service_assignments set environment='production' where id=$1`, [live.assignment])
    await queued(requestZ13(await mission(own)))
  })
  it('en egen Z13 som redan har gått ut prövas inte igen när en annan godkänns', async () => {
    const own = { customer: await customer(), points: ['735999000090000031'] }
    at('2026-11-20T09:00:00Z')
    const first = await waiting(own)
    const second = await mission({ ...own, purpose: 'styrning' })
    // Två begäran från tiden före regeln: båda har gått ut.
    await seed(`update metering_permissions set status='rejected_passive_timeout' where id=$1`, [first.permission])
    at('2026-12-22T09:00:00Z')
    const message = await queued(requestZ13(second))
    await leaves(message)
    await approve(first)
    await expect(mayLeave(second, message)).resolves.toHaveLength(1)
  })
  it('av två köade för samma anläggning får bara den första lämna oss', async () => {
    const own = { customer: await customer(), points: ['735999000090000032'] }
    const first = await mission(own), second = await mission({ ...own, purpose: 'styrning' })
    // Den andra köades innan regeln fanns: den ser då inte den första.
    await seed(`update ediel_service_assignments set environment='production' where id=$1`, [first.assignment])
    const later = await (async () => { at('2026-12-22T09:05:00Z'); return queued(requestZ13(second)) })()
    await seed(`update ediel_service_assignments set environment='test' where id=$1`, [first.assignment])
    await seed(`update metering_permissions set status='cancelled' where id=$1`, [second.permission])
    at('2026-12-22T09:00:00Z')
    const earlier = await queued(requestZ13(first))
    await seed(`update metering_permissions set status='z13_ready' where id=$1`, [second.permission])
    await expect(mayLeave(first, earlier)).resolves.toHaveLength(1)
    await expect(mayLeave(second, later)).rejects.toThrow('ediel_permission_origin_basis_stale')
  })
})

describe('uppgiften när en begäran för hand hålls', () => {
  async function task(selection: Record<string, unknown>, customer: string) {
    const { data, error } = await rpc('ediel_service_permission_manual_context_v1', { p_company_id: A.company, p_actor_user_id: A.actor, p_customer_id: customer, p_selection: selection })
    expect(error).toBeNull()
    expect(data).toMatchObject({ status: 'held' })
    return (await query<{ title: string, description: string }>(`select title,description from customer_operation_tasks where company_id=$1 and metadata->>'serviceCommandRequestId'=$2`, [A.company, (data as { requestId: string }).requestId]))[0]
  }
  const ask = (m: Mission, code: string) => ({ assignmentId: m.assignment, permissionId: m.permission, expectedVersion: 1, code })
  it('framtida slut: vänta till slutdagen', async () => {
    expect((await task(ask(await ended({ at: '2026-12-24T09:00:00Z' }), 'Z18'), A.customer)).description).toContain('Vänta till slutdagen')
  })
  it('ett Z18V finns redan: följ upp det', async () => {
    const m = await ended()
    await queued(requestZ18(m))
    const shared = await mission({ status: 'ended', permission: m.permission, points: m.points })
    await terminationEvidence(shared, '2026-12-21T09:30:00Z')
    expect((await task(ask(shared, 'Z18'), A.customer)).description).toContain('Följ upp det Z18V som finns')
  })
  it('Z13 för tillståndet är annullerat: begäran för hand säger det', async () => {
    const m = await mission(), message = await queued(requestZ13(m))
    const reuse = { status: 'reuse_permission', permissionId: m.permission, assignmentId: m.assignment, assignmentVersion: 1, companyId: A.company, customerId: A.customer, code: 'Z13', marketPermissionState: 'pending', accessGranted: false, messageId: message }
    // Vägen dit prövar hela uppdraget. Här prövas bara vad användaren får veta.
    ports.rpc.mockImplementation(async () => ({ data: reuse, error: null }))
    const request = () => prepareManualServicePermission({ companyId: A.company, actorUserId: A.actor, customerId: A.customer, selection: { code: 'Z13', assignmentId: m.assignment, permissionId: m.permission, expectedVersion: 1 } })
    expect(await request()).toEqual(reuse)
    expect(ports.task).not.toHaveBeenCalled()
    await seed(`update ediel_messages set status='cancelled' where id=$1`, [message])
    expect(await request()).toMatchObject({ status: 'reuse_permission', notice: expect.stringContaining('Inget nytt Z13 skapades') })
    const command = { action: 'request_access', assignmentId: m.assignment, permissionId: m.permission, expectedVersion: 1 }
    expect(await executeEdielServiceAdministration({ companyId: A.company, actorUserId: A.actor, command })).toMatchObject({ status: 'reuse_permission', notice: expect.stringContaining('Inget nytt Z13 skapades') })
    expect(ports.task).toHaveBeenCalledTimes(2)
  })
  it('fel orsak: välj B79 eller B80', async () => {
    expect((await task(ask(await ended({ at: '2026-12-21T09:30:00Z', reason: 'B77' }), 'Z18'), A.customer)).description).toMatch(/B80 .* B79 /)
  })
  it.each([
    ['väntar på svar', { mode: 'V' as const }, false, 'TILLSTAND-7 (väntar på svar). Väntar på svar: begär svar (Z14) från nätföretaget.'],
    ['godkänd Z13V', { mode: 'V' as const }, true, 'TILLSTAND-7 (godkänt). Godkänt: avsluta tillståndet med Z18V först, om det inte längre behövs.'],
    ['godkänd Z13VH', { mode: 'VH' as const, start: '2026-06-30T23:00:00Z', end: '2026-09-30T23:00:00Z' }, true, 'TILLSTAND-7 (godkänt). Godkänt: be nätföretaget sända Z15VH när historiken är levererad.'],
  ])('tillstånd finns redan (%s): vilket det är och vad handläggaren ska göra', async (_name, kind, approved, expected) => {
    const customer = randomUUID()
    await addCustomer(customer, A.company)
    const own = { ...kind, customer, points: ['735999000090000080'] }, first = await mission(own)
    await leaves(await queued(requestZ13(first)))
    if (approved) await approve(first)
    await seed(`update metering_permissions set permission_reference='TILLSTAND-7' where id=$1`, [first.permission])
    const again = await mission({ ...own, purpose: 'styrning' })
    // Nödvändigt för att nå underlaget: vägen dit prövar bara att uppdraget äger sitt utkast.
    await db.exec(`alter function public.ediel_resolve_service_permission_command_v1(uuid,uuid,uuid,bigint,uuid) rename to resolve_command_original;
      create function public.ediel_resolve_service_permission_command_v1(uuid,uuid,uuid,bigint,uuid) returns jsonb language sql as $$ select jsonb_build_object('status','permission_required','permissionId',$5) $$`)
    try {
      expect(await task(ask(again, 'Z13'), customer)).toEqual({ title: 'Tillstånd finns redan för anläggningarna',
        description: 'Uppdragets anläggningar ingår redan i ett tillstånd som är godkänt eller väntar på svar: ' + expected })
    } finally {
      await db.exec(`drop function public.ediel_resolve_service_permission_command_v1(uuid,uuid,uuid,bigint,uuid);
        alter function public.resolve_command_original(uuid,uuid,uuid,bigint,uuid) rename to ediel_resolve_service_permission_command_v1`)
    }
  })
  it('andra skäl har kvar den gamla texten', async () => {
    expect((await task({ code: 'Z13' }, A.customer)).title).toBe('Mätvärdestillstånd behöver källunderlag')
  })
})

describe('rättigheter', () => {
  it('de nya hjälpfunktionerna kan inte köras av någon roll utanför databasen', async () => {
    const rows = await query<{ name: string, role: string, ok: boolean }>(`select p.proname name, r role, has_function_privilege(r,p.oid,'execute') ok from pg_proc p join pg_namespace n on n.oid=p.pronamespace, unnest(array['anon','authenticated','service_role']) r
      where n.nspname='gridex_service_permission' and p.proname in ('message_may_have_left_v1','z13_sites_covered_v1','z13_covering_v1','termination_not_sent_task_v1','termination_refused_v1','require_original_source_current_v1')`)
    expect(rows).toHaveLength(18)
    expect(rows.filter(row => row.ok)).toEqual([])
  })
  it('migreringen kan köras en gång till utan att ändra något', async () => {
    const bodies = () => query(`select p.oid::regprocedure::text name, md5(p.prosrc) body from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='gridex_service_permission' order by 1`)
    const first = await bodies()
    await db.exec(readFileSync(MIGRATION, 'utf8'))
    expect(await bodies()).toEqual(first)
  })
})

/** NY.45, NY.42: Z15VH uteblir. En handläggare stänger Z13VH hos oss, och ett nytt får sändas. */
describe('ett Z13VH stängs för hand när Z15VH uteblir', () => {
  const HISTORY = { mode: 'VH' as const, start: '2026-06-30T23:00:00Z', end: '2026-09-30T23:00:00Z' }
  const REASON = 'Nätföretaget svarar inte på frågan om Z15VH.'
  const SAME = 'z13_same_sites_open_or_approved', CLOSED = 'history_permission_closed_locally'
  beforeAll(async () => { await db.exec(readFileSync(CLOSING, 'utf8')) }, 120_000)
  const customer = async () => { const id = randomUUID(); await addCustomer(id, A.company); return id }
  const place = () => [`7359990000${String(++serial + 50_000_000).padStart(8, '0')}`]
  async function history(own: Parameters<typeof mission>[0] = {}, state: 'queued' | 'waiting' | 'approved' = 'approved') {
    const m = await mission({ ...HISTORY, ...own }), message = await queued(requestZ13(m))
    if (state === 'queued') return { ...m, message }
    await leaves(message)
    await seed(`update metering_permissions set status='waiting_for_customer_approval' where id=$1`, [m.permission])
    if (state === 'approved') await approve(m, { start: HISTORY.start, end: HISTORY.end })
    return { ...m, message }
  }
  const close = (permissionId: string, own: { tenant?: Tenant, actor?: string, reason?: unknown } = {}) => {
    const t = own.tenant ?? A
    return executeEdielServiceAdministration({ companyId: t.company, actorUserId: own.actor ?? t.actor, command: { action: 'close_history_permission', permissionId, reason: 'reason' in own ? own.reason : REASON } })
  }
  const closures = (permission: string) => query('select company_id,closed_by,closed_at,reason from ediel_history_permission_local_closures where permission_id=$1', [permission])
  const logged = (permission: string) => query<Record<string, unknown>>(`select company_id,actor_user_id,actor_type,new_values,metadata from audit_logs where action='ediel_history_permission_closed_locally' and entity_id=$1`, [permission])
  const permissionRow = (permission: string) => query('select to_jsonb(p) p,(select jsonb_agg(to_jsonb(s) order by s.id) from metering_permission_sites s where s.metering_permission_id=p.id) sites from metering_permissions p where p.id=$1', [permission])
  const outgoing = () => query('select (select count(*)::int from ediel_messages) messages,(select count(*)::int from ediel_outbox) outbox,(select count(*)::int from ediel_message_intents) intents')

  it('godkänt: stängs med orsak, loggas, sänder inget och ändrar inte tillståndet', async () => {
    const m = await history({ customer: await customer(), points: place() }), before = await permissionRow(m.permission), sent = await outgoing()
    const result = await close(m.permission, { reason: `  ${REASON}  ` })
    expect(result).toMatchObject({ status: 'closed_locally', permissionId: m.permission, alreadyClosed: false, message: expect.stringContaining('bara hos er') })
    expect((result as { message: string }).message).toBe('Tillståndet är stängt, men bara hos er. Inget meddelande har skickats. Nätföretagets tillstånd är inte avslutat. Sparad historik finns kvar.')
    expect(await closures(m.permission)).toEqual([{ company_id: A.company, closed_by: A.actor, closed_at: new Date('2026-12-22T09:00:00Z'), reason: REASON }])
    const [log, ...more] = await logged(m.permission)
    expect(more).toEqual([])
    expect(log).toMatchObject({ company_id: A.company, actor_user_id: A.actor, actor_type: 'user', new_values: { closedLocally: true }, metadata: { reason: REASON, messageSent: false, marketPermissionEnded: false } })
    expect(JSON.stringify(log)).not.toContain(m.points[0])
    expect(await permissionRow(m.permission)).toEqual(before)
    expect(await outgoing()).toEqual(sent)
  })
  it('efter stängning sänds ett nytt Z13VH, inte före', async () => {
    const own = { customer: await customer(), points: place() }, first = await history(own), again = await mission({ ...own, ...HISTORY })
    expect(await requestZ13(again)).toEqual(held(SAME))
    await close(first.permission)
    const message = await queued(requestZ13(again))
    expect((await stored(message)).raw_payload).toContain('CAV+S18')
    await expect(mayLeave(again, message)).resolves.toHaveLength(1)
    // Det nya spärrar i sin tur nästa.
    expect(await requestZ13(await mission({ ...own, ...HISTORY }))).toEqual(held(SAME))
  })
  it('väntar på svar: stängs, men en ny begäran väntar fortfarande till dag 22', async () => {
    const own = { customer: await customer(), points: place() }, first = await history(own, 'waiting'), again = await mission({ ...own, ...HISTORY })
    expect(await close(first.permission)).toMatchObject({ status: 'closed_locally', message: 'Begäran är stängd, men bara hos er. Inget meddelande har skickats. Nätföretaget har inte svarat på begäran.' })
    const state = async () => (await readHistoryPermissionStates(A.company, [first.permission])).get(first.permission)!
    expect(await state()).toMatchObject({ closure: { awaitingAnswer: true }, approved: false })
    expect(gridOwnerStateText(await state())).toBe('Nätföretaget har inte svarat på begäran.')
    expect(await requestZ13(again)).toEqual({ ...held('z13_repeat_within_21_days'), earliestRepeatDate: '2027-01-13' })
    at('2027-01-13T09:00:00Z')
    await queued(requestZ13(again))
    // Godkänner nätföretaget efter stängningen ska det synas.
    await approve(first, { start: HISTORY.start, end: HISTORY.end })
    expect(gridOwnerStateText(await state())).toBe('Nätföretaget har godkänt begäran efter stängningen. Nätföretagets tillstånd är inte avslutat.')
  })
  it('nätföretaget avvisar begäran efter stängningen: det visas, tills en rättelse har gått ut', async () => {
    const m = await history({ customer: await customer(), points: place() }, 'waiting')
    await close(m.permission)
    const text = async () => gridOwnerStateText((await readHistoryPermissionStates(A.company, [m.permission])).get(m.permission)!)
    expect(await text()).toBe('Nätföretaget har inte svarat på begäran.')
    await refused(m, m.message)
    expect(await text()).toBe('Nätföretaget har avvisat begäran.')
    expect(await close(m.permission)).toMatchObject({ alreadyClosed: true, message: expect.stringMatching(/^Begäran är stängd.*Nätföretaget har avvisat begäran\.$/) })
    const corrected = await correct(m)
    expect(await text()).toBe('Nätföretaget har inte svarat på begäran.')
    // En rättelse som inte har gått ut ändrar inget.
    await seed(`update ediel_messages set status='queued',message_sent_at=null where id=$1`, [corrected])
    expect(await text()).toBe('Nätföretaget har avvisat begäran.')
  })
  it('omkörning: samma svar, en rad och en logg, första orsaken står kvar', async () => {
    const m = await history({ customer: await customer(), points: place() })
    await close(m.permission)
    at('2026-12-23T09:00:00Z')
    expect(await close(m.permission, { reason: 'En annan orsak.' })).toMatchObject({ status: 'closed_locally', alreadyClosed: true, closedAt: expect.stringContaining('2026-12-22'), reason: REASON })
    expect(await closures(m.permission)).toMatchObject([{ reason: REASON }])
    expect(await logged(m.permission)).toHaveLength(1)
  })
  it.each([['saknas', undefined], ['är tom', ''], ['är bara blanksteg', '    '], ['är för kort', 'a']])('orsaken %s: stängs inte', async (_name, reason) => {
    const m = await history({ customer: await customer(), points: place() })
    await expect(close(m.permission, { reason })).rejects.toThrow()
    const direct = await rpc('ediel_close_history_permission_locally_v1', { p_company_id: A.company, p_actor_user_id: A.actor, p_permission_id: m.permission, p_reason: reason ?? null })
    expect((direct.error as Error).message).toContain('ediel_history_closure_reason_required')
    expect(await closures(m.permission)).toEqual([])
  })
  it('ett annat bolag kan inte stänga, och dess stängning syns inte hos oss', async () => {
    const m = await history({ customer: await customer(), points: place() })
    await expect(close(m.permission, { tenant: B })).rejects.toThrow('ediel_service_manual_permission_not_owned')
    // En handläggare i ett annat bolag har ingen behörighet i vårt.
    await expect(close(m.permission, { actor: B.actor })).rejects.toThrow('ediel_service_manual_actor_forbidden')
    expect(await closures(m.permission)).toEqual([])
    const theirs = await history({ tenant: B, customer: B.customer, points: m.points })
    await close(theirs.permission, { tenant: B })
    expect(await requestZ13(await mission({ customer: (await query<{ c: string }>('select customer_id c from metering_permissions where id=$1', [m.permission]))[0].c, points: m.points, ...HISTORY }))).toEqual(held(SAME))
  })
  it('utan behörigheten metering.write: stängs inte', async () => {
    const m = await history({ customer: await customer(), points: place() })
    const right = (active: boolean) => seed(`update user_permissions set is_active=$3,status=case when $3 then 'active' else 'revoked' end where user_id=$1 and company_id=$2 and permission_key='metering.write'`, [A.actor, A.company, active])
    await right(false)
    try { await expect(close(m.permission)).rejects.toThrow('ediel_service_manual_actor_forbidden') } finally { await right(true) }
    expect(await closures(m.permission)).toEqual([])
  })
  it.each<[string, string, () => Promise<Mission>]>([
    ['Z13V', 'history_permission_required', async () => { const m = await mission({ customer: await customer(), points: place() }); await leaves(await queued(requestZ13(m))); await approve(m); return m }],
    ['ett utkast', 'history_permission_not_open', async () => mission({ ...HISTORY, customer: await customer(), points: place() })],
    ['ett Z13VH som ligger i utkorgen', 'history_request_not_sent', async () => history({ customer: await customer(), points: place() }, 'queued')],
    ['ett avslutat tillstånd', 'history_permission_not_open', async () => { const m = await history({ customer: await customer(), points: place() }); await seed(`update metering_permissions set status='ended' where id=$1`, [m.permission]); return m }],
    ['en nekad begäran', 'history_permission_not_open', async () => { const m = await history({ customer: await customer(), points: place() }, 'waiting'); await refused(m, m.message); return m }],
    ['ett tillstånd där Z15VH har kommit med ett senare slut', 'history_delivery_end_received', async () => {
      const m = await history({ customer: await customer(), points: place() })
      await seed(`update metering_permission_sites set permission_end_at='2027-01-31T23:00:00Z' where metering_permission_id=$1`, [m.permission])
      await seed(`update metering_permissions set inbound_z15_message_id=gen_random_uuid(),metadata=metadata||'{"z15":{"reason":"S18"}}' where id=$1`, [m.permission])
      return m
    }],
  ])('%s stängs inte', async (_name, code, make) => {
    const m = await make()
    expect(await close(m.permission)).toEqual({ status: 'held', missing: [code], message: expect.stringMatching(/\S/) })
    expect(await closures(m.permission)).toEqual([])
    expect(await logged(m.permission)).toEqual([])
  })
  it('ett stängt tillstånd återanvänds inte: samma uppdrag får veta det, ett nytt får ett eget', async () => {
    const own = { customer: await customer(), points: place() }, first = await history(own), again = await mission({ ...own, ...HISTORY })
    await seed('delete from ediel_assignment_permission_links where assignment_id=$1', [again.assignment])
    const coordinate = async (m: Mission) => (await query<{ r: { status: string, permissionId: string } }>(`select gridex_service_administration.coordinate_before_manual_resolution_v1($1,$2,$3,1,'request_access') r`, [A.company, m.assignment, A.actor]))[0].r
    expect(await coordinate(first)).toEqual({ status: 'reuse_permission', permissionId: first.permission })
    await close(first.permission)
    const fresh = await coordinate(again)
    expect(fresh.status).toBe('permission_required')
    expect(fresh.permissionId).not.toBe(first.permission)
    // Den verkliga vägen för hand: uppdraget är bundet till det stängda tillståndet. Porten släpper fram det till lösaren.
    await seed(`update metering_permissions set status='z13_ready',outbound_z13_message_id=null,source_z13_message_id=null where id=$1`, [first.permission])
    const { data } = await rpc('ediel_service_permission_manual_context_v1', { p_company_id: A.company, p_actor_user_id: A.actor, p_customer_id: own.customer, p_selection: { assignmentId: first.assignment, permissionId: first.permission, expectedVersion: 1, code: 'Z13' } })
    expect(data).toMatchObject(held(CLOSED))
    expect(await query(`select title,description from customer_operation_tasks where metadata->>'serviceCommandRequestId'=$1`, [(data as { requestId: string }).requestId]))
      .toEqual([{ title: 'Tillståndet är stängt hos er', description: expect.stringMatching(/Registrera ett nytt uppdrag.*avslutar inte nätföretagets tillstånd/) }])
  })
  it('en rättelse av en stängd och nekad begäran lämnar oss inte', async () => {
    const m = await history({ customer: await customer(), points: place() }, 'waiting')
    await close(m.permission)
    await expect(mayLeave(m, m.message)).resolves.toHaveLength(1)
    await refused(m, m.message)
    await expect(mayLeave(m, m.message)).rejects.toThrow('ediel_permission_origin_basis_stale')
  })
  describe('ett annat ändamål', () => {
    const task = async (m: Mission, customerId: string) => {
      await db.exec(`alter function public.ediel_resolve_service_permission_command_v1(uuid,uuid,uuid,bigint,uuid) rename to resolve_command_original;
        create function public.ediel_resolve_service_permission_command_v1(uuid,uuid,uuid,bigint,uuid) returns jsonb language sql as $$ select jsonb_build_object('status','permission_required','permissionId',$5) $$`)
      try {
        const { data } = await rpc('ediel_service_permission_manual_context_v1', { p_company_id: A.company, p_actor_user_id: A.actor, p_customer_id: customerId, p_selection: { assignmentId: m.assignment, permissionId: m.permission, expectedVersion: 1, code: 'Z13' } })
        return (await query<{ description: string }>(`select description from customer_operation_tasks where metadata->>'serviceCommandRequestId'=$1`, [(data as { requestId: string }).requestId]))[0].description
      } finally {
        await db.exec(`drop function public.ediel_resolve_service_permission_command_v1(uuid,uuid,uuid,bigint,uuid);
          alter function public.resolve_command_original(uuid,uuid,uuid,bigint,uuid) rename to ediel_resolve_service_permission_command_v1`)
      }
    }
    it.each(['V', 'VH'] as const)('Z13%s: tillståndet återanvänds inte, och texten säger varför', async mode => {
      const own = { customer: await customer(), points: place(), ...(mode === 'VH' ? HISTORY : { mode }) }, first = await mission(own)
      await leaves(await queued(requestZ13(first)))
      await approve(first)
      const other = await mission({ ...own, purpose: 'styrning' }), same = await mission(own)
      await seed('delete from ediel_assignment_permission_links where assignment_id=any($1)', [[other.assignment, same.assignment]])
      const coordinate = async (m: Mission) => (await query<{ r: { status: string, permissionId: string } }>(`select gridex_service_administration.coordinate_before_manual_resolution_v1($1,$2,$3,1,'request_access') r`, [A.company, m.assignment, A.actor]))[0].r
      expect(await coordinate(same)).toEqual({ status: 'reuse_permission', permissionId: first.permission })
      const own2 = await coordinate(other)
      expect(own2.status).toBe('permission_required')
      expect(own2.permissionId).not.toBe(first.permission)
      const text = await task({ ...other, permission: own2.permissionId }, own.customer)
      expect(text).toContain('kan inte användas för det här uppdraget, eftersom ändamålet är ett annat')
      if (mode === 'VH') expect(text).toMatch(/Kommer inget Z15VH kan ni stänga tillståndet.*har den förra begäran inte besvarats tidigast dag 22/)
      else expect(text).not.toContain('Z15VH')
    })
    it('samma ändamål: texten säger inget om ändamålet', async () => {
      const own = { customer: await customer(), points: place() }
      await history(own)
      expect(await task(await mission({ ...own, ...HISTORY, end: '2026-10-31T23:00:00Z' }), own.customer)).not.toContain('ändamålet')
    })
  })
  it('bara servern kan stänga och läsa, och raden kan inte ändras eller tas bort', async () => {
    expect(await query(`select r from unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r,'public.ediel_close_history_permission_locally_v1(uuid,uuid,uuid,text)','execute')`)).toEqual([{ r: 'service_role' }])
    expect(await query(`select r,k from unnest(array['anon','authenticated','service_role']) r, unnest(array['select','insert','update','delete','truncate']) k where has_table_privilege(r,'public.ediel_history_permission_local_closures',k)`)).toEqual([{ r: 'service_role', k: 'select' }])
    expect(await query(`select relrowsecurity a,relforcerowsecurity b from pg_class where oid='public.ediel_history_permission_local_closures'::regclass`)).toEqual([{ a: true, b: true }])
    expect(await query(`select r from unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r,'gridex_service_permission.history_closed_locally_v1(uuid,uuid)','execute')`)).toEqual([])
  })
  it('migreringen kan köras igen och vägrar en okänd föregångare', async () => {
    const signature = 'gridex_service_permission.z13_covering_v1(public.ediel_service_assignments,public.metering_permissions)'
    const bodies = () => query(`select p.oid::regprocedure::text name, md5(p.prosrc) body, to_jsonb(p)-'prosrc' rest from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('gridex_service_permission','gridex_service_administration') or p.proname like 'ediel_%service_permission%' order by 1`)
    const first = await bodies()
    await db.exec(readFileSync(CLOSING, 'utf8'))
    expect(await bodies()).toEqual(first)
    const [{ definition, body }] = await query<{ definition: string, body: string }>('select pg_get_functiondef(oid) definition,prosrc body from pg_proc where oid=$1::regprocedure', [signature])
    await db.exec('begin')
    try {
      await db.exec(definition.replace(body, () => `${body}\n-- annan version\n`))
      await expect(db.exec(readFileSync(CLOSING, 'utf8'))).rejects.toThrow('history_closure_predecessor_required')
    } finally { await db.exec('rollback') }
  })
})

describe('D27: avslut av en energidelning som började före den 1 april 2027', () => {
  const BEFORE = '2027-03-31T21:59:59.999Z', ON = '2027-03-31T22:00:00Z', AFTER = '2027-04-01T12:00:00Z'
  const HELD = 'energy_sharing_end_review_required', TEXT = 'Avslut av energidelning som började före april behöver kontrolleras.'
  const sharing = (m: Mission, own: { company?: string } = {}) => seed('insert into energy_sharing_service_links(company_id,case_id,assignment_id,created_by) values($1,gen_random_uuid(),$2,$3)', [own.company ?? m.tenant.company, m.assignment, m.tenant.actor])
  /** Samma prövning som arbetaren gör när försöket förbereds och börjar. */
  const queueCheck = (m: Mission, message: string) => query('select public.gridex_energy_sharing_require_send_v1($1,$2)', [m.tenant.company, message])
  const endedOn = async (when: string, own: { tenant?: Tenant } = {}) => { at(when); return ended({ at: '2027-03-30T09:00:00Z', ...own }) }

  it('före midnatt går uppsägningen som förut', async () => {
    const m = await endedOn(BEFORE)
    await sharing(m)
    const message = await queued(requestZ18(m))
    expect((await stored(message)).raw_payload).toContain('S17')
    await expect(queueCheck(m, message)).resolves.toHaveLength(1)
    expect(ports.task).not.toHaveBeenCalled()
  })
  it.each([ON, AFTER])('%s hålls den: inget meddelande, och bolaget får ett ärende', async when => {
    const m = await endedOn(when)
    await sharing(m)
    expect(await requestZ18(m)).toEqual(held(HELD))
    expect(await messages(m, 'Z18')).toEqual([])
    expect(ports.createIntent).not.toHaveBeenCalled()
    expect(ports.task.mock.calls.map(call => call[0])).toEqual([expect.objectContaining({ companyId: A.company, customerId: A.customer, taskType: 'energy_sharing_end_review', priority: 'high', requirePersisted: true, matchDescription: true, description: expect.stringContaining(TEXT) })])
    expect(ports.task.mock.calls[0][0].description).not.toMatch(/Sänd Z18V/)
  })
  it.each([BEFORE, ON, AFTER])('%s: en uppsägning utan energidelning går som vanligt', async when => {
    const m = await endedOn(when), message = await queued(requestZ18(m))
    await expect(queueCheck(m, message)).resolves.toHaveLength(1)
    await expect(mayLeave(m, message)).resolves.toHaveLength(1)
    expect(ports.task).not.toHaveBeenCalled()
  })
  it('en uppsägning som låg i kön vid midnatt lämnas inte ut', async () => {
    const m = await endedOn(BEFORE)
    await sharing(m)
    const message = await queued(requestZ18(m))
    at(ON)
    await expect(queueCheck(m, message)).rejects.toThrow(HELD)
    expect(await requestZ18(m)).toEqual(held(HELD))
    expect(await messages(m, 'Z18')).toEqual([message])
  })
  it('hålls också när delningen begärdes av ett annat uppdrag med samma tillstånd', async () => {
    const m = await endedOn(ON), first = await mission({ permission: m.permission, status: 'ended' })
    await sharing(first)
    expect(await requestZ18(m)).toEqual(held(HELD))
  })
  it('två bolag: det ena bolagets delning håller inte det andras uppsägning', async () => {
    const a = await endedOn(ON), b = await endedOn(ON, { tenant: B })
    await sharing(a)
    // En rad i fel bolag med samma uppdrag räknas inte heller.
    await sharing(b, { company: A.company })
    expect(await requestZ18(a)).toEqual(held(HELD))
    await queued(requestZ18(b))
    expect(ports.task.mock.calls.every(call => call[0].companyId === A.company)).toBe(true)
  })
  it('avslutat uppdrag: från april ett ärende för kontroll, före dess och utan delning uppmaningen att sända Z18V', async () => {
    const end = async (m: Mission) => {
      ports.task.mockClear()
      await createZ18TerminationTask({ companyId: m.tenant.company, actorUserId: m.tenant.actor, assignmentId: m.assignment, permissionId: m.permission })
      return ports.task.mock.calls.map(call => [call[0].taskType, call[0].description.startsWith(TEXT)])
    }
    const m = await endedOn(BEFORE), plain = await endedOn(BEFORE)
    await sharing(m)
    expect(await end(m)).toEqual([['send_z18_market_termination', false]])
    at(ON)
    expect(await end(m)).toEqual([['energy_sharing_end_review', true]])
    expect(await end(plain)).toEqual([['send_z18_market_termination', false]])
  })
  it('ingen roll kan anropa den inre prövningen', async () => {
    expect(await query(`select r from unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r,'public.gridex_energy_sharing_end_held_v1(uuid,uuid,uuid)','execute')`)).toEqual([])
  })
})
