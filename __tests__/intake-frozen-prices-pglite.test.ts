// The price staff changes in the customer registration must be the same on the
// contract, in the frozen rows and on the invoice. Runs the database's real
// price triggers, then the real price reader of the invoice.
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => {
  const query: Record<string, unknown> = { in: async () => ({ data: [], error: null }), maybeSingle: async () => ({ data: null, error: null }) }
  for (const name of ['select', 'eq', 'order', 'limit']) query[name] = () => query
  return query
} } }))

import { catalogPricesOverridden } from '@/lib/customer-contracts/pricingValidation'
import { effectiveIntakePrices, missingIntakeFrozenFees } from '@/lib/customers/intakeFrozenPrices'
import { buildIntakePriceSnapshot, type IntakePriceSnapshotOffer, type IntakePriceSnapshotParams } from '@/lib/customers/intakePriceSnapshot'
import { fixedPriceOreForArea } from '@/lib/pricing/fixedAreaPricing'
import { resolvePricingConfiguration } from '@/lib/pricing/priceSourceResolver'

const COMPANY = '00000000-0000-4000-8000-000000000001', CONTRACT = '00000000-0000-4000-8000-000000000002'
const schema = fs.readFileSync('supabase/schema.sql', 'utf8')
const fn = (name: string) => {
  const start = schema.indexOf(`CREATE FUNCTION public.${name}() RETURNS trigger`)
  expect(start, name).toBeGreaterThan(0)
  const rest = schema.slice(start)
  return rest.slice(0, rest.search(/\nend;?\s*\$\$;/i)) + '\nend; $$;'
}
const normalize = fs.readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql', 'utf8')
const normalizeFn = normalize.slice(normalize.indexOf('create or replace function private.gridex_normalize_fixed_area_snapshot_v1'), normalize.indexOf('revoke all on function private.gridex_normalize_fixed_area_snapshot_v1'))

const row = (component_code: string, amount: number, unit: string, calculation_type: string, extra = {}) =>
  ({ component_code, component_type: component_code, name: component_code, amount, unit, calculation_type, vat_applicable: true, ...extra })
const area = (price_area: string, price: number) => ({ source_type: 'fixed', label: 'Fast pris', weight_percent: 100, fixed_price_sek_per_kwh: price, price_area })
const offer = {
  id: 'offer', price_version: 'v1', terms_version: 'v1',
  fixed_price_ore_per_kwh: 100, spot_markup_ore_per_kwh: 5, variable_fee_ore_per_kwh: null, monthly_fee_sek: 39,
  start_fee_sek: null, admin_fee_sek: null, break_fee_sek: 200, green_fee_mode: 'none', green_fee_value: null, optional_fee_lines: [],
  commercial_snapshot: {
    base_components: [area('SE3', 1), area('SE4', 1.2)],
    price_components: [
      row('monthly_fee', 39, 'sek_month', 'per_month'),
      row('invoice_fee', 0, 'sek_invoice', 'per_invoice'),
      row('spot_markup', 5, 'ore_per_kwh', 'per_kwh', { name: 'Påslag på rörlig del' }),
      row('break_fee', 200, 'sek_event', 'event_only'),
    ],
  },
} satisfies IntakePriceSnapshotOffer & Record<string, unknown>
const chosen = (values: Partial<IntakePriceSnapshotParams> = {}): IntakePriceSnapshotParams =>
  ({ consolidatedInvoice: false, optionalFeeLines: null, ...values })

