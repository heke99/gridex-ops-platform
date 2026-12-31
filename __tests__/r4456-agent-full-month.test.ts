// r4456: 17.6, 22.6, NY.54, NY.63, PM.10, NY.12
import { installJourneyMigrations } from './helpers/collection13Journey'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals } from './helpers/agentSupplyChain'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
// Only the live deployment's capability attestation is absent in this in-memory schema.
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const stack = createNativeRestStack()
const companies = principals.slice(0, 3)
const month = '2026-11'
const day = (n: number) => month + '-' + String(n).padStart(2, '0')
const full = agentChain(stack, { start: day(1), end: '2026-12-01' })
beforeAll(async () => {
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  let installed = Date.parse('2026-11-20T08:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++installed)
  try {
    await full.start({ journey: true })
    await installJourneyMigrations(stack.db())
  } finally { clock.mockRestore() }
  vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
}, 300000)
afterAll(async () => {
  vi.useRealTimers()
  await stack.stop()
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

type Account = Awaited<ReturnType<typeof full.switchIn>>
type Supply = { account: Account; period: string; first: number; last: number; sources: string[] }

// Hour-by-hour oracle, independent of the application's grouping and price calculator.
// Every timestamp has exactly one source row, exactly one underlay item and its E66.
async function reconcile(supply: Supply) {
  const { account: a, period, first, last, sources } = supply
  const { c } = a
  const hours = (last - first + 1) * 24
  expect(new Set(sources).size).toBe(hours / 24)
  const db = stack.db()
  const measured = await db.query(`
    with expected as (
      select $1::timestamptz + n * interval '1 hour' as instant, ($2::uuid[])[1+n/24] as source
        from generate_series(0,$3::integer-1) n
    )
    select count(*)::int as matches, count(distinct m.period_start)::int as hours,
      count(distinct b.id)::int as items, count(distinct b.billing_underlay_id)::int as bills,
      sum(m.quantity_kwh)::int as kwh
    from expected e
    join normalized_metering_values m on m.period_start=e.instant and m.period_end=e.instant+interval '1 hour'
      and m.source_message_id=e.source and m.revision_status='current' and m.quantity_kwh=$4
    join ediel_messages f on (f.company_id,f.id,f.customer_id,f.metering_point_id)=(m.company_id,e.source,m.customer_id,m.metering_point_id)
      and f.message_code='E66' and f.direction='inbound' and f.environment='test'
    join billing_underlay_items b on (b.company_id,b.source_normalized_metering_value_id)=(m.company_id,m.id)
      and b.customer_id=m.customer_id and b.metering_point_id=m.metering_point_id
      and b.period_start=m.period_start and b.period_end=m.period_end and b.quantity_kwh=m.quantity_kwh
    join billing_underlays u on (u.company_id,u.id,u.customer_id,u.metering_point_id,u.supply_period_id)=
      (m.company_id,b.billing_underlay_id,m.customer_id,m.metering_point_id,m.supply_period_id)
    where m.company_id=$5 and m.customer_id=$6 and m.metering_point_id=$7 and m.supply_period_id=$8`,
    [day(first) + 'T00:00:00+01:00', sources, hours, c.n, c.id, a.customer, a.pointId, period])
  const kwh = c.n * hours
  expect(measured.rows).toEqual([{ matches: hours, hours, items: hours, bills: 1, kwh }])
  // Integer öre in the oracle. Compare exact SQL numerics before conversion.
  const net = kwh * [120, 140, 160][c.n - 1]
  const vat = net / 4
  const stop = last === 30 ? '2026-12-01' : day(last + 1)
  const invoices = await db.query(`
    select i.status, i.currency, (i.calculation_snapshot#>>'{payment_terms,due_days}')::int as terms,
           i.total_kwh = $5 and u.total_kwh = $5 and e.total_kwh = $5 as volume,
           i.amount_ex_vat * 100 = $6 and e.amount_ex_vat = i.amount_ex_vat and u.calculated_total_sek_ex_vat = i.amount_ex_vat as net,
           i.vat_amount * 100 = $7 and e.vat_amount = i.vat_amount and u.calculated_vat_sek = i.vat_amount as vat,
           i.amount_inc_vat * 100 = $8 and e.amount_inc_vat = i.amount_inc_vat and u.calculated_total_sek_inc_vat = i.amount_inc_vat as gross,
           i.period_start = $9 and i.period_end = $10 and e.period_start = $9 and e.period_end = $10
             and u.billing_period_start = $9 and u.billing_period_end = $10 as dates,
           e.sent_at is null and e.attempt_count=0 and e.environment='test' as unsent
    from customer_invoices i
    join invoice_export_items e on (e.company_id,e.customer_id,e.id,e.customer_contract_id,e.billing_underlay_id)=
      (i.company_id,i.customer_id,i.invoice_export_item_id,i.customer_contract_id,i.billing_underlay_id)
    join billing_underlays u on (u.company_id,u.customer_id,u.id,u.metering_point_id)=
      (e.company_id,e.customer_id,e.billing_underlay_id,e.metering_point_id)
    where i.company_id=$1 and i.customer_id=$2 and i.customer_contract_id=$3 and u.supply_period_id=$4
      and e.metering_point_id=$11`, [c.id, a.customer, a.contract, period, kwh, net, vat, net + vat, day(first), stop, a.pointId])
  expect(invoices.rows).toEqual([{ status: 'draft', currency: 'SEK', terms: 20 + c.n, volume: true, net: true, vat: true, gross: true, dates: true, unsent: true }])
}

async function closeMonth(c: typeof companies[number]) {
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const { calculatePricingPreviewForBillingMonth } = await import('@/lib/pricing/engine')
  const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
  const input = { companyId: c.id, billingMonth: month }
  const result = await generateBillingUnderlaysForMonth({ ...input, createdBy: c.actor })
  expect(result.readyForPricing, JSON.stringify(result)).toBe(2)
  const priced = await calculatePricingPreviewForBillingMonth({ ...input, persist: true })
  expect(priced, JSON.stringify(priced.errors)).toMatchObject({ priced: 2, errors: [] })
  const draft = () => prepareInvoiceDraftsForReview({
    ...input, environment: 'test', provider: 'file_export', actorUserId: c.actor,
  })
  expect(await draft()).toMatchObject({ created: 2, errors: [], failed: 0 })
  expect(await draft()).toMatchObject({ created: 0, errors: [], failed: 0 })
}

it('tre bolag, november med dagliga E66, byte, utflytt och ånger i samma databas', async () => {
  const supplies: Supply[] = []
  for (const c of companies) {
    await full.withdraw(c)
    const account = await full.switchIn(c)
    supplies.push({ account, period: await full.activate(account), first: 1, last: 30, sources: [] })
    // The short contracts reuse one external point in disjoint windows across the three companies.
    const first = c.n * 7
    const short = agentChain(stack, { start: day(first), end: day(first + 2) })
    const other = await short.switchIn(c, 'unplanned')
    const period = await short.activate(other)
    await short.moveOut(other, period)
    supplies.push({ account: other, period, first, last: first + 1, sources: [] })
  }
  for (let d = 1; d <= 30; d++) {
    for (const s of supplies) {
      if (d < s.first || d > s.last) continue
      let again!: () => Promise<number>
      s.sources.push(await full.readings(s.account, day(d), 24, { capture: replay => { again = replay } }))
      if (d === 15) expect(await again()).toBe(24)
    }
  }
  for (const c of companies) await closeMonth(c)
  for (const s of supplies) await reconcile(s)

  // The closing receipt must keep a full month on the original customer,
  // including when another company has a customer with the same identity.
  for (const s of supplies.filter(({ first }) => first === 1)) {
    const { c, customer, pointId } = s.account
    await full.moveOut(s.account, s.period)
    const result = await stack.db().query(`select p.status,p.market_end_at as stop,
      m.total_kwh::int as kwh, m.value_count::int as readings
      from customer_supply_periods p
      cross join lateral gridex_portal_monthly_consumption_v2(p.company_id,array[p.customer_id],$5,$5) m
      where (p.company_id,p.customer_id,p.metering_point_id,p.id)=($1,$2,$3,$4)`,
    [c.id, customer, pointId, s.period, day(1)])
    expect(result.rows).toEqual([{
      status: 'ended', stop: new Date('2026-11-30T23:00:00Z'), kwh: 720 * c.n, readings: 720,
    }])
    await reconcile(s)
  }

  // All rows, not just those joined to a known customer. A second draft, extra metering
  // row or a charge for the withdrawn third customer must fail independently of the totals.
  for (const c of companies) {
    const totals = await stack.db().query(`
      select (select count(*)::int from customers where company_id=$1) as customers,
             (select count(*)::int from customer_cases where company_id=$1 and billing_blocked) as blocked,
             (select count(*)::int from customer_supply_periods where company_id=$1) as periods,
             (select count(*)::int from normalized_metering_values where company_id=$1) as readings,
             (select count(*)::int from billing_underlay_items where company_id=$1) as items,
             (select count(*)::int from billing_underlays where company_id=$1) as underlays,
             (select count(*)::int from invoice_export_items where company_id=$1) as exports,
             count(*)::int as drafts, count(distinct customer_id)::int as billed,
             sum(total_kwh)::int as kwh, (sum(amount_inc_vat)*100)::int as gross
        from customer_invoices where company_id=$1`, [c.id])
    expect(totals.rows).toEqual([{
      customers: 3, blocked: 1, periods: 2, readings: 768, items: 768,
      underlays: 2, exports: 2, drafts: 2, billed: 2, kwh: 768 * c.n, gross: [115200, 268800, 460800][c.n - 1]
    }])
  }
}, 1200000)

it.each(companies)('tillhörande handläggare ser bara fakturor för $key', async company => {
  await stack.db().transaction(async tx => {
    await tx.query("select set_config('request.jwt.claims', $1,true),set_config('request.jwt.claim.sub',$2,true)",
      [JSON.stringify({ role: 'authenticated', sub: company.actor }), company.actor])
    await tx.exec('set local role authenticated; set local row_security=on')
    const visible = await tx.query('select company_id, count(*)::int as drafts from customer_invoices group by company_id')
    expect(visible.rows).toEqual([{ company_id: company.id, drafts: 2 }])
  })
})
