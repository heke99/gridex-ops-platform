// r4456: D26, D27, D43.1, D43.5, SV.10, V.D18, NY.43
// Från den 1 april 2027 gör en person begäran om energidelning (Z13S) och avslutet (Z18S) på sidan.
// Hela kedjan körs mot databasens egna funktioner i PGlite med hela exportschemat, den verkliga
// renderaren, granskningen och sändningskontrollen. Ersatta portar: vägvalet, lagringen av meddelandet
// och styrkandet av uppdraget. Databasens klocka följer provets. Påhittade parter, inget sänds.
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const ports = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), route: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: ports.rpc, from: ports.from } }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: ports.route }))

import { recordSModeResponse, type SModeOutboxDeps } from '@/lib/ediel/energySharing/sMode'
import { loadSModeReportingContext, type SModeRoute } from '@/lib/ediel/energySharing/sModeReporting'
import { createSModeRequest, sendSModeEnd, sendSModeRequest, withdrawSModeRequest, type SModeRequestDeps } from '@/lib/ediel/energySharing/sModeRequest'
import { outboxErrorText } from '@/lib/ediel/outbox/errorText'
import { canRequeueFailedRow } from '@/lib/ediel/outbox/requeueReadiness'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { operationTaskLabel } from '@/lib/operations/taskGuide'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedProdatRegistry } from './helpers/prodat27Registry'
import { ruleEditionBlock } from './helpers/smodeDb'

const uid = (n: number) => `d3200000-0000-4000-8000-${String(n).padStart(12, '0')}`
type Tenant = { company: string, actor: string, provider: string, profile: string, ediel: string }
const tenant = (n: number, ediel: string): Tenant => ({ company: uid(n), actor: uid(n + 1), provider: uid(n + 2), profile: uid(n + 3), ediel })
const A = tenant(10, '12345'), B = tenant(20, '67890'), DSO = uid(31), READER = uid(33), CLERK = uid(34)
const DSO_EDIEL = '54321', PRODUCT = '8716867000030'
// Begäran får göras från midnatt svensk tid, men lämnas och sändas först en timme senare (normaltid).
const LAST = '2027-03-31T21:59:59.999Z', FIRST = '2027-03-31T22:00:00Z', SEND_CLOSED = '2027-03-31T22:59:59.999Z', SEND_OPEN = '2027-03-31T23:00:00Z', NOON = '2027-04-01T10:00:00Z'
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

vi.setConfig({ testTimeout: 120_000 })
let db: PGlite, serial = 0, checks: unknown[] = []
const at = (iso: string) => { vi.setSystemTime(new Date(iso)) }
const query = async <T>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows
/** Bara fixturrader: utan främmande nycklar och triggrar. Koden som prövas körs alltid med dem på. */
async function seed(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role = replica')
  try { return await db.query(sql, args) } finally { await db.exec('set session_replication_role = origin') }
}
/** Som service_role. */
async function rpc(name: string, args: Record<string, unknown>) {
  await db.exec('set role service_role')
  try {
    const call = `to_jsonb(public.${name}(${Object.keys(args).map((key, i) => `${key} => $${i + 1}`).join(',')}))`
    const list = name === 'gridex_ediel_energy_sharing_activation_v1'
    const rows = await query<{ r: unknown }>(`select ${call} r`, Object.values(args))
    return { data: list ? rows.map(row => row.r).flat() : rows[0].r, error: null }
  } catch (error) { return { data: null, error: { message: (error as Error).message } } } finally { await db.exec('reset role') }
}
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

const outbox: SModeOutboxDeps = {
  rpc, now: () => new Date(),
  loadMessage: async (id, company) => (await query<EdielMessageRow>('select * from ediel_messages where id=$1 and company_id=$2', [id, company]))[0] ?? null,
  createOutboxItem: async input => {
    await seed(`insert into ediel_outbox(company_id,ediel_message_id,status,lock_key,message_family,message_code,environment) values($1,$2,'queued',$3,'PRODAT',$4,$5) on conflict (lock_key) do nothing`,
      [input.message.company_id, input.message.id, input.lockKey, input.message.message_code, input.message.environment])
    return (await query<Record<string, unknown>>('select * from ediel_outbox where lock_key=$1', [input.lockKey]))[0]
  },
}
const deps: SModeRequestDeps = {
  outbox,
  resolveRoute: input => ports.route(input),
  findMessage: async (company, code, operation) => (await query<EdielMessageRow>(`select * from ediel_messages where company_id=$1 and message_code=$2 and source_operation_id=$3 and direction='outbound' and status in ('draft','prepared','queued') order by created_at limit 1`, [company, code, operation]))[0] ?? null,
  finalize: async ({ draft, reportingContext }) => {
    checks.push(reportingContext ?? null)
    return (await query<EdielMessageRow>(`insert into ediel_messages(company_id,environment,direction,message_family,message_code,raw_payload,status,customer_id,source_operation_id,transaction_reference,parsed_payload,sender_ediel_id,receiver_ediel_id,application_reference,communication_route_id,route_profile_id,process_type,message_version,message_standard,transport_type,receiver_email,mailbox,rule_profile_version_id,rule_pack_checksum)
      values($1,$2,'outbound','PRODAT',$3,$4,'prepared',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'edifact',$16,$17,$18,gen_random_uuid(),'prov') returning *`, [draft.companyId, draft.environment, draft.messageCode, draft.rawPayload, draft.customerId, draft.sourceOperationId, draft.transactionReference,
      draft.parsedPayload, draft.senderEdielId, draft.receiverEdielId, draft.applicationReference, draft.communicationRouteId, draft.routeProfileId, draft.processType, draft.messageVersion, draft.transportType, draft.receiverEmail, draft.mailbox]))[0]
  },
  markQueued: async (_actor, id) => seed(`update ediel_messages set status='queued' where id=$1`, [id]),
  sendCheck: async (message, reporting) => (await import('@/lib/ediel/rulebook/sendGuards')).assertRegistryRulebookAllowsSend(message, undefined, reporting),
}

