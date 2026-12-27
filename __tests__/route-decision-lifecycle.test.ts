import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { readMigration, tableDdl } from './helpers/canonicalPgliteSchema'

const db = new PGlite()
const id = (n: number) => '87000000-0000-4000-8000-' + String(n).padStart(12, '0')
const [company, customer, meter, site, owner, route, profile, other] = [1,2,3,4,5,6,7,8].map(id)
const errors = [
  { code: 'missing_route', severity: 'blocking', message: 'Ingen aktiv väg' },
  { code: 'route_profile_missing', severity: 'blocking', message: 'Profil saknas' },
]

beforeAll(async () => {
  await db.exec([
    'create role service_role bypassrls; create role anon; create role authenticated;',
    ...['public.route_decision_logs','public.ediel_routing_decisions','public.customer_operation_tasks'].map(tableDdl),
    'grant select,insert,update on all tables in schema public to service_role;',
    readMigration('20270120679138_route_decision_tasks.sql'),
  ].join('\n'))
}, 30_000)
beforeEach(async () => {
  await db.exec('reset role; truncate gridex_route_cases.last_decision,route_decision_logs,ediel_routing_decisions,customer_operation_tasks; set role service_role')
})
afterAll(() => db.close())

type Scope = { minute?: number; companyId?: string; customerId?: string | null; ownerId?: string; meterId?: string;
  siteId?: string; environment?: string; implicit?: boolean; code?: string; action?: string; dry?: boolean; unlinked?: boolean;
  status?: string; noProfile?: boolean; warnings?: string[]; checkCompany?: string; noReceiver?: boolean }

async function decide(n: number, blocked: boolean, input: Scope = {}) {
  const tenant = input.companyId ?? company
  const party = input.customerId === undefined ? customer : input.customerId
  const network = input.ownerId ?? owner
  const point = input.meterId ?? meter
  const place = input.siteId ?? site
  const env = input.environment ?? 'test'
  const code = input.code ?? 'Z03'
  const reasons = blocked ? (input.implicit ? [{ ...errors[0], code:'environment_missing' }] : errors) : []
  const trace = [{ step: 'classify_process', metadata: { environment: env, environmentExplicit: !input.implicit } }]
  const when = new Date(Date.UTC(2026, 8, 1, 0, input.minute ?? n)).toISOString()
  const common = { company_id: tenant, grid_owner_id: network, metering_point_id: point, environment: env,
    message_family: 'PRODAT', message_code: code, decision_trace: trace, created_at: when,
    sender_ediel_id: '10001', receiver_ediel_id: input.noReceiver ? null : '10002' }
  const main = { ...common, id: id(n), customer_id: party, site_id: place, business_process: 'supplier_switch',
    route_scope: 'supplier_switch', requested_action: input.action ?? null, decision_status: blocked ? 'blocked' : 'send',
    communication_route_id: blocked ? null : route, ediel_route_profile_id: blocked || input.noProfile ? null : profile,
    blocking_reasons: reasons, warnings: input.warnings ?? [], required_admin_actions: [], ack_policy: {}, source_payload: { dryRun: input.dry ?? false } }
  await db.query('insert into route_decision_logs select (jsonb_populate_record(null::route_decision_logs,$1)).*', [main])
  if (!input.unlinked) {
    await db.query('insert into ediel_routing_decisions select (jsonb_populate_record(null::ediel_routing_decisions,$1)).*',
      [{ ...common, company_id: input.checkCompany ?? tenant, id: id(n+500), route_decision_log_id: main.id,
        direction: 'outbound', is_dry_run: input.dry ?? false, validation_status: input.status ?? (blocked ? 'blocked' : 'passed'),
        validation_errors: reasons, validation_warnings: input.warnings ?? [], route_profile_id: main.ediel_route_profile_id,
        resolved_from: {} }])
  }
  if (!blocked) return
  for (const reason of reasons) {
    const metadata = { source: 'routeDecisionEngine', routeDecisionLogId: main.id, businessProcess: main.business_process,
      routeScope: main.route_scope, messageFamily: main.message_family, messageCode: code, reason,
      decision: { blocking_reasons: reasons, decision_trace: trace } }
    await db.query(`insert into customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,task_type,title,metadata)
      values ($1,$2,$3,$4,$5,$6,$7)`, [tenant,party,place,point,'route_'+reason.code,reason.message,metadata])
  }
}

