// r4456: 22.6, NY.12, NY.54, NY.63, PM.10
import { installJourneyMigrations } from './helpers/collection13Journey'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { gridex, id, smtpEnvironment, noticeWire } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals, receive, seedAgentPrincipal } from './helpers/agentSupplyChain'

import { websiteDraftApplication } from './helpers/websiteDraftApplication'

import { qualifyNetwork, seedNetworkCompany } from './helpers/productionReceiptStack'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { advanceSupplyMarketDeadlines } from '@/lib/ediel/flows/supplyMarketTransition'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore, headers: async () => new Headers() }))
const sentAt = '2026-11-02T09:00:00Z'
const stack = createNativeRestStack()
const chain = agentChain(stack, { start: '2026-11-30', end: '2026-12-02' }, 'internal_drafts')
type Account = Awaited<ReturnType<typeof chain.switchIn>>

async function rows<T = Record<string, unknown>>(sql: string, values: unknown[] = []) {
  return (await stack.db().query<T>(sql, values)).rows
}

beforeAll(async () => {
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  let now = Date.parse('2026-11-20T08:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++now)
  try {
    await chain.start({ journey: true })
  } finally {
    clock.mockRestore()
  }
  await installJourneyMigrations(stack.db())
  // Match the native schema privileges and pricing helper used by newPrincipalPlatform.
  await stack.db().exec('grant usage on schema extensions to service_role')
  const migration = readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql', 'utf8')
  await stack.db().exec(migration.match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
}, 300_000)

afterAll(async () => {
  try {
    expect(await rows(`select id from ediel_outbox where sent_at is not null or attempts > 0 or send_attempt_count > 0`)).toEqual([])
    expect(await rows(`select id from ediel_messages where environment <> 'test' or (message_sent_at is not null and message_code <> 'Z03')`)).toEqual([])
    for (const table of ['customer_invoices', 'invoice_export_items', 'invoice_export_runs', 'partner_exports', 'webhook_deliveries',
      'tenant_email_outbox', 'manual_email_outbox']) expect(await rows('select 1 from ' + table), table).toEqual([])
  } finally { await stack.stop() }
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})
async function solar(a: Account) {
  const c = a.c
  await stack.db().exec(`insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
      select rule_pack_id,'Z04','D','inbound','mandatory_purchase','PRODAT:Z04:D:26.A:r3',profile||'{"businessEvent":"mandatory_purchase_notified","businessProcess":"mandatory_purchase","transactionSubtype":"D","reasonForTransaction":"Z70"}'::jsonb,true
      from ediel_message_profiles where profile_key='PRODAT:Z04:A:26.A:r3';
    insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select rule_pack_id,'Z04','D','inbound',true,true,true,true from ediel_message_profiles where profile_key='PRODAT:Z04:D:26.A:r3'`)
  await seedNetworkCompany(stack.db())
  const point = '735999888000000130'
  let source: string
  try {
    await qualifyNetwork(stack.db(), c, c.n)
    const wire = noticeWire(c, { subtype: 'D', document: '202611210900', start: '202611300000', point, consumptionPoint: a.point })
      .replaceAll('199001011234', a.identity).replaceAll('L641Q', 'L635Q').replace('+' + c.ediel + ':14+', '+' + gridex.ediel + ':14+')
    source = await receive(stack.db(), c, wire, 'Z04', '2026-11-21T09:00:00Z')
    await processInboundEdielMessage({ actorUserId: c.actor, edielMessageId: source })
    await advanceSupplyMarketDeadlines({ actorUserId: c.actor, companyId: c.id, limit: 10 })
  } finally { await stack.db().exec('alter table customer_sites enable trigger trg_customer_sites_refresh_process_summary') }
  const [prod] = await rows<{ pointId: string; site: string }>(`select m.id as "pointId",m.site_id as site from metering_points m join customer_supply_periods p
    on p.company_id=m.company_id and p.metering_point_id=m.id
    where p.company_id=$1 and p.customer_id=$2 and p.source_message_id=$3 and p.status='active'
      and p.source_process='production_receipt_obligation' and m.consumption_metering_point_id=$4`, [c.id, a.customer, source, a.pointId])
  expect(prod, JSON.stringify(await rows('select message,payload from ediel_message_events where ediel_message_id=$1 order by created_at desc limit 2', [source]))).toBeDefined()
  await chain.readings({ ...a, ...prod, point }, '2026-11-30', 96, { quarter: true, production: true })
  expect(await rows(`select direction,count(*)::int as n,sum(quantity_kwh)::float as kwh from normalized_metering_values
    where company_id=$1 and customer_id=$2 and billing_status='billable' and billing_gate_status='eligible' group by 1 order by 1`,
    [c.id, a.customer])).toEqual([{ direction: 'consumption', n: 24, kwh: 24 }, { direction: 'production', n: 96, kwh: 24 }])
}
async function drafts(a: Account, month: string, ready: boolean, blocked?: number) {
  const { readMonthlyDraftSettings, saveMonthlyDraftSettings } = await import('@/lib/billing/monthlyDraftSettings')
  const { runMonthlyBillingAutomationForCompany } = await import('@/lib/billing/monthlyAutomation')
  const { readInternalMonthlyDrafts } = await import('@/lib/billing/internalMonthlyDrafts')
  const { id: companyId, actor: actorUserId } = a.c
  await rows(`insert into admin_users(user_id,role,is_active) values($1,'super_admin',true)
    on conflict(user_id) where user_id is not null do update set role=excluded.role,is_active=true`, [actorUserId])
  const settings = await readMonthlyDraftSettings(companyId, actorUserId)
  if (!settings?.enabled) expect(await saveMonthlyDraftSettings(companyId, actorUserId, settings!.version, true)).toBe(true)
  const run = () => runMonthlyBillingAutomationForCompany({ companyId, actorUserId, billingMonth: month })
  const result = await run()
  const draft = result.internalDrafts?.[0]
  if (!ready) {
    expect(result).toMatchObject({ prepared: 0, failed: 0, internalDrafts: [], ...(blocked === undefined ? {} : { blocked }) })
    return
  }
  expect(result, JSON.stringify(result)).toMatchObject({ status: 'completed', prepared: 1, failed: 0, blocked: 0 })
  const kwh = 24 * a.c.n
  const price = (100 + a.c.n * 20) / 100
  expect(draft).toMatchObject({
    snapshotId: a.price, companyId, billingMonth: month, status: 'draft', provider: null, sentAt: null, totalKwh: kwh, amountIncVat: kwh * (100 + a.c.n * 20) / 80,
    lines: [{ unit: 'kWh', quantity: kwh, unitPriceExVat: price }]
  })
  expect(await readInternalMonthlyDrafts(companyId, month, [draft!.billingUnderlayId])).toEqual([draft])
  return draft!
}

const cases = ['sol', 'företag', 'privat', 'saknade mätvärden', 'flytt', 'ånger', 'nekat byte'] as const
const extra = [5, 6, 7].map(n => ({
  n, id: id(n * 100), actor: id(n * 100 + 1), route: id(n * 100 + 2), profile: id(n * 100 + 3),
  grid: id(n * 100 + 4), ediel: String(41000 + n), brp: String(51000 + n), key: 'Provbolag ' + n,
}))

it.each(cases)('Webbansökan till internt utkast, %s', async (scenario) => {
  const company = [...principals, ...extra][cases.indexOf(scenario)]
  if (company.n > 4) await seedAgentPrincipal(stack.db(), company, 'internal_drafts')
  stack.signIn(company.actor, company.id)
  vi.setSystemTime(new Date('2026-11-01T10:00:00Z'))
  try {
    const business = scenario === 'företag'
    const customer = await websiteDraftApplication(stack.db(), company, business)
    vi.setSystemTime(new Date(sentAt))
    const a = await chain.switchIn(company, 'regular', { ...customer, website: { version: customer.version, business } })
    await rows(`update outbound_requests set message_code='Z03', message_family='PRODAT', sent_at=$3
      where company_id=$1 and id=$2`, [company.id, a.request, sentAt])
    if (scenario === 'ånger') await chain.withdraw(company, a)
    if (scenario === 'nekat byte') await chain.gridRefusal(a)
    vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
    if (scenario === 'ånger' || scenario === 'nekat byte') {
      expect(await rows('select id from customer_supply_periods where company_id=$1 and customer_id=$2', [company.id, a.customer])).toEqual([])
      await drafts(a, '2026-11', false)
      return
    }
    const period = await chain.activate(a)
    if (scenario !== 'saknade mätvärden') await chain.readings(a, '2026-11-30')
    const first = await drafts(a, '2026-11', scenario !== 'saknade mätvärden', 1)
    if (scenario === 'sol') {
      // Z04D och inmatningen kom efter första körningen. Kundens gamla utkast måste då döljas.
      vi.setSystemTime(new Date('2026-12-11T10:00:00+01:00'))
      await solar(a)
      await drafts(a, '2026-11', false, 1)
      const { readInternalMonthlyDrafts } = await import('@/lib/billing/internalMonthlyDrafts')
      expect(await readInternalMonthlyDrafts(company.id, '2026-11', [first!.billingUnderlayId])).toEqual([])
    }
    if (scenario === 'flytt') {
      await chain.planMove(a, '2026-12-01')
      await chain.readings(a, '2026-12-01')
      vi.setSystemTime(new Date('2027-01-03T10:00:00+01:00'))
      await chain.moveOut(a, period)
      await drafts(a, '2026-12', true)
      vi.setSystemTime(new Date('2027-02-02T10:00:00+01:00'))
      await drafts(a, '2027-01', false)
    }
  } finally { vi.useRealTimers() }
}, 180_000)