function organisation() {
  const digits = `556${String(++serial).padStart(6, '0')}`
  const sum = [...digits].reduce((total, digit, i) => { const value = Number(digit) * (i % 2 ? 1 : 2); return total + (value > 9 ? value - 9 : value) }, 0)
  return `${digits}${(10 - sum % 10) % 10}`
}
type Sharing = { tenant: Tenant, assignment: string, case: string, point: string, customer: string }
type Own = { tenant?: Tenant, start?: string, network?: string | null, method?: string, role?: string, point?: string, environment?: string, end?: string, term?: string, purpose?: string | null, frequency?: string | null, country?: string }
/** Bekräftat ärende, granskat uppdrag och kopplingen mellan dem. Egen kund, så att 21-dagarsregeln inte smittar. */
async function sharing(own: Own = {}): Promise<Sharing> {
  const t = own.tenant ?? A, assignment = randomUUID(), sharingCase = randomUUID(), customer = randomUUID(), point = own.point ?? `7359990000${String(++serial).padStart(8, '0')}`
  const start = own.start ?? '2027-04-01', environment = own.environment ?? 'test'
  await seed(`insert into customers(id,company_id,customer_type,status,customer_number,company_name,org_number,billing_street,billing_postal_code,billing_city,billing_country) values($1,$2,'business','active',$3,'Testkund',$4,'Provgatan 1','11122','Provstad',$5)`,
    [customer, t.company, `K-${++serial}`, organisation(), own.country ?? 'SE'])
  await seed(`insert into metering_points(company_id,customer_id,site_id,metering_point_id,ediel_metering_point_id,grid_owner_ediel_id,is_test_data) values($1,$2,gen_random_uuid(),$3,$3,$4,$5)`, [t.company, customer, point, DSO_EDIEL, environment === 'test'])
  await seed(`insert into energy_sharing_cases(id,company_id,customer_id,metering_point_id,status,notified_at,confirmed_at,created_by,sharing_start_date) values($1,$2,$3,$4,'bekraftad','2026-12-01Z','2026-12-02Z',$5,$6)`, [sharingCase, t.company, customer, point, t.actor, start])
  await seed(`insert into energy_sharing_case_points(company_id,case_id,metering_point_id,point_type,share,valid_from,created_by) values($1,$2,$3,$4,0.5,'2026-01-01',$5)`, [t.company, sharingCase, point, own.role ?? 'uttag', t.actor])
  await seed(`insert into ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,actor_profile_id,customer_id,dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,data_start,data_end,valid_from,status,scope_basis_version)
    values($1,$2,$3,$4,$5,$6,$7,$8,'V','energidelning',$9,$10,array['quantity'],$11,$12,'2026-01-01Z','active',1)`,
  [assignment, t.company, READER, t.provider, t.profile, customer, DSO, environment, [point], [PRODUCT], `${start}T00:00:00+01:00`, own.end ? `${own.end}T00:00:00+01:00` : null])
  await seed(`insert into gridex_service_administration.scope_versions(company_id,assignment_id,scope_basis_version,scope) select company_id,id,1,gridex_service_administration.scope_v1(a) from ediel_service_assignments a where id=$1`, [assignment])
  await seed(`insert into ediel_service_evidence(company_id,assignment_id,kind,source_reference,source_sha256,source_version,valid_from,status,approved_by,approved_at,approved_assignment_version,permission_purpose_code,permission_reporting_frequency,permission_request_grid_area,permission_reporting_term_kind,permission_customer_classification,permission_agreement_reference,permission_requested_method)
    values($1,$2,'end_user_contract','avtal',$3,'1','2026-01-01Z','verified',$4,'2026-01-01Z',1,$5,$6,'TES',$7,'nonprivate','AVTAL-1',$8)`,
  [t.company, assignment, hash('avtal'), t.actor, own.purpose === undefined ? 'B72' : own.purpose, own.frequency === undefined ? 'D' : own.frequency, own.term ?? (own.end ? 'bounded' : 'indefinite'), own.method ?? 'Z04'])
  await seed(`insert into ediel_service_evidence(company_id,assignment_id,kind,source_reference,source_sha256,source_version,valid_from,status,approved_by,approved_at,approved_assignment_version,permission_network_contract_start)
    values($1,$2,'dso_contract','natavtal',$3,'1','2026-01-01Z','verified',$4,'2026-01-01Z',1,$5)`, [t.company, assignment, hash('natavtal'), t.actor, own.network === undefined ? '2025-01-01' : own.network])
  await asUser(t.actor, 'select public.gridex_energy_sharing_link_service_v1($1,$2,$3)', [t.company, sharingCase, assignment])
  return { tenant: t, assignment, case: sharingCase, point, customer }
}
const activate = (t: Tenant, own: { environment?: string, from?: string, ediel?: string, edition?: string, code?: string } = {}) => seed(`insert into ediel_energy_sharing_s_activations(company_id,environment,dgi_ediel_id,dgi_role_verification_ref,legal_authority_decision_ref,process_authority_decision_ref,capability_owner_register_ref,individual_test_result_ref,role,purpose,quarter_metering_ref,tested_families,tested_messages,edition,tested_association_code,effective_from,recorded_by)
  values($1,$2,$3,'x','x','x','x','x','DGI','energy_sharing','x',array['PRODAT','APERAK'],array['Z13','Z14','Z15','Z18'],$4,$5,$6,$7)`, [t.company, own.environment ?? 'test', own.ediel ?? t.ediel, own.edition ?? 'P27', own.code ?? 'E2SE7A', own.from ?? '2027-04-01', t.actor])

type Env = 'test' | 'production'
const actor = (t: Tenant, own: { user?: string, environment?: Env } = {}) => ({ companyId: t.company, actorUserId: own.user ?? t.actor, environment: own.environment ?? 'test' as Env })
const create = async (m: Sharing, own: { user?: string, environment?: Env, as?: Tenant } = {}) =>
  (await createSModeRequest(deps, { ...actor(own.as ?? m.tenant, own), assignmentId: m.assignment })) as { result: string, request: Record<string, string> }