let db: PGlite
beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema private; create schema gridex_billing_source;
    create table customer_contracts(id uuid, company_id uuid, customer_site_id uuid, site_id uuid, metering_point_id uuid, price_area_used text,
      price_plan_id uuid, price_plan_version_id uuid, price_book_id uuid, contract_product_version_id uuid, contract_publication_version_id uuid, legal_bundle_version_id uuid, commercial_snapshot jsonb);
    create table customer_sites(id uuid, company_id uuid, price_area_code text);
    create table metering_points(id uuid, company_id uuid, price_area_code text, price_area text);
    create table contract_price_snapshots(id serial, company_id uuid, contract_id uuid, price_plan_id uuid, price_plan_version_id uuid, price_book_id uuid,
      base_price_components_snapshot jsonb default '[]', price_components_snapshot jsonb default '[]', snapshot_json jsonb, snapshot_schema_version text, snapshot_hash text, source text);`)
  await db.exec(normalizeFn)
  await db.exec(fn('gridex_normalize_contract_price_snapshot_row_v1') + fn('gridex_fill_contract_price_snapshot_binding_v1'))
  await db.exec(`create trigger aa before insert on contract_price_snapshots for each row execute function gridex_normalize_contract_price_snapshot_row_v1();
    create trigger aab before insert on contract_price_snapshots for each row execute function gridex_fill_contract_price_snapshot_binding_v1();`)
  await db.query('insert into customer_contracts(id,company_id,price_area_used,commercial_snapshot) values($1,$2,$3,$4)', [CONTRACT, COMPANY, 'SE3', JSON.stringify(offer.commercial_snapshot)])
}, 60_000)
afterAll(async () => { await db?.close() })

async function freeze(payload: Record<string, unknown>) {
  const { rows } = await db.query<{ base_price_components_snapshot: Record<string, unknown>[]; price_components_snapshot: Record<string, unknown>[]; snapshot_json: Record<string, unknown> }>(
    `insert into contract_price_snapshots(company_id,contract_id,snapshot_json,base_price_components_snapshot,price_components_snapshot) values($1,$2,$3,$4,$5) returning *`,
    [COMPANY, CONTRACT, JSON.stringify(payload.snapshot_json), JSON.stringify(payload.base_price_components_snapshot ?? []), JSON.stringify(payload.price_components_snapshot ?? [])])
  return rows[0]
}
async function invoice(params: IntakePriceSnapshotParams) {
  const frozen = await freeze(buildIntakePriceSnapshot(params, offer, 'fixed'))
  const prices = effectiveIntakePrices(params, offer)
  const config = await resolvePricingConfiguration({
    companyId: COMPANY,
    contract: { fixed_price_ore_per_kwh: prices.fixedPriceOrePerKwh, monthly_fee_sek: prices.monthlyFeeSek, spot_markup_ore_per_kwh: prices.spotMarkupOrePerKwh },
    underlay: {
      companyId: COMPANY, billingUnderlayId: 'u', customerId: null, meteringPointId: null, priceArea: 'SE3', quantityKwh: 1000,
      periodStart: '2026-09-01', periodEnd: '2026-10-01', activeFrom: '2026-01-01', isFirstContractPeriod: false,
      pricingSnapshot: { ...frozen.snapshot_json, base_price_components_snapshot: frozen.base_price_components_snapshot, price_components_snapshot: frozen.price_components_snapshot },
    } as never,
  })
  return {
    frozen,
    fixed: config.baseComponents.filter((item) => item.priceArea === 'SE3').map((item) => item.fixedPriceSekPerKwh),
    fees: Object.fromEntries(config.priceComponents.map((item) => [item.componentCode, [item.amount, item.unit]])),
  }
}

describe('a changed price in the registration', () => {
  it('is replaced by the catalog price in the database when the rows are left out', async () => {
    const payload = buildIntakePriceSnapshot(chosen({ monthlyFeeSek: 59 }), offer, 'fixed')
    const frozen = await freeze({ snapshot_json: { monthlyFeeSek: payload.snapshot_json.monthlyFeeSek } })
    expect(frozen.price_components_snapshot.find((item) => item.component_code === 'monthly_fee')?.amount).toBe(39)
  })

  it('is the price in the frozen rows and on the invoice', async () => {
    const result = await invoice(chosen({ fixedPriceOrePerKwh: 89, monthlyFeeSek: 59, spotMarkupOrePerKwh: 3, greenFeeMode: 'sek_month', greenFeeValue: 15, startFeeSek: 100, breakFeeSek: 0 }))
    expect(result.fixed).toEqual([0.89])
    expect(result.fees).toMatchObject({ monthly_fee: [59, 'sek_month'], spot_markup: [3, 'ore_per_kwh'], green_energy_fee: [15, 'sek_month'], start_fee: [100, 'sek_contract'] })
    expect(fixedPriceOreForArea(result.frozen.snapshot_json, 'SE3')).toBe(89)
    expect(result.frozen.snapshot_json.price_components_snapshot).toEqual(result.frozen.price_components_snapshot)
    expect(result.frozen.price_components_snapshot.find((item) => item.component_code === 'break_fee')?.amount).toBe(0)
    // The catalog's own wording of an unchanged part is kept.
    expect(result.frozen.price_components_snapshot.find((item) => item.component_code === 'spot_markup')?.name).toBe('Påslag på rörlig del')
  })

  it('keeps the catalog rows when nothing is changed', async () => {
    const result = await invoice(chosen({ monthlyFeeSek: 39, spotMarkupOrePerKwh: 5, fixedPriceOrePerKwh: 100 }))
    expect(result.fixed).toEqual([1])
    expect(result.frozen.price_components_snapshot).toEqual(offer.commercial_snapshot.price_components)
  })

  it('follows also together with an extra fee', async () => {
    const result = await invoice(chosen({ monthlyFeeSek: 59, optionalFeeLines: [{ label: 'Elbil', amount: 20, unit: 'sek_month' }] }))
    expect(result.fees).toMatchObject({ monthly_fee: [59, 'sek_month'], optional_1: [20, 'sek_month'] })
  })

  it('counts every fee as a change that needs a reason', () => {
    const catalog = offer as never
    expect(catalogPricesOverridden(catalog, { monthlyFeeSek: 39 } as never)).toBe(false)
    for (const change of [{ startFeeSek: 1 }, { adminFeeSek: 1 }, { breakFeeSek: 1 }, { greenFeeMode: 'sek_month', greenFeeValue: 1 }]) {
      expect(catalogPricesOverridden(catalog, change as never), JSON.stringify(change)).toBe(true)
    }
  })

  it('stops an uploaded signed agreement whose locked price lacks a fee', () => {
    const incomplete = { ...offer, commercial_snapshot: { ...offer.commercial_snapshot, price_components: [row('invoice_fee', 0, 'sek_invoice', 'per_invoice')] } }
    expect(missingIntakeFrozenFees({ chosen: {}, optionalFeeLines: null, offer: incomplete, contractType: 'fixed' })).toEqual(['Månadsavgift', 'Påslag', 'Brytavgift'])
    expect(missingIntakeFrozenFees({ chosen: { monthlyFeeSek: 59 }, optionalFeeLines: null, offer, contractType: 'fixed' })).toEqual([])
    // An offer that never stored its rows is completed from its prices instead of being billed without fees.
    const bare = { ...offer, commercial_snapshot: {}, optional_fee_lines: [{ label: 'Elbil', amount: 20, unit: 'sek_month' }] }
    expect(missingIntakeFrozenFees({ chosen: {}, optionalFeeLines: null, offer: bare, contractType: 'fixed' })).toEqual([])
    expect(buildIntakePriceSnapshot(chosen(), bare, 'fixed').price_components_snapshot?.map((item) => [item.component_code, item.amount]))
      .toEqual([['monthly_fee', 39], ['spot_markup', 5], ['break_fee', 200], ['optional_1', 20]])
    expect(missingIntakeFrozenFees({ chosen: { monthlyFeeSek: 59 }, optionalFeeLines: null, offer: null, contractType: 'fixed' })).toEqual([])
  })
})
