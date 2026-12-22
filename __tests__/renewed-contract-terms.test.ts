// After a renewal the invoice, its file and copy, My pages and the customer API show the price and type that apply for the period
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ tables: {} as Record<string, Array<Record<string, unknown>>>, reads: [] as string[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (company: string, table: string) => {
  const filters: Array<[string, unknown[]]> = [['company_id', [company]]]
  const found = () => (io.tables[table] ?? []).filter(row => filters.every(([key, values]) => values.includes(row[key])))
  const query: Row = {}
  query.eq = (key: string, value: unknown) => { filters.push([key, [value]]); return query }
  query.in = (key: string, values: unknown[]) => { filters.push([key, values]); return query }
  query.maybeSingle = async () => ({ data: found()[0] ?? null, error: null })
  query.then = (resolve: (value: unknown) => unknown) => { io.reads.push(table); return Promise.resolve({ data: found(), error: null }).then(resolve) }
  return query
} }))
import { buildInvoiceFileRow } from '@/lib/billing/invoiceFileExport'
import { contractWithPeriodPrice, readInvoicePeriodPricing, withCurrentRenewalPrice } from '@/lib/billing/renewedContractTerms'

const signed = { id: 'k1', contract_type: 'fixed', fixed_price_ore_per_kwh: 60, monthly_fee_sek: 49, spot_markup_ore_per_kwh: null, variable_fee_ore_per_kwh: null, contract_name: 'Fast 1 år' }
const renewed = { source: 'contract_renewal_price_v1', renewal_decision_id: 'd1', effective_on: '2027-01-01', contract_type: 'fixed', fixed_price_ore_per_kwh: 95.5 }
const variable = { ...renewed, contract_type: 'variable_monthly', fixed_price_ore_per_kwh: undefined, spot_markup_ore_per_kwh: 7, monthly_fee_sek: 39 }
const continued = { ...renewed, source: 'contract_old_price_continued_v1', fixed_price_ore_per_kwh: 60 }
beforeEach(() => { io.tables = {}; io.reads = [] })

describe('the terms of a period', () => {
  it('come from the renewal\'s price version, including what it no longer has', () => {
    expect(contractWithPeriodPrice(signed, renewed)).toEqual({ ...signed, fixed_price_ore_per_kwh: 95.5, monthly_fee_sek: null })
    expect(contractWithPeriodPrice(signed, variable)).toEqual({ ...signed, contract_type: 'variable_monthly', fixed_price_ore_per_kwh: null, spot_markup_ore_per_kwh: 7, monthly_fee_sek: 39 })
    expect(contractWithPeriodPrice(signed, continued)).toEqual(signed)
  })
  it('keep a mix\'s own fees, and never add a column the row was not read with', () => {
    expect(contractWithPeriodPrice({ ...signed, contract_type: 'mixed', spot_markup_ore_per_kwh: 4 }, { ...renewed, contract_type: 'mixed' }))
      .toEqual({ ...signed, contract_type: 'mixed', spot_markup_ore_per_kwh: 4, fixed_price_ore_per_kwh: 95.5 })
    expect(contractWithPeriodPrice({ id: 'k1' }, renewed)).toEqual({ id: 'k1' })
  })
  it('are the signed ones before the renewal and for any other price version', () => {
    for (const pricing of [null, {}, { source: 'pricing_engine', fixed_price_ore_per_kwh: 1, contract_type: 'spot' }, { ...renewed, renewal_decision_id: null }])
      expect(contractWithPeriodPrice(signed, pricing)).toBe(signed)
  })
})

