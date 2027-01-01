// r4456: 13.8, 13.7c, NY.25, NY.54, NY.63, PM.10, NY.12
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals } from './helpers/agentSupplyChain'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
// Only the live deployment's capability attestation is absent in this in-memory schema.
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

describe.each([
  { day: '2026-11-29', until: '2026-11-30', hours: 24, instant: '2026-11-29T23:00:00Z' },
  { day: '2026-10-25', until: '2026-10-26', hours: 25, instant: '2026-10-25T23:00:00Z' },
  { day: '2027-03-28', until: '2027-03-29', hours: 23, instant: '2027-03-28T22:00:00Z' },
  { day: '2027-03-31', until: '2027-04-02', hours: 24, instant: '2027-03-31T21:59:59.999Z' },
])('lokal midnatt efter $day', scenario => {
  const stack = createNativeRestStack()
  const chain = agentChain(stack, { start: scenario.day, end: scenario.until })
  beforeAll(async () => {
    for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
    // Keep installation times strictly ordered. PGlite obtains clock_timestamp() from Date.now().
    let installed = Date.parse(scenario.instant) - 7 * 86400_000
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++installed)
    try { await chain.start() } finally { clock.mockRestore() }
    vi.setSystemTime(new Date(scenario.instant))
    expect((await stack.db().query('select clock_timestamp() as at')).rows).toEqual([{ at: new Date(scenario.instant) }])
  }, 300000)
  afterAll(async () => {
    vi.useRealTimers()
    await stack.stop()
    vi.unstubAllEnvs()
    expect(delivery).not.toHaveBeenCalled()
    expect(stack.unsupported).toEqual([])
  })
  it.each(principals)('byte in, leverans och utflytt för $key', async company => {
    vi.setSystemTime(new Date(scenario.instant))
    const a = await chain.switchIn(company)
    const period = await chain.activate(a)
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    const quarter = company.n > 2
    const scale = quarter ? 4 : 1
    const readDay = (day: string, hours = 24) => chain.readings(a, day, hours * scale, { quarter })
    if (scenario.day === '2027-03-31') {
      vi.setSystemTime(new Date('2027-03-31T22:00:00Z'))
      await readDay(scenario.day)
      const interim = await generateBillingUnderlaysForMonth({ companyId: company.id, billingMonth: '2027-03', createdBy: company.actor })
      expect(interim).toMatchObject({ sourceRows: 23 * scale, readyForPricing: 0, needsReview: 1, results: [{ warnings: expect.arrayContaining([expect.stringContaining('2027-03-31T23:00:00')]) }] })
      vi.setSystemTime(new Date('2027-04-01T22:00:00Z'))
      await readDay('2027-04-01')
      await chain.invoice(a, '2027-03', period, 24)
      await chain.planMove(a, '2027-04-01')
      const april = await generateBillingUnderlaysForMonth({ companyId: company.id, billingMonth: '2027-04', createdBy: company.actor })
      expect(april, JSON.stringify(april)).toMatchObject({ readyForPricing: 0, needsReview: 1 })
    } else {
      await chain.planMove(a, scenario.day)
      await readDay(scenario.day, scenario.hours)
      if (scenario.hours === 23) {
        const early = await generateBillingUnderlaysForMonth({ companyId: company.id, billingMonth: '2027-03', createdBy: company.actor })
        expect(early).toMatchObject({ sourceRows: 23 * scale, readyForPricing: 0, needsReview: 1 })
      } else {
        await chain.moveOut(a, period)
        await chain.invoice(a, scenario.day.slice(0,7), period, 24)
      }
    }
    const measured = await stack.db().query(`
      select count(*)::int hours, count(distinct period_start)::int starts, sum(quantity_kwh)::int kwh,
        min(period_start) first, max(period_end) last
      from normalized_metering_values where company_id=$1 and customer_id=$2 and metering_point_id=$3`, [company.id, a.customer, a.pointId])
    const hours = scenario.day === '2027-03-31' ? 48 : scenario.hours
    const first = new Date(scenario.day + 'T00:00:00' + (scenario.hours === 23 || scenario.day === '2026-11-29' ? '+01:00' : '+02:00'))
    expect(measured.rows).toEqual([{ hours: hours * scale, starts: hours * scale, kwh: hours * company.n, first, last: new Date(first.getTime() + hours * 3600_000) }])
    const invoiced = await stack.db().query(`
      select count(*)::int hours, count(distinct item.source_normalized_metering_value_id)::int sources,
        min(item.period_start) first,max(item.period_end) last
      from invoice_export_items i join billing_underlay_items item on item.company_id=i.company_id and item.billing_underlay_id=i.billing_underlay_id
      where i.company_id=$1 and i.customer_id=$2 and i.customer_contract_id=$3`, [company.id, a.customer, a.contract])
    const billed = scenario.hours === 23 ? 0 : 24
    expect(invoiced.rows).toEqual([{ hours: billed * scale, sources: billed * scale, first: billed ? new Date(scenario.day + 'T00:00:00+01:00') : null, last: billed ? new Date((scenario.day === '2027-03-31' ? '2027-04-01' : scenario.until) + 'T00:00:00+01:00') : null }])
    const marketEnd = new Date(scenario.until + 'T00:00:00+01:00')
    if (scenario.hours === 23 || scenario.day === '2027-03-31') {
      expect(Date.now() + 3600_000).toBe(marketEnd.getTime())
      vi.setSystemTime(marketEnd)
      const month = scenario.until.slice(0, 7)
      const incomplete = await generateBillingUnderlaysForMonth({ companyId: company.id, billingMonth: month, createdBy: company.actor })
      expect(incomplete.readyForPricing).toBe(0)
      vi.setSystemTime(new Date(marketEnd.getTime() + 86400_000))
      await readDay(scenario.until)
      await chain.moveOut(a, period)
      await chain.invoice(a, month, period, 24)
    }
    expect((await stack.db().query(`select count(distinct item.source_normalized_metering_value_id)::int as intervals,
        min(item.period_start) as first, max(item.period_end) as last
      from invoice_export_items i join billing_underlay_items item on item.company_id=i.company_id and item.billing_underlay_id=i.billing_underlay_id
      where i.company_id=$1 and i.customer_id=$2 and i.customer_contract_id=$3`, [company.id, a.customer, a.contract])).rows)
      .toEqual([{ intervals: (scenario.day === '2027-03-31' ? 48 : 24) * scale, first: new Date(scenario.day + 'T00:00:00+01:00'), last: marketEnd }])

    expect((await stack.db().query('select market_start_at,market_end_at from customer_supply_periods where id=$1 and company_id=$2', [period, company.id])).rows)
      .toEqual([{ market_start_at: new Date(scenario.day + 'T00:00:00+01:00'), market_end_at: marketEnd }])
  }, 180000)
  if (scenario.hours === 23 || scenario.day === '2027-03-31') {
    it('låter besked före marknadsmidnatt vänta på sista timmen', async () => {
      vi.setSystemTime(new Date(scenario.day === '2027-03-31' ? '2027-04-01T22:00:00Z' : scenario.instant))
      const a = await chain.switchIn(principals[0], 'unplanned')
      const period = await chain.activate(a)
      await chain.planMove(a, scenario.day === '2027-03-31' ? '2027-04-01' : scenario.day)
      await chain.moveOut(a, period, async () => {
        const marketEnd = new Date(scenario.until + 'T00:00:00+01:00')
        expect(Date.now() + 3600000).toBe(marketEnd.getTime())
        vi.setSystemTime(marketEnd)
      })
    }, 120000)
  }
  it.each(principals)('ångrat byte för $key', async c => { vi.setSystemTime(new Date(scenario.instant)); await chain.withdraw(c) }, 120000)
})