const handOff = (m: Sharing, requestId: string, own: { environment?: Env, as?: Tenant } = {}) => sendSModeRequest(deps, { ...actor(own.as ?? m.tenant, own), requestId })
const requests = (m: Sharing) => query<Record<string, string | null>>('select * from ediel_energy_sharing_s_requests where case_id=$1 order by prepared_at', [m.case])
const messages = (m: Sharing) => query<EdielMessageRow>('select * from ediel_messages where customer_id=$1 order by created_at', [m.customer])
const queue = (m: Sharing) => query('select o.* from ediel_outbox o join ediel_messages g on g.id=o.ediel_message_id where g.customer_id=$1', [m.customer])
const segments = (message: EdielMessageRow) => message.raw_payload!.split("'").map(segment => segment.trim())

/** Nätföretagets godkännande (Z14S) för den sända begäran, genom den verkliga mottagningen. */
async function approve(m: Sharing, permission: string, now: string) {
  const [request] = await requests(m), start = request.requested_start!, t = m.tenant, decision = '202704051000'
  const scope = { tenant: t.company, principal: t.ediel, counterpart: DSO_EDIEL, point: m.point, reference: request.reference!, environment: 'test' as const }
  const fields = { 207: DSO_EDIEL, 208: t.ediel, 209: m.point, 217: 'Z04', 222: 'D', 223: 'S19', 226: request.reference!, 260: 'TES', 302: start, 322: 'A74', 323: 'B72', 325: permission, 326: decision, 506: PRODUCT, 508: '15:806', 513: request.direction! }
  return recordSModeResponse(rpc, { ...actor(t), sourceReference: `svar-${permission}`, scope, tx: { profile: 'Z14S', at: now, fields },
    proof: { scope, source: 'sänd begäran', at: now, profile: 'Z14S', edition: 'P27', role: 'DGI', purpose: 'energy_sharing', quarter: true, original: 'Z13S', partyAndMandateVerified: true, communicationVerified: true,
      permissionBasisVerified: true, direction: request.direction as 'E17', agreement: 'AVTAL-1', grid: 'TES', permission, customerPurpose: 'B72', requested: start, fixedEnd: null, relationStart: start, decisionTime: decision,
      schedule: { frequency: 'D', product: PRODUCT }, customerKind: 'legal_entity' } })
}
const relation = async (permission: string) => (await query<Record<string, string | null>>('select * from ediel_energy_sharing_s_relations where permission_ref=$1', [permission]))[0]

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`set row_security = on;
    grant usage on schema auth to authenticated;
    alter role service_role with bypassrls;
    alter table public.ediel_messages disable trigger user;
    create or replace function gridex_ediel_services.review_current_v1(e public.ediel_service_evidence) returns boolean language sql stable as $$ select true $$;
    create or replace function public.ediel_service_assignment_assessment_v1(p_provider_company_id uuid,p_assignment_id uuid) returns jsonb language sql as
      $$ select jsonb_build_object('status', case when current_setting('test.assessment', true) = 'held' then 'held' else 'authorized' end) $$;`)
  // Schemafilen har inga rader. Regelutgåvan är den som gäller i drift.
  await db.exec(ruleEditionBlock(readFileSync('supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql', 'utf8')))
  for (const name of ['20270120656001_ediel_unsent_outbox_retry', '20270120656101_ediel_smtp_mailbox_hold', '20270120659001_energy_sharing_end_held', '20270120659101_sharing_watch_tasks',
    '20270120659301_sharing_manual_requests', '20270120659501_sharing_send_day']) await applyForwardMigration(db, name)
  await db.exec(`insert into gridex_correction_process.epochs(table_name) values ('customer_operation_tasks') on conflict do nothing`)
  await db.exec(`insert into gridex_ediel_retention.process_class_catalog values('correction_process_fact_body','facts','fixture') on conflict do nothing`)
  await seedProdatRegistry(db)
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
    for (const environment of ['test', 'production']) {
      await seed(`insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values($1,$2,$3,'energy_service_company','2026-01-01Z')`, [t.company, environment, t.provider])
      await seed(`insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values($1,$2,$3,'EdielId',$4,'2026-01-01Z')`, [t.company, environment, t.provider, t.ediel])
    }
  }
  await user(CLERK, A.company, ['metering.write'])
  await seed(`insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values($1,'EdielId',$2,true)`, [DSO, DSO_EDIEL])
}, 180_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  vi.clearAllMocks()
  checks = []
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOON) })
  await db.exec(`select set_config('test.assessment', '', false)`)
  await seed('delete from ediel_energy_sharing_s_activations')
  await activate(A); await activate(B)
  ports.rpc.mockImplementation(rpc)
  ports.from.mockImplementation(from)
  ports.route.mockImplementation(async ({ companyId, receiverEdielId, environment }: { companyId: string, receiverEdielId: string, environment: string }) => {
    const t = [A, B].find(own => own.company === companyId)!
    return { companyId, environment, actor: { tenantIdentity: { legalActorId: t.provider }, legalActorEdielId: t.ediel, marketRoles: ['energy_service_company'] }, senderEdielId: t.ediel, receiverEdielId, transportType: 'smtp',
      senderSubAddress: null, receiverSubAddress: null, receiverMessageSubAddress: null, applicationReference: '23-DGI-PRODAT', communicationRouteId: uid(1), route: { id: uid(1) }, routeRuntime: { route_profile_id: uid(2) }, mailbox: null,
      receiverEmail: 'dso@example.invalid', senderName: null, receiverName: null } as unknown as SModeRoute
  })
})
afterEach(() => { vi.useRealTimers() })

