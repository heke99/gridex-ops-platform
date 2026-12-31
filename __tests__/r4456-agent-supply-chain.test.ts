// r4456: 13.7, 13.7b, NY.54, NY.63, PM.10, NY.12
import { readFileSync } from 'node:fs'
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
const chain = agentChain(stack, { start: '2026-11-30', end: '2026-12-02' })
beforeAll(async () => {
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  await chain.start()
}, 300000)
afterAll(async () => {
  await stack.stop()
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

it.each(principals)('byte in, leverans och utflytt för $key', async company => {
  const account = await chain.switchIn(company)
  const period = await chain.activate(account)
  await chain.readings(account, '2026-11-30')
  await chain.invoice(account, '2026-11', period, 24)
  // Registered before the network response. The customer's last bill covers 1 December only.
  await chain.planMove(account, '2026-12-01')
  await chain.readings(account, '2026-12-01')
  await chain.invoice(account, '2026-12', period, 24)
  await chain.moveOut(account, period)
}, 180000)
it.each(principals)('ångrat byte för $key', async c => chain.withdraw(c), 120000)

it.each(principals)('en handläggare hos $key ser bara det egna bolagets rader', async company => {
  await stack.db().transaction(async tx => {
    await tx.query("select set_config('request.jwt.claims', $1,true),set_config('request.jwt.claim.sub',$2,true)", [JSON.stringify({ role: 'authenticated', sub: company.actor }), company.actor])
    await tx.exec('set local role authenticated;set local row_security=on')
    const visible: Record<string, string[]> = {}
    for (const table of ['ediel_messages', 'customer_supply_periods', 'customer_cases', 'normalized_metering_values', 'customer_invoices', 'billing_underlays']) {
      const result = await tx.query<{ company_id: string }>(`select distinct company_id from public.${table}`)
      visible[table] = result.rows.map(row => row.company_id)
    }
    expect(visible).toEqual(Object.fromEntries(Object.keys(visible).map(t => [t, [company.id]])))
  })
})

// Reproduce a file interrupted before the correction, using the historical
// gate dependency. Then continue the same validated file on the corrected DB.
it('återupptar samma E66 efter ett avbrott vid första timmen och fakturerar exakt en gång', async () => {
  const historical = readFileSync('supabase/migrations/20261124050700_bill_qualified_ended_supply.sql','utf8')
    .match(/CREATE FUNCTION gridex_billing_source\.ordinary_ended_supply_v1[\s\S]*?\$body\$;/)![0]
  await stack.db().exec(historical.replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION'))
  let replay!: () => Promise<number>
  const other = agentChain(stack, { start: '2026-10-28', end: '2026-10-29' })
  const a = await other.switchIn(principals[1], 'unplanned')
  const period = await other.activate(a)
  await other.moveOut(a, period)
  // Just den första timmen är redan lagrad när faktureringsprövningen avbryter inläsningen.
  await expect(other.readings(a, a.start, 24, { capture: fn => { replay = fn } })).rejects.toMatchObject({
    code: '23514', message: 'billing_gate_supply_contract_scope_mismatch',
  })
  expect((await stack.db().query('select count(*)::int as stored from normalized_metering_values where company_id=$1 and customer_id=$2', [a.c.id, a.customer])).rows).toEqual([{ stored: 1 }])
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const result = await generateBillingUnderlaysForMonth({ companyId: a.c.id, billingMonth: '2026-10', createdBy: a.c.actor })
  expect(result).toMatchObject({
    sourceRows: 0, underlays: 1, readyForPricing: 0, needsReview: 1,
    results: [{ status: 'needs_review', warnings: expect.arrayContaining([expect.stringMatching(/^missing_meter_values:/)]) }],
  })
  expect((await stack.db().query('select supply_period_id from billing_underlays where company_id=$1 and customer_id=$2', [a.c.id, a.customer])).rows)
    // Dygnet är bara delvis inläst, så inget underlag sparas förrän timmarna finns eller förbrukningen får uppskattas.
    .toEqual([])
  expect((await stack.db().query('select id from customer_invoices where company_id=$1 and customer_id=$2', [a.c.id, a.customer])).rows).toEqual([])
  await stack.db().exec(readFileSync('supabase/migrations/20270120577001_z05lk_confirmed_window.sql','utf8'))
  expect(await replay()).toBe(24)
  expect(await replay()).toBe(24)
  expect((await stack.db().query(`select count(*)::int as stored,count(distinct period_start)::int as starts,
    count(distinct source_message_id)::int as files from normalized_metering_values where company_id=$1 and customer_id=$2`,
    [a.c.id,a.customer])).rows).toEqual([{stored:24,starts:24,files:1}])
  await other.invoice(a,'2026-10',period,24)
}, 180000)
