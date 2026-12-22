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