describe('D26, D27: dagen den nya begäran börjar gälla', () => {
  it('sista stunden i mars går den inte att göra, från midnatt svensk tid går den', async () => {
    const m = await sharing()
    at(LAST)
    await expect(create(m)).rejects.toThrow('ediel_smode_before_effective_date')
    // Databasen säger samma sak på egen hand.
    expect((await rpc('gridex_energy_sharing_z13s_draft_v1', { p_company_id: A.company, p_actor_user_id: A.actor, p_environment: 'test', p_assignment_id: m.assignment })).error?.message).toBe('ediel_smode_before_effective_date')
    expect(await requests(m)).toEqual([])
    at(FIRST)
    expect(await create(m)).toMatchObject({ result: 'created', request: { status: 'ready' } })
    const later = await sharing()
    at(NOON)
    expect(await create(later)).toMatchObject({ result: 'created', request: { status: 'ready' } })
  })

  it('ett bolag som inte är öppnat, eller bara är öppnat för mars, kan inte göra den', async () => {
    const m = await sharing()
    await seed('delete from ediel_energy_sharing_s_activations where company_id=$1', [A.company])
    await expect(create(m)).rejects.toThrow('ediel_smode_activation_evidence_missing')
    await activate(A, { edition: 'P26', code: 'E2SE6A', from: '2027-01-01' })
    await expect(create(m)).rejects.toThrow('ediel_smode_activation_evidence_missing')
    await activate(A, { from: '2027-05-01' })
    await expect(create(m)).rejects.toThrow('ediel_smode_activation_evidence_missing')
    expect(await requests(m)).toEqual([])
  })

  it('behörighet krävs, och öppnat i test öppnar inte produktion', async () => {
    const m = await sharing(), production = await sharing({ environment: 'production' })
    await expect(create(m, { user: CLERK })).rejects.toThrow('ediel_smode_forbidden')
    await expect(create(production, { environment: 'production' })).rejects.toThrow('ediel_smode_activation_evidence_missing')
    // Miljön är uppdragets egen.
    await expect(create(production)).rejects.toThrow('energy_sharing_assignment_not_found')
  })
})

describe('D43.1: begäran (Z13S)', () => {
  it.each([['uttag', 'E17'], ['inmatning', 'E18']])('rollen %s ger riktningen %s, och uppgifterna är de granskade', async (role, direction) => {
    const m = await sharing({ role })
    const { request } = await create(m)
    expect(request).toMatchObject({ company_id: A.company, case_id: m.case, customer_id: m.customer, principal: A.ediel, counterpart: DSO_EDIEL, status: 'ready', direction, agreement: 'AVTAL-1', requested_start: '202704010000' })
    expect(request.reference).toMatch(/^ZS[0-9A-F]{32}$/)
    expect(request.fields).toEqual({ 207: A.ediel, 208: DSO_EDIEL, 217: 'Z04', 222: 'D', 223: 'S19', 226: request.reference, 261: 'AVTAL-1', 302: '202704010000', 323: 'B72', 506: PRODUCT, 513: direction })
    expect(await messages(m)).toEqual([])
  })

  it('en person lämnar den till utkorgen: ett meddelande med styrkta uppgifter, även efter två tryck', async () => {
    const m = await sharing()
    const first = await create(m), again = await create(m)
    expect(again).toMatchObject({ result: 'existing', request: { id: first.request.id } })
    expect(await requests(m)).toHaveLength(1)
    const sent = await handOff(m, first.request.id)
    expect(sent).toMatchObject({ result: 'sent' })
    expect(await handOff(m, first.request.id)).toEqual({ result: 'existing' })
    const [message, ...more] = await messages(m)
    expect(more).toEqual([])
    expect(await queue(m)).toHaveLength(1)
    expect((await requests(m))[0]).toMatchObject({ status: 'sent', outbox_message_id: message.id })
    expect(message).toMatchObject({ status: 'queued', message_code: 'Z13', application_reference: '23-DGI-PRODAT', parsed_payload: { sModeRequestId: first.request.id } })
    expect(segments(message)).toEqual(expect.arrayContaining(['CCI++Z13', 'CAV+S19', 'DTM+90:202704010000:203', `RFF+LI:${first.request.reference}`, 'RFF+ANJ:AVTAL-1', 'CAV+B72']))
    // Tills vidare: inget slutdatum i meddelandet, och ingen anläggning (P27: fält 209 används inte).
    expect(message.raw_payload).not.toContain('DTM+91')
    expect(message.raw_payload).not.toContain(m.point)
    expect(checks).toHaveLength(1)
  })

  it('ett bestämt slut sänds, och ett slut som inte stämmer med avtalet stoppas', async () => {
    const m = await sharing({ end: '2027-09-01' })
    await handOff(m, (await create(m)).request.id)
    expect(segments((await messages(m))[0])).toContain('DTM+91:202709010000:203')
    await expect(create(await sharing({ end: '2027-09-01', term: 'indefinite' }))).rejects.toThrow('energy_sharing_agreement_terms_required')
    await expect(create(await sharing({ term: 'bounded' }))).rejects.toThrow('energy_sharing_agreement_terms_required')
  })

  it.each([
    ['syfte saknas', { purpose: null }, 'energy_sharing_agreement_terms_required'],
    ['hur ofta saknas', { frequency: null }, 'energy_sharing_agreement_terms_required'],
    ['timvärden', { method: 'Z03' }, 'energy_sharing_quarter_metering_required'],
    ['nätavtalets start saknas', { network: null }, 'energy_sharing_network_start_missing'],
    ['start före nätavtalet', { start: '2027-04-01', network: '2027-04-02' }, 'energy_sharing_start_outside_window'],
    ['okänt land', { country: 'NO' }, 'energy_sharing_customer_details_required'],
  ] as [string, Own, string][])('%s: ingen begäran, bara vad som saknas', async (_name, own, code) => {
    const m = await sharing(own)
    await expect(create(m)).rejects.toThrow(code)
    expect(await requests(m)).toEqual([])
  })

  it('ej granskat uppdrag, oklar motpart, fel väg och skyddad kund stoppas', async () => {
    const m = await sharing()
    await db.exec(`select set_config('test.assessment', 'held', false)`)
    await expect(create(m)).rejects.toThrow('energy_sharing_assignment_evidence_required')
    await db.exec(`select set_config('test.assessment', '', false)`)
    const second = randomUUID()
    await seed(`insert into platform_actor_identifiers(id,actor_id,identifier_type,identifier_value,is_verified) values($1,$2,'EdielId','99999',true)`, [second, DSO])
    await expect(create(m)).rejects.toThrow('energy_sharing_network_identity_required')
    await seed('delete from platform_actor_identifiers where id=$1', [second])
    const original = ports.route.getMockImplementation()!
    ports.route.mockImplementationOnce(async input => ({ ...await original(input), receiverEdielId: '99999' }))
    await expect(create(m)).rejects.toThrow('energy_sharing_route_required')
    await seed(`insert into customer_protected_identities(company_id,customer_id,grid_owner_customer_id) values($1,$2,'x')`, [A.company, m.customer])
    await expect(create(m)).rejects.toThrow('energy_sharing_protected_customer')
    expect(await requests(m)).toEqual([])
  })

  it('en start framåt väntar till startdagen och går inte att lämna innan', async () => {
    const m = await sharing({ start: '2027-04-10' })
    const { request } = await create(m)
    expect(request).toMatchObject({ status: 'held', hold_reason: 'future_start', hold_until: '2027-04-10' })
    await expect(handOff(m, request.id)).rejects.toThrow('ediel_smode_request_not_ready')
    at('2027-04-10T08:00:00Z')
    expect((await rpc('gridex_ediel_smode_release_holds_v1', { p_company_id: A.company, p_actor_user_id: A.actor, p_environment: 'test' })).data).toBeGreaterThan(0)
    expect(await handOff(m, request.id)).toMatchObject({ result: 'sent' })
  })

  it('ändrade uppgifter stoppar överlämningen. Begäran dras tillbaka och görs om', async () => {
    const m = await sharing()
    const { request } = await create(m)
    await seed(`update ediel_service_evidence set permission_agreement_reference='AVTAL-2' where assignment_id=$1 and kind='end_user_contract'`, [m.assignment])
    await expect(handOff(m, request.id)).rejects.toThrow('energy_sharing_request_changed')
    expect(await messages(m)).toEqual([])
    await expect(create(m)).rejects.toThrow('ediel_smode_reference_conflict')
    expect(await withdrawSModeRequest(deps, { ...actor(A), requestId: request.id, reason: 'Nytt avtal' })).toMatchObject({ result: 'withdraw', request: { status: 'withdrawn' } })
    expect(await withdrawSModeRequest(deps, { ...actor(A), requestId: request.id, reason: 'Nytt avtal' })).toMatchObject({ result: 'existing' })
    const next = await create(m)
    expect(next).toMatchObject({ result: 'created', request: { agreement: 'AVTAL-2', status: 'ready' } })
    expect(next.request.reference).not.toBe(request.reference)
    await handOff(m, next.request.id)
    await expect(withdrawSModeRequest(deps, { ...actor(A), requestId: next.request.id, reason: 'Ångrat' })).rejects.toThrow('ediel_smode_request_not_withdrawable')
  })

  it('två bolag med samma anläggning: var sin begäran med eget Ediel-id, och ingen når den andras', async () => {
    const point = '735999000099999901', a = await sharing({ point }), b = await sharing({ point, tenant: B })
    const own = await create(a), other = await create(b)
    expect([own.request.principal, other.request.principal]).toEqual([A.ediel, B.ediel])
    expect(own.request.reference).not.toBe(other.request.reference)
    await expect(create(a, { as: B })).rejects.toThrow('energy_sharing_assignment_not_found')
    await expect(handOff(a, own.request.id, { as: B })).rejects.toThrow('ediel_smode_request_not_found')
    await expect(withdrawSModeRequest(deps, { ...actor(B), requestId: own.request.id, reason: 'x' })).rejects.toThrow('ediel_smode_request_not_found')
    await handOff(a, own.request.id); await handOff(b, other.request.id)
    expect((await messages(a)).map(row => [row.company_id, row.sender_ediel_id])).toEqual([[A.company, A.ediel]])
    expect((await messages(b)).map(row => [row.company_id, row.sender_ediel_id])).toEqual([[B.company, B.ediel]])
  })
})

