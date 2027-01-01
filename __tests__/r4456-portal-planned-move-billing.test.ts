// r4456: 20.7, 21.4, PM.10, NY.63
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals } from './helpers/agentSupplyChain'
import { applyForwardMigration } from './helpers/forwardMigration'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const stack = createNativeRestStack()
const chain = agentChain(stack, { start: '2026-06-29', end: '2026-07-01' })
const companies = principals.slice(0, 3)
const rows = async <T>(sql: string, args: unknown[]) => (await stack.db().query<T>(sql, args)).rows
type Month = { month_key: string; total_kwh: number; value_count: number; is_complete: boolean }
type Page = { months: Month[]; site_months: (Month & { site_id: string })[]; values: { period_start: string }[] }

beforeAll(async () => {
  for (const [k,v] of Object.entries(smtpEnvironment)) vi.stubEnv(k,v)
  const now = new Date('2026-11-02T12:00:00Z')
  let installed = now.getTime() - 7 * 86400_000
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++installed)
  try {
    await chain.start()
    await applyForwardMigration(stack.db(), '20270120596000_planned_move_out_history_need')
    await applyForwardMigration(stack.db(), '20270120627000_portal_planned_move_out')
    await applyForwardMigration(stack.db(), '20270120627100_portal_billing_month')
  } finally { clock.mockRestore() }
  vi.setSystemTime(now)
  await stack.db().exec("insert into permissions(key,name,is_active) values ('billing_underlay.export','billing_underlay.export',true) on conflict do nothing")
  for (const c of companies) {
    await stack.db().query(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select $1,$2,id,key,'allow','active',true from permissions where key='billing_underlay.export'`, [c.actor,c.id])
  }
}, 240_000)
afterAll(async () => {
  vi.useRealTimers()
  await stack.stop()
  vi.unstubAllEnvs()
  expect(stack.unsupported).toEqual([])
  expect(delivery).not.toHaveBeenCalled()
})

it.each(companies)('$key, timmen som börjar 22 UTC den 30 juni hör till juni i både portal och fakturaunderlag', async c => {
  const planned = await chain.switchIn(c)
  const ordinary = await chain.switchIn(c, 'unplanned')
  for (const account of [planned, ordinary]) {
    const period = await chain.activate(account)
    for (const date of ['2026-06-29','2026-06-30','2026-07-01']) await chain.readings(account, date)
    if (account === planned) {
      await chain.planMove(planned, '2026-06-30')
      await chain.moveOut(planned, period)
    }
  }
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const result = await generateBillingUnderlaysForMonth({
    companyId: c.id, billingMonth: '2026-06', createdBy: c.actor, intentKey: 'portal-juni-' + c.n,
  })
  expect(result.readyForPricing, JSON.stringify(result)).toBe(2)
  const bill = async (customer: string) => rows<{ kwh: number; count: number }>(
    `select total_kwh::float8 kwh,source_meter_value_count count from billing_underlays where
       company_id=$1 and customer_id=$2 and underlay_year=2026 and underlay_month=6 and status='validated'`, [c.id,customer])
  const page = async (...customers: string[]) => {
    await stack.db().exec('set role service_role')
    try {
      return (await rows<{ page: Page }>("select gridex_portal_consumption_page_v1($1,$2::uuid[],'2026-06-01','2026-07-01') page",
        [c.id,customers]))[0].page
    } finally { await stack.db().exec('reset role') }
  }
  const regular = await bill(ordinary.customer)
  expect(regular).toEqual([{ kwh: 48*c.n, count: 48 }])
  const baseline = await page(ordinary.customer)
  expect(baseline.months.find(m => m.month_key === '2026-06')).toMatchObject({ total_kwh: regular[0].kwh, value_count: 48, is_complete: true })
  // E66 för 1 juli slutar kl. 22 UTC. En timme hör till juni, 23 till juli.
  expect(baseline.values).toHaveLength(71)
  expect(baseline.months.find(m => m.month_key === '2026-07')).toMatchObject({ total_kwh: 23*c.n, value_count: 23 })
  const bills = await bill(planned.customer)
  expect(bills).toEqual([{ kwh: 48*c.n, count: 48 }])
  const data = await page(planned.customer)
  const june = { month_key: '2026-06', total_kwh: bills[0].kwh, value_count: bills[0].count, is_complete: true }
  expect(data.months).toMatchObject([june])
  expect(data.site_months).toMatchObject([{ ...june, site_id: planned.site }])
  const mixed = await page(ordinary.customer, planned.customer)
  expect(mixed.months.find(m => m.month_key === '2026-06')).toMatchObject({ total_kwh: 96*c.n, value_count: 96 })
  expect(mixed.months.find(m => m.month_key === '2026-07')).toMatchObject({ total_kwh: 23*c.n, value_count: 23 })
  expect(mixed.site_months.find(m => m.site_id === planned.site)).toMatchObject(june)
  expect(mixed.site_months.filter(m => m.site_id === planned.site)).toHaveLength(1)
  expect(mixed.site_months.find(m => m.site_id === ordinary.site && m.month_key === '2026-06')).toMatchObject({ total_kwh: 48*c.n })
  expect(data.values).toHaveLength(48)
  expect(Date.parse(data.values[0].period_start)).toBe(Date.parse('2026-06-30T22:00:00Z'))
  const { calculatePricingPreviewForBillingMonth } = await import('@/lib/pricing/engine')
  const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
  const input = { companyId: c.id, billingMonth: '2026-06' }
  expect(await calculatePricingPreviewForBillingMonth({ ...input, persist: true })).toMatchObject({ priced: 2, errors: [] })
  expect(await prepareInvoiceDraftsForReview({ ...input, environment: 'test', provider: 'file_export', actorUserId: c.actor }))
    .toMatchObject({ created: 2, errors: [] })
  for (const customer of [ordinary.customer, planned.customer]) {
    expect(await rows(`select i.total_kwh::float8 kwh, p.total_kwh::float8 invoice, p.status,
      i.sent_at is null and i.attempt_count=0 and i.environment='test' as unsent from invoice_export_items i
      join customer_invoices p on p.company_id=i.company_id and p.invoice_export_item_id=i.id and p.customer_id=i.customer_id
      join billing_underlays u on u.company_id=i.company_id and u.id=i.billing_underlay_id and u.customer_id=i.customer_id
      where i.company_id=$1 and i.customer_id=$2 and u.underlay_year=2026 and u.underlay_month=6`, [c.id,customer]))
      .toEqual([{ kwh: june.total_kwh, invoice: june.total_kwh, status: 'draft', unsent: true }])
  }
}, 180_000)
