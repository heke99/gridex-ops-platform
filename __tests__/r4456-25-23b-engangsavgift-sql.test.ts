// r4456, 25.23b: engångsavgiften tas ut exakt en gång även när första fakturan krediteras eller priset släpps.
// Prismotorn läser kvittensen i samma databas som låsningen skriver den i.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { A, ACTOR, bootUnderlayDatabase, closeUnderlayDatabase, db, foreign, manual, own, resetUnderlays, rows, seed, service, uuid } from './helpers/billingUnderlayFixture'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { calculatePriceComponents } from '@/lib/pricing/priceComponentCalculator'
import { lockPricingPreview } from '@/lib/pricing/engine'
import { DUPLICATE_ONCE_FEE_LOCK_MESSAGE, ONCE_FEE_ALREADY_CHARGED_MESSAGE } from '@/lib/pricing/lockRefusal'
import { resolvePricingConfiguration } from '@/lib/pricing/priceSourceResolver'
import type { BillingUnderlayInput } from '@/lib/pricing/types'

const scope = vi.hoisted(() => ({ client: null as null | { from(table: string): unknown }, rpc: null as null | ((name: string, params: Record<string, unknown>) => Promise<unknown>) }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => scope.client!.from(table), rpc: (name: string, params: Record<string, unknown>) => scope.rpc!(name, params) } }))

beforeAll(async () => {
  await bootUnderlayDatabase()
  scope.client = pgliteServiceClient(() => db)
  scope.rpc = async (name, params) => {
    const keys = Object.keys(params)
    try { return { data: await service(`select public.${name}(${keys.map((key, i) => `${key} => $${i + 1}`).join(', ')}) r`, Object.values(params)), error: null } } catch (error) { return { data: null, error } }
  }
  await db.exec(`select set_config('request.jwt.claims', '{"role":"service_role"}', false)`)
  await applyForwardMigration(db, '20270120661031_once_fee_on_replacement_invoice')
  await applyForwardMigration(db, '20270120668001_once_fee_locked_on_one_run')
  await applyForwardMigration(db, '20270120670001_one_charge_per_event')
  await applyForwardMigration(db, '20270120670301_zero_fee_needs_no_receipt')
}, 180_000)
afterAll(closeUnderlayDatabase)
beforeEach(async () => { await seed('delete from public.contract_charge_ledger'); await resetUnderlays() })