describe('V.D18: kontrollen före sändning', () => {
  it('läser underlaget på nytt för just det meddelandet och stoppar när det inte längre gäller', async () => {
    const m = await sharing()
    await handOff(m, (await create(m)).request.id)
    const [message] = await messages(m)
    const reporting = await loadSModeReportingContext(message, rpc)
    expect(reporting.objects[0]).toMatchObject({ expectedReason: 'S19', term: { kind: 'indefinite' }, purpose: { code: 'B72' } })
    await expect(loadSModeReportingContext({ ...message, company_id: B.company }, rpc)).rejects.toThrow('energy_sharing_request_changed')
    await expect(loadSModeReportingContext({ ...message, id: randomUUID() }, rpc)).rejects.toThrow('energy_sharing_request_changed')
    await expect(loadSModeReportingContext({ ...message, parsed_payload: { ...message.parsed_payload, sModeRequestId: randomUUID() } }, rpc)).rejects.toThrow('energy_sharing_request_changed')
    // Den verkliga sändningskontrollen godkänner meddelandet med underlaget och stoppar det utan.
    await expect(deps.sendCheck(message, reporting)).resolves.toMatchObject({ issues: expect.any(Array) })
    await expect(deps.sendCheck(message, undefined as never)).rejects.toThrow(/PRODAT_REPORTING/)
    await seed(`update ediel_service_evidence set status='revoked' where assignment_id=$1 and kind='end_user_contract'`, [m.assignment])
    await expect(loadSModeReportingContext(message, rpc)).rejects.toThrow(/energy_sharing_request_(changed|held)/)
  })

  it('produktion prövas av den vanliga sändningskontrollen före utkorgen', async () => {
    await activate(A, { environment: 'production' })
    const m = await sharing({ environment: 'production' })
    const { request } = await create(m, { environment: 'production' })
    const blocked = vi.fn(async () => { throw new Error('PRODAT D-villkor blockerar skick') })
    await expect(sendSModeRequest({ ...deps, sendCheck: blocked }, { ...actor(A, { environment: 'production' }), requestId: request.id })).rejects.toThrow('PRODAT D-villkor blockerar skick')
    expect(blocked).toHaveBeenCalledTimes(1)
    expect(await queue(m)).toEqual([])
    expect((await requests(m))[0]).toMatchObject({ status: 'ready', outbox_message_id: null })
    // Nästa försök använder samma meddelande.
    const passed = vi.fn(async () => null)
    expect(await sendSModeRequest({ ...deps, sendCheck: passed }, { ...actor(A, { environment: 'production' }), requestId: request.id })).toMatchObject({ result: 'sent' })
    expect(passed).toHaveBeenCalledWith(expect.objectContaining({ environment: 'production' }), expect.objectContaining({ objects: [expect.objectContaining({ expectedReason: 'S19' })] }))
    expect(await messages(m)).toHaveLength(1)
  })
})