it('the invoice file and Nordfin row carry the price the period was priced with', () => {
  const row = (pricing: unknown) => buildInvoiceFileRow({ item: { id: 'i', amount_ex_vat: 95.5, vat_amount: 23.88, amount_inc_vat: 119.38 }, underlay: { pricing_snapshot: pricing }, contract: signed, customer: { customer_type: 'private', full_name: 'Test Test' },
    invoice: { invoice_number: 'F-1' }, lines: [], billingMonth: '2027-01', now: new Date('2027-02-01T08:00:00Z'), paymentDays: 30, provider: 'nordfin' } as never)
  expect(row(renewed).electricity?.contract).toMatchObject({ type: 'fixed', fixed_price_ore_per_kwh: 95.5, monthly_fee_sek: null })
  expect(row(variable).electricity?.contract).toMatchObject({ type: 'variable_monthly', fixed_price_ore_per_kwh: null, spot_markup_ore_per_kwh: 7 })
  expect(row({}).electricity?.contract).toMatchObject({ fixed_price_ore_per_kwh: 60, monthly_fee_sek: 49 })
})

it('the invoice copy reads the price version of its own underlay in its own company', async () => {
  io.tables = { customer_invoices: [{ id: 'f1', company_id: 'A', billing_underlay_id: 'u1' }], billing_underlays: [{ id: 'u1', company_id: 'A', pricing_snapshot: variable }] }
  expect(await readInvoicePeriodPricing('A', 'f1')).toEqual(variable)
  expect(await readInvoicePeriodPricing('B', 'f1')).toBeNull()
})

describe('after a notice about changed terms', () => {
  const part = (code: string, unit: string, amount: number) => ({ component_code: code, component_type: code, calculation_type: unit === 'sek_month' ? 'fixed_monthly' : 'per_kwh', unit, amount, status: 'active' })
  const spot = { id: 'k1', contract_type: 'spot', fixed_price_ore_per_kwh: null, monthly_fee_sek: 39, spot_markup_ore_per_kwh: 5, markup_ore_per_kwh: null, variable_fee_ore_per_kwh: 2, contract_name: 'Timpris' }
  // As 20261224996400 writes it: only what changed stands as an amount of its own, and there is no renewal decision.
  const changed = { source: 'contract_terms_change_price_v1', terms_change_price_id: 't1', notice_id: 'n1', effective_on: '2027-03-01', contract_type: 'spot',
    base_price_components_snapshot: [{ source_type: 'spot', weight_percent: 100 }], price_components_snapshot: [part('monthly_fee', 'sek_month', 59), part('spot_markup', 'ore_per_kwh', 5)], monthly_fee_sek: 59 }
  const fileRow = (contract: Row, pricing: unknown) => buildInvoiceFileRow({ item: { id: 'i', amount_ex_vat: 95.5, vat_amount: 23.88, amount_inc_vat: 119.38 }, underlay: { pricing_snapshot: pricing }, contract, customer: { customer_type: 'private', full_name: 'Test Test' },
    invoice: { invoice_number: 'F-1' }, lines: [], billingMonth: '2027-03', now: new Date('2027-04-01T08:00:00Z'), paymentDays: 30, provider: 'nordfin' } as never).electricity?.contract

  it('the changed amount is shown and the rest is as before', () => {
    expect(contractWithPeriodPrice(spot, changed)).toEqual({ ...spot, monthly_fee_sek: 59 })
    expect(contractWithPeriodPrice(spot, { ...changed, monthly_fee_sek: undefined, spot_markup_ore_per_kwh: 9, price_components_snapshot: [part('monthly_fee', 'sek_month', 39), part('spot_markup', 'ore_per_kwh', 9)] }))
      .toEqual({ ...spot, spot_markup_ore_per_kwh: 9 })
    // A version whose contract type is only its pricing model, or not stated, keeps the contract's type.
    expect(contractWithPeriodPrice(spot, { ...changed, contract_type: undefined })).toEqual({ ...spot, monthly_fee_sek: 59 })
    // An older markup column never stands beside the new markup.
    expect(contractWithPeriodPrice({ ...spot, spot_markup_ore_per_kwh: null, markup_ore_per_kwh: 5 }, { ...changed, spot_markup_ore_per_kwh: 5 }))
      .toMatchObject({ spot_markup_ore_per_kwh: 5, markup_ore_per_kwh: null, monthly_fee_sek: 59 })
  })
  it('after a renewal the renewal\'s other amounts are shown, not the signed ones', () => {
    const after = { ...changed, after_binding_price: true, contract_type: 'variable_monthly', monthly_fee_sek: 45, spot_markup_ore_per_kwh: 7,
      price_components_snapshot: [part('monthly_fee', 'sek_month', 45), part('spot_markup', 'ore_per_kwh', 7)] }
    expect(contractWithPeriodPrice(signed, after)).toEqual({ ...signed, contract_type: 'variable_monthly', fixed_price_ore_per_kwh: null, monthly_fee_sek: 45, spot_markup_ore_per_kwh: 7 })
    // A continued old price: the fee stands only as a component.
    expect(contractWithPeriodPrice(signed, { ...after, contract_type: 'fixed', monthly_fee_sek: undefined, spot_markup_ore_per_kwh: undefined, fixed_price_ore_per_kwh: 70,
      base_price_components_snapshot: [{ source_type: 'fixed', fixed_price_sek_per_kwh: 0.7 }], price_components_snapshot: [part('monthly_fee', 'sek_month', 49)] })).toEqual({ ...signed, fixed_price_ore_per_kwh: 70 })
  })
  it('the invoice file and Nordfin row carry it', () => {
    expect(fileRow(spot, changed)).toMatchObject({ type: 'spot', monthly_fee_sek: 59, spot_markup_ore_per_kwh: 5 })
  })
  it('My pages show it from its first day, also over a price that continued the same day', async () => {
    const version = (snapshot: Row) => ({ contract_id: 'k1', company_id: 'A', source: snapshot.source, snapshot_json: snapshot })
    io.tables.contract_price_snapshots = [version(changed), version({ ...continued, effective_on: '2027-03-01', contract_type: 'spot' })]
    expect((await withCurrentRenewalPrice('A', [spot], new Date('2027-02-28T10:00:00Z')))[0]).toEqual(spot)
    expect((await withCurrentRenewalPrice('A', [spot], new Date('2027-03-01T10:00:00Z')))[0]).toEqual({ ...spot, monthly_fee_sek: 59 })
  })
  it('a version without its own registration changes nothing', () => {
    expect(contractWithPeriodPrice(spot, { ...changed, terms_change_price_id: null })).toBe(spot)
  })
})