let serial = 0xa000
const month = (m: number, who = own) => manual({ company_id: who.company, customer_id: who.id, site_id: who.site, metering_point_id: who.point, billing_period_start: `2026-${m}-01`, billing_period_end: `2026-${m}-30`, underlay_month: m, readiness_status: 'ready', contract_id: who.contract, contract_price_snapshot_id: who.price })
/** Räknar priset med motorn, sparar beräkningen och låser den med databasens funktion. */
async function bill(underlayId: string, m: number, lifecycle = 'recurring') {
  const priced = await price(underlayId, m, lifecycle)
  await lock(priced.run)
  return priced
}
const lock = (run: string, company = A) => service('select public.gridex_lock_pricing_run($1, $2, $3) r', [company, run, ACTOR])
async function price(underlayId: string, m: number, lifecycle = 'recurring', who = own) {
  const underlay = { companyId: who.company, contractId: who.contract, billingUnderlayId: underlayId, priceArea: 'SE3', quantityKwh: 100, periodStart: `2026-${m}-01`, periodEnd: `2026-${m + 1}-01`,
    pricingSnapshot: { base_price_components: [{ source_type: 'fixed', weight_percent: 100, fixed_price_sek_per_kwh: 1 }], price_components: [
      { component_code: 'koppling', component_reference: 'koppling_ref', component_type: 'addon', name: 'Koppling', amount: 199, unit: 'sek_once', calculation_type: 'fixed_once', lifecycle, metadata: { lifecycle, conditions: {} } }] } } as unknown as BillingUnderlayInput
  const config = await resolvePricingConfiguration({ companyId: who.company, underlay, contract: null })
  const { lines } = calculatePriceComponents({ underlay, components: config.priceComponents, baseAmountExVat: 100, vatRate: 0.25 })
  const run = uuid(serial++)
  await seed(`insert into public.pricing_runs(id, company_id, billing_underlay_id, customer_id, status, billing_period_start, billing_period_end) values ($1, $2, $3, $4, 'success', $5, $6)`, [run, who.company, underlayId, who.id, `2026-${m}-01`, `2026-${m}-30`])
  for (const line of lines) await seed(`insert into public.pricing_preview_lines(company_id, pricing_run_id, billing_underlay_id, line_type, description, quantity, unit, unit_price_ex_vat, amount_ex_vat, vat_rate, vat_amount, amount_inc_vat, sort_order, metadata)
    values ($1, $2, $3, $4, $5, 1, 'st', $6, $6, 0.25, $7, $8, 1, $9)`, [who.company, run, underlayId, line.lineType, line.description, line.amountExVat, line.vatAmount, line.amountIncVat, JSON.stringify(line.metadata)])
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

const runStatus = (run: string) => rows(`select status from public.pricing_runs where id = $1`, [run]).then(([row]) => row.status)

it.each(['recurring', 'once_per_contract'])('25.23c: två underlag som räknades före låsningen får inte båda avgiften (%s)', async lifecycle => {
  const [november, december] = [await month(11), await month(12)]
  const first = await price(november, 11, lifecycle), second = await price(december, 12, lifecycle)
  expect([first.amounts, second.amounts]).toEqual([[199], [199]])
  await lock(first.run)
  await expect(lock(second.run)).rejects.toMatchObject({ code: '23514', message: 'once_fee_already_charged', hint: 'Räkna om priset och lås det igen.' })
  expect([await runStatus(second.run), await ledger()]).toEqual(['success', [{ component_key: 'koppling_ref', pricing_run_id: first.run, amount: 199 }]])
  await expect(lockPricingPreview({ companyId: A, pricingRunId: second.run })).rejects.toMatchObject({ name: 'PricingLockRefusedError', message: ONCE_FEE_ALREADY_CHARGED_MESSAGE })
  // Efter en omräkning går det, och att låsa samma beräkning igen ändrar inget.
  await seed(`update public.pricing_runs set status = 'superseded' where id = $1`, [second.run])
  expect((await bill(december, 12, lifecycle)).amounts).toEqual([])
  await lock(first.run)
  expect(await ledger()).toEqual([{ component_key: 'koppling_ref', pricing_run_id: first.run, amount: 199 }])
})

it('25.23c: ett annat bolags avgift med samma namn stoppar inget, och beräkningen går inte att låsa från fel bolag', async () => {
  await bill(await month(11), 11)
  const theirs = await price(await month(11, foreign), 11, 'recurring', foreign)
  await expect(lock(theirs.run)).rejects.toMatchObject({ message: 'pricing_run_not_found_for_tenant' })
  await lock(theirs.run, foreign.company)
  expect(await rows(`select company_id, amount_ex_vat::float8 amount from public.contract_charge_ledger order by company_id`)).toEqual([{ company_id: A, amount: 199 }, { company_id: foreign.company, amount: 199 }])
})

it('25.23c: två låsningar för samma avtal väntar på varandra', async () => {
  const { run } = await price(await month(11), 11)
  await db.exec(`begin; select set_config('request.jwt.claims', '{"role":"service_role"}', true)`)
  try {
    await db.query('select public.gridex_lock_pricing_run($1, $2, $3)', [A, run, ACTOR])
    expect(await rows(`with key as (select hashtextextended('contract_charge:' || $1::text || ':' || $2::text, 0) k)
      select mode, granted from pg_locks, key where locktype = 'advisory' and objsubid = 1 and classid::bigint = ((k >> 32) & 4294967295) and objid::bigint = (k & 4294967295)`, [A, own.contract])).toEqual([{ mode: 'ExclusiveLock', granted: true }])
  } finally { await db.exec('rollback') }
})

/** En brytavgift på ett underlag där händelsen har inträffat. Raderna sparas och låses som ovan. */
async function eventPrice(underlayId: string, m: number, event = 'early_termination', codes = ['break_fee']) {
  const underlay = { companyId: A, contractId: own.contract, billingUnderlayId: underlayId, priceArea: 'SE3', quantityKwh: 100, periodStart: `2026-${m}-01`, periodEnd: `2026-${m + 1}-01`, contractEvent: event,
    pricingSnapshot: { billing_event: event, base_price_components: [{ source_type: 'fixed', weight_percent: 100, fixed_price_sek_per_kwh: 1 }], price_components: codes.map(code => (
      { component_code: code, component_reference: code, component_type: 'break_fee', name: 'Brytavgift', amount: 500, unit: 'sek_event', calculation_type: 'event_only', lifecycle: 'event_only', metadata: { lifecycle: 'event_only', event, conditions: {} } })) } } as unknown as BillingUnderlayInput
  const config = await resolvePricingConfiguration({ companyId: A, underlay, contract: null })
  const { lines } = calculatePriceComponents({ underlay, components: config.priceComponents, baseAmountExVat: 100, vatRate: 0.25 })
  return { run: await save(underlayId, m, lines.map(line => ({ type: line.lineType, name: line.description, amount: line.amountExVat, metadata: line.metadata }))), amounts: lines.map(line => line.amountExVat) }
}
async function save(underlayId: string, m: number, lines: Array<{ type: string; name: string; amount: number; metadata: unknown }>) {
  const run = uuid(serial++)
  await seed(`insert into public.pricing_runs(id, company_id, billing_underlay_id, customer_id, status, billing_period_start, billing_period_end) values ($1, $2, $3, $4, 'success', $5, $6)`, [run, A, underlayId, own.id, `2026-${m}-01`, `2026-${m}-30`])
  for (const line of lines) await seed(`insert into public.pricing_preview_lines(company_id, pricing_run_id, billing_underlay_id, line_type, description, quantity, unit, unit_price_ex_vat, amount_ex_vat, vat_rate, vat_amount, amount_inc_vat, sort_order, metadata)
    values ($1, $2, $3, $4, $5, 1, 'st', $6::numeric, $6::numeric, 0.25, $6::numeric * 0.25, $6::numeric * 1.25, 1, $7)`, [A, run, underlayId, line.type, line.name, line.amount, JSON.stringify(line.metadata)])
  return run
}

describe('25.30: en händelse ger en avgift', () => {
  it('inte en till på nästa underlag, men en annan händelse har sin egen', async () => {
    const first = await eventPrice(await month(11), 11); await lock(first.run)
    expect(first.amounts).toEqual([500])
    expect((await eventPrice(await month(12), 12)).amounts).toEqual([])
    const other = await eventPrice(await month(10), 10, 'other_event'); await lock(other.run)
    expect(other.amounts).toEqual([500])
    expect(await ledger()).toHaveLength(2)
  })
  it('inte två när båda underlagen räknades före låsningen', async () => {
    const first = await eventPrice(await month(11), 11), second = await eventPrice(await month(12), 12)
    expect([first.amounts, second.amounts]).toEqual([[500], [500]])
    await lock(first.run)
    await expect(lock(second.run)).rejects.toMatchObject({ code: '23514', message: 'once_fee_already_charged' })
  })
  it('en gång på ersättningen när fakturan är krediterad', async () => {
    const original = await month(11)
    await lock((await eventPrice(original, 11)).run)
    await seed(`select gridex_billing_source.replace_underlay_v1($1, $2, null, 'invoice_credited', $3)`, [A, original, ACTOR])
    const second = await eventPrice(await month(11), 11); await lock(second.run)
    expect(second.amounts).toEqual([500])
    expect(await ledger()).toEqual([{ component_key: 'break_fee', pricing_run_id: second.run, amount: 500 }])
    expect((await eventPrice(await month(12), 12)).amounts).toEqual([])
  })
})

describe('25.30: två avgifter med samma kod', () => {
  it('ger en begriplig text när en äldre beräkning låses, och inget sparas', async () => {
    const line = (name: string) => ({ type: 'addon', name, amount: 100, metadata: { lifecycle: 'once_per_contract', component_key: 'optional_1' } })
    const run = await save(await month(11), 11, [line('Koppling'), line('Besök')])
    await expect(lock(run)).rejects.toMatchObject({ code: '23514', message: 'once_fee_duplicate_key' })
    await expect(lockPricingPreview({ companyId: A, pricingRunId: run })).rejects.toMatchObject({ name: 'PricingLockRefusedError', message: DUPLICATE_ONCE_FEE_LOCK_MESSAGE })
    expect([await runStatus(run), await ledger()]).toEqual(['success', []])
  })
})

describe('25.30b: en avgift på 0 kr', () => {
  const line = (amount: number, lifecycle = 'once_per_contract') => ({ type: 'start_fee', name: `Startavgift ${amount}`, amount, metadata: { lifecycle, component_key: 'start_fee', event: 'x' } })
  it.each(['once_per_contract', 'event_only'])('stoppar inte låsningen och tar inte kvittensen från den riktiga avgiften (%s)', async lifecycle => {
    const first = await save(await month(11), 11, [line(0, lifecycle), line(100, lifecycle), line(0, lifecycle)]); await lock(first)
    expect(await ledger()).toEqual([{ component_key: 'start_fee', pricing_run_id: first, amount: 100 }])
    // En ny 0-rad nekas inte av den gamla kvittensen, men en riktig avgift gör det.
    await lock(await save(await month(12), 12, [line(0, lifecycle)]))
    await expect(lock(await save(await month(10), 10, [line(100, lifecycle)]))).rejects.toMatchObject({ message: 'once_fee_already_charged' })
    expect(await ledger()).toHaveLength(1)
  })
  it('hindrar inte ett annat bolags avgift och visas inte igen efter första perioden', async () => {
    const config = async (first: boolean) => (await resolvePricingConfiguration({ companyId: A, contract: null, underlay: { companyId: A, contractId: own.contract, priceArea: 'SE3', quantityKwh: 100, periodStart: '2026-11-01', periodEnd: '2026-12-01', isFirstContractPeriod: first,
      pricingSnapshot: { base_price_components: [{ source_type: 'fixed', weight_percent: 100, fixed_price_sek_per_kwh: 1 }], price_components: [{ component_code: 'koppling', component_reference: 'koppling_ref', component_type: 'addon', name: 'Koppling', amount: 0, unit: 'sek_once', calculation_type: 'fixed_once', metadata: { lifecycle: 'once_per_contract' } }] } } as unknown as BillingUnderlayInput })).priceComponents.length
    expect([await config(true), await config(false)]).toEqual([1, 0])
    await lock(await save(await month(11), 11, [line(0)]))
    const theirs = await price(await month(11, foreign), 11, 'recurring', foreign); await lock(theirs.run, foreign.company)
    expect(await ledger()).toEqual([])
    expect(await rows(`select company_id, amount_ex_vat::float8 amount from public.contract_charge_ledger`)).toEqual([{ company_id: foreign.company, amount: 199 }])
  })
})
