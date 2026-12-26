// r4456, 25.23b: engångsavgiften tas ut exakt en gång även när första fakturan krediteras eller priset släpps.
// Prismotorn läser kvittensen i samma databas som låsningen skriver den i.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { A, ACTOR, bootUnderlayDatabase, closeUnderlayDatabase, db, manual, own, resetUnderlays, rows, seed, service, uuid } from './helpers/billingUnderlayFixture'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { calculatePriceComponents } from '@/lib/pricing/priceComponentCalculator'
import { resolvePricingConfiguration } from '@/lib/pricing/priceSourceResolver'
import type { BillingUnderlayInput } from '@/lib/pricing/types'

const scope = vi.hoisted(() => ({ client: null as null | { from(table: string): unknown } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => scope.client!.from(table) } }))

beforeAll(async () => {
  await bootUnderlayDatabase()
  scope.client = pgliteServiceClient(() => db)
  await db.exec(`select set_config('request.jwt.claims', '{"role":"service_role"}', false)`)
  await applyForwardMigration(db, '20270120661031_once_fee_on_replacement_invoice')
}, 180_000)
afterAll(closeUnderlayDatabase)
beforeEach(async () => { await seed('delete from public.contract_charge_ledger'); await resetUnderlays() })

let serial = 0xa000
const month = (m: number) => manual({ billing_period_start: `2026-${m}-01`, billing_period_end: `2026-${m}-30`, underlay_month: m, readiness_status: 'ready', contract_id: own.contract, contract_price_snapshot_id: own.price })
/** Räknar priset med motorn, sparar beräkningen och låser den med databasens funktion. */
async function bill(underlayId: string, m: number, lifecycle = 'recurring') {
  const underlay = { companyId: A, contractId: own.contract, billingUnderlayId: underlayId, priceArea: 'SE3', quantityKwh: 100, periodStart: `2026-${m}-01`, periodEnd: `2026-${m + 1}-01`,
    pricingSnapshot: { base_price_components: [{ source_type: 'fixed', weight_percent: 100, fixed_price_sek_per_kwh: 1 }], price_components: [
      { component_code: 'koppling', component_reference: 'koppling_ref', component_type: 'addon', name: 'Koppling', amount: 199, unit: 'sek_once', calculation_type: 'fixed_once', lifecycle, metadata: { lifecycle, conditions: {} } }] } } as unknown as BillingUnderlayInput
  const config = await resolvePricingConfiguration({ companyId: A, underlay, contract: null })
  const { lines } = calculatePriceComponents({ underlay, components: config.priceComponents, baseAmountExVat: 100, vatRate: 0.25 })
  const run = uuid(serial++)
  await seed(`insert into public.pricing_runs(id, company_id, billing_underlay_id, customer_id, status, billing_period_start, billing_period_end) values ($1, $2, $3, $4, 'success', $5, $6)`, [run, A, underlayId, own.id, `2026-${m}-01`, `2026-${m}-30`])
  for (const line of lines) await seed(`insert into public.pricing_preview_lines(company_id, pricing_run_id, billing_underlay_id, line_type, description, quantity, unit, unit_price_ex_vat, amount_ex_vat, vat_rate, vat_amount, amount_inc_vat, sort_order, metadata)
    values ($1, $2, $3, $4, $5, 1, 'st', $6, $6, 0.25, $7, $8, 1, $9)`, [A, run, underlayId, line.lineType, line.description, line.amountExVat, line.vatAmount, line.amountIncVat, JSON.stringify(line.metadata)])
  await service('select public.gridex_lock_pricing_run($1, $2, $3) r', [A, run, ACTOR])
  return { run, amounts: lines.map(line => line.amountExVat) }
}
const ledger = () => rows(`select component_key, pricing_run_id, amount_ex_vat::float8 amount from public.contract_charge_ledger where company_id = $1`, [A])

it('tar avgiften på första fakturan och inte månad två', async () => {
  const first = await bill(await month(11), 11)
  expect(first.amounts).toEqual([199])
  expect(await ledger()).toEqual([{ component_key: 'koppling_ref', pricing_run_id: first.run, amount: 199 }])
  expect((await bill(await month(12), 12)).amounts).toEqual([])
  expect(await ledger()).toEqual([{ component_key: 'koppling_ref', pricing_run_id: first.run, amount: 199 }])
})

it.each([
  ['fakturan är krediterad', (id: string) => seed(`select gridex_billing_source.replace_underlay_v1($1, $2, null, 'invoice_credited', $3)`, [A, id, ACTOR])],
  ['priset är släppt', (id: string) => seed(`update public.pricing_runs set status = 'superseded' where billing_underlay_id = $1`, [id])],
])('tar avgiften en gång på ersättningen när %s', async (_, release) => {
  const original = await month(11)
  await bill(original, 11, 'once_per_contract')
  await release(original)
  if (_ === 'priset är släppt') await seed(`select gridex_billing_source.replace_underlay_v1($1, $2, null, 'changed_values', $3)`, [A, original, ACTOR])
  const second = await bill(await month(11), 11, 'once_per_contract')
  expect(second.amounts).toEqual([199])
  expect(await ledger()).toEqual([{ component_key: 'koppling_ref', pricing_run_id: second.run, amount: 199 }])
  expect((await bill(await month(12), 12)).amounts).toEqual([])
})