describe('D43.5, NY.43: eget avslut (Z18S)', () => {
  async function approved(permission: string) {
    const m = await sharing()
    await handOff(m, (await create(m)).request.id)
    at('2027-04-05T09:00:00Z')
    expect(await approve(m, permission, '2027-04-05T09:00:00Z')).toMatchObject({ data: { result: 'approved' } })
    return { m, id: (await relation(permission)).id! }
  }
  const end = (id: string, reason: string | null, t = A) => sendSModeEnd(deps, { ...actor(t), relationId: id, reason })

  it('hela kedjan: begäran, godkännande, avslut i dag och ett enda meddelande', async () => {
    const { m, id } = await approved('RATT-1')
    await expect(end(id, 'E37')).rejects.toThrow('ediel_smode_end_reason_invalid')
    await expect(end(id, null)).rejects.toThrow('ediel_smode_end_reason_invalid')
    await expect(end(id, 'B79', B)).rejects.toThrow('ediel_smode_relation_not_found')
    at('2027-05-20T21:59:00Z')
    expect(await end(id, 'B79')).toMatchObject({ result: 'sent' })
    expect(await end(id, 'B79')).toMatchObject({ result: 'existing' })
    await expect(end(id, 'B80')).rejects.toThrow('ediel_smode_relation_already_ending')
    const own = await relation('RATT-1'), sent = (await messages(m)).filter(row => row.message_code === 'Z18')
    expect(own).toMatchObject({ end_source: 'Z18S', end_reason: 'B79', end_time: '202705200000', end_outbox_message_id: sent[0].id })
    // Avslutets ärendereferens är dess egen, inte begärans.
    expect(own.end_reference).toMatch(/^ZE[0-9A-F]{32}$/)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ status: 'queued', parsed_payload: { sModeRelationId: id } })
    expect(segments(sent[0])).toEqual(expect.arrayContaining(['CAV+S19', 'CAV+B79', 'DTM+164:202705200000:203', `RFF+LI:${own.end_reference}`, 'RFF+Z05:TES', 'RFF+Z09:RATT-1']))
    expect(await queue(m)).toHaveLength(2)
  })

  it('ett avslut som blev liggande får den dag då det lämnas', async () => {
    const { m, id } = await approved('RATT-2')
    at('2027-05-20T10:00:00Z')
    await expect(sendSModeEnd({ ...deps, outbox: { ...outbox, createOutboxItem: async () => { throw new Error('avbrott') } }, finalize: async () => { throw new Error('avbrott') } }, { ...actor(A), relationId: id, reason: 'B80' })).rejects.toThrow('avbrott')
    expect(await relation('RATT-2')).toMatchObject({ end_time: '202705200000', end_outbox_message_id: null })
    at('2027-05-21T10:00:00Z')
    expect(await end(id, null)).toMatchObject({ result: 'sent' })
    expect(await relation('RATT-2')).toMatchObject({ end_time: '202705210000', end_reason: 'B80' })
    expect(segments((await messages(m)).at(-1)!)).toContain('DTM+164:202705210000:203')
  })
})