const cases = async () => (await db.query<{ id: string; status: string; metadata: Record<string, unknown> }>(
  'select id,status,metadata from customer_operation_tasks order by created_at,id')).rows

it('groups all reasons, preserves in-progress work, closes on proof and reopens the same case', async () => {
  await decide(30, true)
  const [first] = await cases()
  await db.exec("update customer_operation_tasks set status='in_progress'")
  await decide(31, true)
  expect(await cases()).toMatchObject([{ id: first.id, status: 'in_progress',
    metadata: { routeDecisionLogId: id(31), decision: { blocking_reasons: errors } } }])
  await decide(32, false)
  expect(await cases()).toMatchObject([{ id: first.id, status: 'done',
    metadata: { routeResolution: { logId: id(32), validationId: id(532), routeId: route, profileId: profile } } }])
  await decide(33, true)
  expect(await cases()).toMatchObject([{ id: first.id, status: 'open',
    metadata: { routeDecisionLogId: id(33), previousRouteResolution: { logId: id(32) } } }])
})

it.each<Scope>([
  { companyId: other }, { customerId: other }, { customerId: null }, { ownerId: other }, { meterId: other },
  { siteId: other }, { code: 'Z04' }, { environment: 'production' }, { action: 'withdraw' }, { dry: true },
  { unlinked: true }, { status: 'warning' }, { noProfile: true }, { warnings: ['verify'] }, { checkCompany: other },
  { noReceiver: true },
])('leaves the case open when the evidence is not an exact match %j', async scope => {
  await decide(30, true)
  await decide(32, false, scope)
  expect((await cases()).map(row => row.status)).toEqual(['open'])
})

it('isolates customerless work, test and production, and ignores stale decisions', async () => {
  await decide(30, true, { customerId: null })
  await decide(31, true, { environment: 'production' })
  await decide(32, true)
  await decide(29, false)
  expect((await cases()).map(row => row.status)).toEqual(['open','open','open'])
  await decide(33, false, { customerId: null })
  expect((await cases()).map(row => row.status)).toEqual(['done','open','open'])
  await decide(28, true, { customerId: null })
  expect((await cases()).map(row => row.status)).toEqual(['done','open','open'])
})

it('retains the newest successful decision even without an open task', async () => {
  await decide(30, true)
  await decide(31, false)
  await decide(34, false)
  await decide(32, true)
  expect(await cases()).toMatchObject([{ status: 'done' }])
  await decide(35, true)
  expect(await cases()).toMatchObject([{ status: 'open' }])
})

it('does not open a delayed first task after a newer success on the same route', async () => {
  await decide(40, false)
  await decide(39, true)
  expect(await cases()).toHaveLength(0)
  await decide(38, true, { ownerId: other })
  expect(await cases()).toMatchObject([{ status: 'open' }])
})

it('does not close when the decision log cannot order a block and a pass', async () => {
  await decide(30, true)
  await decide(31, false, { minute: 30 })
  expect(await cases()).toMatchObject([{ status: 'open' }])
  await decide(32, false)
  await decide(33, true, { minute: 32 })
  expect(await cases()).toMatchObject([{ status: 'open' }])
})

it('stänger inte okänd miljö med lyckat test eller tvärtom', async () => {
  await decide(30, true, { implicit: true })
  await decide(31, false)
  expect(await cases()).toMatchObject([{ status: 'open' }])
  await decide(32, true)
  await decide(33, false, { implicit: true })
  expect((await cases()).map(row=>row.status)).toEqual(['open','open'])
  await decide(34, false)
  expect((await cases()).map(row=>row.status).sort()).toEqual(['done','open'])
  expect((await cases()).find(row=>row.status==='open')?.metadata.routeDecisionLogId).toBe(id(30))
})
