// r4456: 13.7d, PM.10, NY.54, NY.63
// Saknade mätvärden före en föranmäld utflytt får aldrig stoppa hela bolagets underlagskörning.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals } from './helpers/agentSupplyChain'
import { applyForwardMigration } from './helpers/forwardMigration'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
// Bara den driftsatta databasens intyg saknas i minnesdatabasen.
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const MIGRATION = '20270120596000_planned_move_out_history_need.sql'
const companies = principals.slice(0, 3)

describe.each([
  { season: 'vinter', month: '2026-11', first: '2026-11-28', last: '2026-11-29', from: '2026-11-27T23:00:00.000Z', to: '2026-11-29T23:00:00.000Z', civilTo: '2026-11-29T23:00:00.000Z', readings: ['2026-11-28', '2026-11-29'], after: 0 },
  { season: 'sommar', month: '2027-04', first: '2027-04-10', last: '2027-04-11', from: '2027-04-09T23:00:00.000Z', to: '2027-04-11T23:00:00.000Z', civilTo: '2027-04-11T22:00:00.000Z', readings: ['2027-04-10', '2027-04-11', '2027-04-12'], after: 23 },
])('saknade värden före föranmäld utflytt, $season', scenario => {
  const stack = createNativeRestStack()
  const next = new Date(Date.parse(scenario.last) + 86400_000).toISOString().slice(0, 10)
  const chain = agentChain(stack, { start: scenario.first, end: next })
  const now = new Date(Date.parse(scenario.to) + 86400_000)
  const accounts = new Map<string, { complete: string; missing: string; missingAccount: Awaited<ReturnType<typeof chain.switchIn>>; missingPeriod: string }>()
  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await stack.db().query<T>(sql, params)).rows
  const run = async (company: typeof companies[number], key: string) => {
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    return generateBillingUnderlaysForMonth({ companyId: company.id, billingMonth: scenario.month, createdBy: company.actor, intentKey: key })
  }
  // Vårens extra provdygn ger 23 timmar efter leveransens slut. De hör inte till något underlag.
  const expectOutcome = (result: Awaited<ReturnType<typeof run>>) => {
    const outside = scenario.after ? 1 : 0
    expect(result, JSON.stringify(result)).toMatchObject({ underlays: 2 + outside, readyForPricing: 1, needsReview: 1 + outside })
    expect(result.results.filter(row => row.warnings.some(text => text.includes('saknar en entydig leveransperiod'))).map(row => row.sourceRows)).toEqual(outside ? [scenario.after] : [])
  }
  const need = (company: typeof companies[number], change: Record<string, unknown> = {}) => {
    const own = accounts.get(company.id)!
    return { state: 'awaiting_qualification', customerId: own.missingAccount.customer, meteringPointId: own.missingAccount.pointId, supplyPeriodId: own.missingPeriod, start: scenario.from, end: scenario.to, ...change }
  }
  const check = (company: typeof companies[number], value: Record<string, unknown>) => stack.db().query(
    'select gridex_underlay_generation.require_history_needs_v1($1,$2,$3)', [company.id, { billingMonth: scenario.month, customerId: null, meteringPointId: null },
      JSON.stringify([{ underlayId: null, status: 'needs_review', historyNeed: value }])])

  beforeAll(async () => {
    for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
    let installed = now.getTime() - 7 * 86400_000
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++installed)
    try {
      await chain.start()
      await applyForwardMigration(stack.db(), MIGRATION)
    } finally { clock.mockRestore() }
    vi.setSystemTime(now)
    // Den manuella körningen kräver rätten att lämna ut underlag. Den fanns inte bland kedjans rättigheter.
    await stack.db().exec("insert into permissions(key,name,is_active) values ('billing_underlay.export','billing_underlay.export',true) on conflict do nothing")
    for (const company of companies) {
      await stack.db().query(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
        select $1,$2,id,key,'allow','active',true from permissions where key='billing_underlay.export'`, [company.actor, company.id])
      const complete = await chain.switchIn(company)
      const completePeriod = await chain.activate(complete)
      const missing = await chain.switchIn(company, 'unplanned')
      const missingPeriod = await chain.activate(missing)
      // Sommarens sista marknadstimme ligger i nästa svenska dygn.
      for (const day of scenario.readings) await chain.readings(complete, day)
      await chain.planMove(missing, scenario.last)
      await chain.planMove(complete, scenario.last)
      await chain.moveOut(complete, completePeriod)
      accounts.set(company.id, { complete: complete.customer, missing: missing.customer, missingAccount: missing, missingPeriod })
    }
  }, 400000)
  afterAll(async () => {
    vi.useRealTimers()
    await stack.stop()
    vi.unstubAllEnvs()
    expect(delivery).not.toHaveBeenCalled()
    expect(stack.unsupported).toEqual([])
  })

  it.each(companies)('$key får sitt färdiga underlag och ett historikbehov för kunden utan värden', async company => {
    const own = accounts.get(company.id)!
    const result = await run(company, `utflytt-${scenario.season}-${company.n}`)
    expectOutcome(result)
    expect(result.results.find(row => row.historyNeed)?.historyNeed).toEqual(need(company))
    expect(await rows('select customer_id,status from billing_underlays where company_id=$1', [company.id])).toEqual([{ customer_id: own.complete, status: 'validated' }])
    const receipts = await rows<{ result: { results: Array<{ historyNeed?: unknown }> } }>('select result from gridex_underlay_generation.receipts where company_id=$1', [company.id])
    expect(receipts).toHaveLength(1)
    expect(receipts[0].result.results.map(row => row.historyNeed).filter(Boolean)).toEqual([need(company)])
  }, 120000)

  it.each(companies)('$key får ett historikbehov även när bara en del av värdena finns', async company => {
    await chain.readings(accounts.get(company.id)!.missingAccount, scenario.first)
    const result = await run(company, `lucka-${scenario.season}-${company.n}`)
    expectOutcome(result)
    const held = result.results.filter(row => row.historyNeed)
    expect(held).toHaveLength(1)
    expect(held[0].sourceRows).toBeGreaterThan(0)
    expect(held[0].historyNeed).toEqual(need(company))
  }, 120000)

  it('databasen godtar bara marknadsdygnets exakta gränser, rätt kund och rätt bolag', async () => {
    const [own, other] = companies
    await check(own, need(own))
    const refused: Array<[Record<string, unknown>, string]> = [
      [need(own, { end: scenario.to.replace('.000Z', 'Z') }), 'billing_underlay_history_need_invalid'],
      [need(own, { end: scenario.to.replace('23:00:00.000Z', '23:00:00.001Z') }), 'billing_underlay_history_need_period_changed'],
      [need(own, { end: scenario.to.replace('23:00:00.000Z', '22:59:59.999Z') }), 'billing_underlay_history_need_period_changed'],
      [need(own, { start: scenario.from.replace('23:00:00.000Z', '22:00:00.000Z') }), 'billing_underlay_history_need_period_changed'],
      [need(own, { customerId: accounts.get(own.id)!.complete }), 'billing_underlay_history_need_scope_changed'],
      [need(other), 'billing_underlay_history_need_scope_changed'],
    ]
    if (scenario.civilTo !== scenario.to) refused.push([need(own, { end: scenario.civilTo }), 'billing_underlay_history_need_period_changed'])
    for (const [value, message] of refused) await expect(check(own, value)).rejects.toThrow(message)
  })

  it('ett slutdatum utan registrerad utflytt följer fortfarande svensk midnatt, och ett tidigare marknadsslut gäller', async () => {
    const [own] = companies
    const period = accounts.get(own.id)!.missingPeriod
    const db = stack.db()
    const changed = async (sql: string, test: () => Promise<void>) => {
      await db.exec('begin; set local session_replication_role=replica')
      try { await db.query(sql, [period]); await test() } finally { await db.exec('rollback') }
    }
    const refuses = async (value: Record<string, unknown>) => {
      await db.exec('savepoint refused')
      await expect(check(own, value)).rejects.toThrow('billing_underlay_history_need_period_changed')
      await db.exec('rollback to savepoint refused')
    }
    const civilFrom = scenario.civilTo === scenario.to ? scenario.from : scenario.from.replace('T23', 'T22')
    for (const key of ['planned_end_source', 'planned_end_reason', 'planned_end_recorded_at'])
      await changed(`update customer_supply_periods set metadata=metadata-'${key}' where id=$1`, async () => {
        await check(own, need(own, { start: civilFrom, end: scenario.civilTo }))
        if (scenario.civilTo !== scenario.to) await refuses(need(own))
      })
    const earlier = scenario.to.replace('T23:00', 'T10:00')
    await changed(`update customer_supply_periods set market_end_at='${earlier}' where id=$1`, async () => {
      await check(own, need(own, { end: earlier }))
      await refuses(need(own))
    })
  })
})