describe('NY.43, D26: Z13S och Z18S prövas igen när de sänds', () => {
  const end = (id: string, reason: string | null, t = A) => sendSModeEnd(deps, { ...actor(t), relationId: id, reason })
  const failure = async (work: Promise<unknown>) => { try { await work; return null } catch (error) { return (error as Error).message } }
  /** Samma kontroll som transporten gör när försöket förbereds och när det börjar. */
  const leaves = (message: { id: string, company_id?: string | null }) => failure(query('select public.gridex_energy_sharing_require_send_v1($1,$2)', [message.company_id, message.id]))
  const stored = async (id: string) => (await query<EdielMessageRow>('select * from ediel_messages where id=$1', [id]))[0]
  const row = async (id: string) => (await query<Record<string, string>>('select * from ediel_outbox where ediel_message_id=$1', [id]))[0]
  const ends = async (m: Sharing) => (await messages(m)).filter(message => message.message_code === 'Z18')
  const tasks = (m: Sharing) => query<Record<string, unknown>>('select company_id,task_type,status from customer_operation_tasks where customer_id=$1 or metadata->>\'edielMessageId\'=any(select id::text from ediel_messages where customer_id=$1) order by created_at', [m.customer])
  const fail = (id: string, error: string) => query(`update ediel_outbox set status='failed',last_error=$2 where ediel_message_id=$1`, [id, error])
  const watch = async () => { const own = await rpc('gridex_energy_sharing_watch_tasks_v1', { p_environment: 'test' }); expect(own.error).toBeNull(); return own.data }

  async function approvedBy(t: Tenant, permission: string) {
    at(NOON)
    const m = await sharing({ tenant: t })
    await handOff(m, (await create(m)).request.id)
    at('2027-04-05T09:00:00Z')
    expect(await approve(m, permission, '2027-04-05T09:00:00Z')).toMatchObject({ data: { result: 'approved' } })
    return { m, id: (await relation(permission)).id! }
  }
  async function queuedOverMidnight(t: Tenant, permission: string) {
    const own = await approvedBy(t, permission)
    at('2027-05-20T21:50:00Z')
    expect(await end(own.id, 'B80', t)).toMatchObject({ result: 'sent' })
    const [message] = await ends(own.m)
    expect(await leaves(message)).toBeNull()
    return { ...own, message }
  }

  it('Z13S och Z18S lämnas och sänds inte före kl. 00 normaltid den 1 april, men en sekund senare går det', async () => {
    const m = await sharing()
    at(FIRST)
    const { request } = await create(m)
    at(SEND_CLOSED)
    await expect(handOff(m, request.id)).rejects.toThrow('ediel_smode_before_effective_date')
    // Databasen säger samma sak på egen hand.
    const own = { p_company_id: A.company, p_actor_user_id: A.actor, p_environment: 'test' }
    for (const [name, args] of [['gridex_energy_sharing_z13s_handoff_v1', { p_request_id: request.id }], ['gridex_energy_sharing_z18s_draft_v1', { p_relation_id: randomUUID(), p_reason: 'B80' }],
      ['gridex_ediel_smode_outbox_claim_v1', { p_request_id: request.id, p_message_id: randomUUID() }], ['gridex_ediel_smode_z18s_outbox_claim_v1', { p_relation_id: randomUUID(), p_message_id: randomUUID() }]] as const) {
      expect((await rpc(name, { ...own, ...args })).error?.message, name).toBe('ediel_smode_before_effective_date')
    }
    expect(await messages(m)).toEqual([])
    at(SEND_OPEN)
    expect(await handOff(m, request.id)).toMatchObject({ result: 'sent' })
    const [message] = await messages(m)
    expect(await leaves(message)).toBeNull()
    at(SEND_CLOSED)
    expect(await leaves(message)).toBe('ediel_smode_before_effective_date')
  })

  it('ett avslut från i går sänds inte, ger en uppgift och kan lämnas på nytt med dagens datum', async () => {
    const { m, id, message: old } = await queuedOverMidnight(A, 'NATT-1'), other = await queuedOverMidnight(B, 'NATT-2')
    const before = await relation('NATT-1')
    at('2027-05-20T22:00:00Z')
    expect(await leaves(old)).toBe('ediel_smode_end_date_not_today')
    await fail(old.id, 'P0001: ediel_smode_end_date_not_today')
    expect(await tasks(m)).toEqual([{ company_id: A.company, task_type: 'energy_sharing_end_not_sent', status: 'open' }])
    // Samma fel igen ger ingen andra uppgift. Bevakningen påstår inte att nätägaren låter bli att svara.
    await query(`update ediel_outbox set status='queued' where ediel_message_id=$1`, [old.id])
    await fail(old.id, 'P0001: ediel_smode_end_date_not_today')
    await watch()
    expect(await tasks(m)).toHaveLength(1)
    expect(await tasks(other.m)).toEqual([])
    // Avslutet väntar åter på att lämnas.
    expect(await relation('NATT-1')).toMatchObject({ end_handed_off_at: null, end_confirmed_at: null })
    await expect(end(id, null, B)).rejects.toThrow('ediel_smode_relation_not_found')
    at('2027-05-21T08:00:00Z')
    expect(await end(id, null)).toMatchObject({ result: 'sent' })
    const [first, fresh, ...more] = await ends(m), after = await relation('NATT-1')
    expect(more).toEqual([])
    expect(first).toMatchObject({ id: old.id, status: 'cancelled', processing_status: 'cancelled', failure_reason: 'ediel_smode_end_replaced' })
    expect(await row(old.id)).toMatchObject({ status: 'superseded', last_error: 'ediel_smode_end_replaced' })
    expect(after).toMatchObject({ end_time: '202705210000', end_reason: 'B80', end_outbox_message_id: fresh.id })
    expect(after.end_reference).not.toBe(before.end_reference)
    expect(segments(fresh)).toEqual(expect.arrayContaining(['DTM+164:202705210000:203', `RFF+LI:${after.end_reference}`]))
    expect(await leaves(fresh)).toBeNull()
    expect(await leaves(old)).toBe('ediel_smode_message_replaced')
    expect(await tasks(m)).toEqual([{ company_id: A.company, task_type: 'energy_sharing_end_not_sent', status: 'done' }])
    expect(await query('select company_id,event_type,created_by from ediel_message_events where ediel_message_id=$1', [old.id])).toEqual([{ company_id: A.company, event_type: 'cancelled', created_by: A.actor }])
    expect(await end(id, null)).toMatchObject({ result: 'existing' })
    // Bolag B:s avslut är orört.
    expect(await stored(other.message.id)).toMatchObject({ status: 'queued' })
    expect(await relation('NATT-2')).toMatchObject({ end_time: '202705200000', end_outbox_message_id: other.message.id })
  })

  it('utan att kön har hunnit misslyckas ger ett nytt tryck nästa dag också ett nytt avslut, och det går att göra dag efter dag', async () => {
    const { m, id } = await queuedOverMidnight(A, 'NATT-3')
    for (const day of ['21', '22']) { at(`2027-05-${day}T08:00:00Z`); expect(await end(id, 'B80')).toMatchObject({ result: 'sent' }) }
    const own = await ends(m)
    expect(own.map(message => message.status)).toEqual(['cancelled', 'cancelled', 'queued'])
    expect(segments(own[2])).toContain('DTM+164:202705220000:203')
  })

  it.each([
    ['skickat', `update ediel_messages set message_sent_at=now(),status='sent' where id=$1`],
    ['osäkert', `update ediel_outbox set status='delivery_uncertain' where ediel_message_id=$1`],
  ])('ett avslut som är %s ersätts inte dagen efter', async (name, change) => {
    const { m, id, message } = await queuedOverMidnight(A, `KVAR-${name}`)
    await seed(change, [message.id])
    at('2027-05-21T08:00:00Z')
    expect(await end(id, null)).toMatchObject({ result: 'existing' })
    expect(await ends(m)).toHaveLength(1)
    expect(await relation(`KVAR-${name}`)).toMatchObject({ end_time: '202705200000', end_outbox_message_id: message.id })
    // Nu saknas svaret på riktigt.
    await watch()
    expect(await tasks(m)).toMatchObject([{ task_type: 'energy_sharing_end_unanswered' }])
  })

  it('ett avslut som har köats om prövas mot samma dag, och ersätts tillsammans med originalet', async () => {
    const { m, id, message } = await queuedOverMidnight(A, 'KOPIA')
    const copy = randomUUID()
    await seed(`insert into ediel_messages(id,company_id,environment,direction,message_family,message_code,raw_payload,status,customer_id,parsed_payload,requeue_of_message_id)
      select $2,company_id,environment,direction,message_family,message_code,raw_payload,'queued',customer_id,parsed_payload,id from ediel_messages where id=$1`, [message.id, copy])
    const requeued = { id: copy, company_id: A.company }
    expect(await leaves(requeued)).toBeNull()
    at('2027-05-21T08:00:00Z')
    expect(await leaves(requeued)).toBe('ediel_smode_end_date_not_today')
    await end(id, null)
    expect((await stored(copy)).status).toBe('cancelled')
    expect(await leaves(requeued)).toBe('ediel_smode_message_replaced')
    expect((await ends(m)).filter(own => own.status === 'queued')).toHaveLength(1)
  })

  it('ett avslut som nätägaren redan har bekräftat sänds inte och ger inget ärende', async () => {
    const { m, id, message } = await queuedOverMidnight(A, 'KLAR')
    const [request] = await requests(m), fields = { 207: DSO_EDIEL, 208: A.ediel, 209: m.point, 223: 'S19', 226: 'NAT-1', 260: 'TES', 322: 'A75', 324: 'B80', 325: 'KLAR', 327: '202705210000' }
    expect(await rpc('gridex_ediel_smode_record_response_v1', { p_company_id: A.company, p_actor_user_id: A.actor, p_environment: 'test', p_profile: 'Z15S', p_source_reference: 'slut-klar', p_fields: fields })).toMatchObject({ data: { result: 'ended' }, error: null })
    expect(request.status).toBe('approved')
    expect(await relation('KLAR')).toMatchObject({ end_source: 'Z15S', end_outbox_message_id: message.id })
    expect(await leaves(message)).toBe('ediel_smode_end_not_pending')
    await fail(message.id, 'ediel_smode_end_not_pending')
    expect(await tasks(m)).toEqual([])
    await expect(end(id, null)).rejects.toThrow('ediel_smode_relation_already_ending')
  })

  it('två samtidiga tryck: ett meddelande sänds, det överblivna annulleras och svaret är att den redan är lämnad', async () => {
    const racing = () => {
      let waiting = 0, open!: () => void
      const both = new Promise<void>(done => { open = done })
      return { ...deps, findMessage: async (...a: Parameters<SModeRequestDeps['findMessage']>) => { const found = await deps.findMessage(...a); if (++waiting === 2) open(); await both; return found } }
    }
    const m = await sharing(), { request } = await create(m)
    let twice = racing()
    expect((await Promise.all([1, 2].map(() => sendSModeRequest(twice, { ...actor(A), requestId: request.id })))).map(own => own.result).sort()).toEqual(['existing', 'sent'])
    expect((await messages(m)).map(message => message.status).sort()).toEqual(['cancelled', 'queued'])
    expect(await queue(m)).toHaveLength(1)
    const { m: ending, id } = await approvedBy(A, 'DUBBEL')
    at('2027-05-20T10:00:00Z')
    await rpc('gridex_energy_sharing_z18s_draft_v1', { p_company_id: A.company, p_actor_user_id: A.actor, p_environment: 'test', p_relation_id: id, p_reason: 'B79' })
    twice = racing()
    const results = await Promise.all([1, 2].map(() => sendSModeEnd(twice, { ...actor(A), relationId: id, reason: 'B79' })))
    expect(results.map(own => own.result).sort()).toEqual(['existing', 'sent'])
    const own = await ends(ending)
    expect(own.map(message => message.status).sort()).toEqual(['cancelled', 'queued'])
    expect((await relation('DUBBEL')).end_outbox_message_id).toBe(own.find(message => message.status === 'queued')!.id)
  })

  it('ett meddelande som inte hör till samma begäran annulleras aldrig', async () => {
    const m = await sharing(), n = await sharing(), b = await sharing({ tenant: B })
    const first = await create(m), second = await create(n), foreign = await create(b)
    await handOff(m, first.request.id)
    const stop = async () => { throw new Error('avbrott') }
    for (const [own, request, t] of [[n, second, A], [b, foreign, B]] as const) {
      await expect(sendSModeRequest({ ...deps, outbox: { ...outbox, loadMessage: stop } }, { ...actor(t), requestId: request.request.id })).rejects.toThrow('avbrott')
      const [left] = await messages(own)
      expect((await rpc('gridex_ediel_smode_outbox_claim_v1', { p_company_id: A.company, p_actor_user_id: A.actor, p_environment: 'test', p_request_id: first.request.id, p_message_id: left.id })).error?.message).toBe('ediel_smode_outbox_message_conflict')
      expect((await stored(left.id)).status).toBe('prepared')
    }
  })
})