describe('My pages', () => {
  const version = (snapshot: Row, company = 'A') => ({ contract_id: 'k1', company_id: company, source: snapshot.source, snapshot_json: snapshot })
  const price = async (day: string, company = 'A') => (await withCurrentRenewalPrice(company, [signed], new Date(`${day}T10:00:00Z`)))[0].fixed_price_ore_per_kwh
  it('show the new price from its first day in Swedish time', async () => {
    io.tables.contract_price_snapshots = [version(renewed)]
    expect(await price('2026-12-31')).toBe(60)
    expect(await price('2027-01-01')).toBe(95.5)
    expect((await withCurrentRenewalPrice('A', [signed], new Date('2026-12-31T23:30:00Z')))[0].fixed_price_ore_per_kwh).toBe(95.5)
    expect(await price('2027-01-01', 'B')).toBe(60)
  })
  it('show the later of two renewals, and the old price where it continued', async () => {
    io.tables.contract_price_snapshots = [version({ ...renewed, effective_on: '2028-01-01', fixed_price_ore_per_kwh: 80 }), version(renewed)]
    expect(await price('2027-06-01')).toBe(95.5)
    expect(await price('2028-06-01')).toBe(80)
    io.tables.contract_price_snapshots = [version(continued), version(renewed)]
    expect(await price('2027-06-01')).toBe(60)
  })
  it('read nothing without contracts', async () => {
    expect(await withCurrentRenewalPrice('A', [])).toEqual([])
    expect(io.reads).toEqual([])
  })
})