it('utkorgen förklarar felet och erbjuder inte att samma avslut skickas igen', () => {
  for (const [code, text] of [['ediel_smode_end_date_not_today', 'Lämna avslutet på nytt'], ['ediel_smode_end_not_pending', 'redan avslutad'], ['ediel_smode_message_replaced', 'ersatt av ett nyare'], ['ediel_smode_end_replaced', 'ersatt av ett nyare']]) {
    expect(outboxErrorText(`P0001: ${code}`)).toContain(text)
  }
  for (const code of ['ediel_smode_end_date_not_today', 'ediel_smode_end_not_pending', 'ediel_smode_message_replaced']) expect(canRequeueFailedRow({ id: 'a', status: 'failed', last_error: code }, new Set())).toBe(false)
  expect(canRequeueFailedRow({ id: 'a', status: 'failed', last_error: 'smtp' }, new Set())).toBe(true)
  expect(operationTaskLabel('energy_sharing_end_not_sent')).toBe('Avslut av energidelning skickades inte')
})

it('bara tjänsterollen når de nya funktionerna, och de inre når ingen utifrån', async () => {
  const rows = await query<{ name: string, service: boolean, user: boolean, anon: boolean }>(`select p.proname name, has_function_privilege('service_role',p.oid,'execute') service, has_function_privilege('authenticated',p.oid,'execute') "user", has_function_privilege('anon',p.oid,'execute') anon
    from pg_proc p where p.proname like 'gridex_energy_sharing_z1%' or p.proname in ('sharing_request_source_v1','sharing_request_current_v1') order by 1`)
  expect(rows.map(row => [row.name, row.service, row.user, row.anon])).toEqual([
    ['gridex_energy_sharing_z13s_draft_v1', true, false, false], ['gridex_energy_sharing_z13s_handoff_v1', true, false, false], ['gridex_energy_sharing_z13s_message_source_v1', true, false, false],
    ['gridex_energy_sharing_z13s_withdraw_v1', true, false, false], ['gridex_energy_sharing_z18s_draft_v1', true, false, false],
    ['sharing_request_current_v1', false, false, false], ['sharing_request_source_v1', false, false, false],
  ])
})
