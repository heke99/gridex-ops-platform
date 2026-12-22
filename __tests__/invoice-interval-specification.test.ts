// EIFS 2024:2 4 kap. 4 §: consumption, price and cost per hour or quarter-hour on Mina sidor, with a reference on the invoice
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ tables: {} as Record<string, Array<Record<string, unknown>>>, context: vi.fn(), detail: vi.fn(), rpc: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND') } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/customer-portal/db', () => ({ getCustomerPortalContext: io.context, getPortalInvoiceDetail: io.detail }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (company: string, table: string) => {
  let rows = (io.tables[table] ?? []).filter(row => row.company_id === company)
  const q = {
    eq: (column: string, value: unknown) => { rows = rows.filter(row => row[column] === value); return q },
    in: (column: string, values: unknown[]) => { rows = rows.filter(row => values.includes(row[column])); return q },
    order: () => q, limit: (count: number) => { rows = rows.slice(0, count); return q },
    range: (from: number, to: number) => { rows = rows.slice(from, to + 1); return q },
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
  }
  return q
} }))
import SpecificationPage from '@/app/(portal-detail)/portal/fakturor/[id]/specifikation/page'
import { GET } from '@/app/portal/fakturor/[id]/specifikation/csv/route'
import { readInvoiceIntervalSpecification } from '@/lib/billing/invoiceIntervalSpecification'
import { buildInvoiceLegalInformation } from '@/lib/billing/invoiceLegalInformation'

const id = (n: number) => `45000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [A, B, invoiceId, underlay, run, site, underlay2, run2, site2] = Array.from({ length: 9 }, (_, n) => id(n + 1))
const invoice = { id: invoiceId, invoice_number: 'F-1', billing_underlay_id: underlay, source_system: 'canonical_invoice_export', period_start: '2026-10-25', period_end: '2026-10-25' }
// 25 October 2026 has 25 hours: summer time ends.
const start = Date.parse('2026-10-24T22:00:00Z')
const evidence = (underlayId: string, runId: string) => Array.from({ length: 100 }, (_, index) => ({
  company_id: A, billing_underlay_id: underlayId, pricing_run_id: runId, resolution: 'quarter', consumption_kwh: 0.5, price_sek_per_kwh: index === 0 ? -0.1 : 0.8,
  metering_interval_start: new Date(start + index * 900_000).toISOString(), metering_interval_end: new Date(start + (index + 1) * 900_000).toISOString() }))

beforeEach(() => {
  vi.resetAllMocks()
  io.tables = {
    pricing_interval_evidence: [...evidence(underlay, run), ...evidence(underlay2, run2)],
    billing_underlays: [{ id: underlay, company_id: A, total_kwh: 50, customer_site_id: site }, { id: underlay2, company_id: A, total_kwh: 50, customer_site_id: site2 }],
    pricing_runs: [{ id: run, company_id: A, billing_underlay_id: underlay, status: 'locked' }, { id: run2, company_id: A, billing_underlay_id: underlay2, status: 'locked' }],
    pricing_preview_lines: [{ company_id: A, pricing_run_id: run, line_type: 'base_price', unit: 'kWh', vat_rate: 0.25, metadata: { source_type: 'spot', weight_percent: 100 } }, { company_id: A, pricing_run_id: run, line_type: 'base_price', unit: 'kWh', vat_rate: 0.25, metadata: { source_type: 'fixed', weight_percent: 0 } },
      { company_id: A, pricing_run_id: run, line_type: 'markup_ore_per_kwh', description: 'Påslag Kvart', unit: 'kWh', unit_price_ex_vat: 0.04, vat_rate: 0.25, metadata: {} },
      { company_id: A, pricing_run_id: run, line_type: 'elcertificate_fee', description: 'Elcertifikat', unit: 'kWh', unit_price_ex_vat: 0.02, vat_rate: 0.25, metadata: {} },
      { company_id: A, pricing_run_id: run, line_type: 'monthly_fee', description: 'Månadsavgift', unit: 'månad', unit_price_ex_vat: 39, vat_rate: 0.25, metadata: {} },
      { company_id: A, pricing_run_id: run2, line_type: 'base_price', unit: 'kWh', vat_rate: 0.25, metadata: { source_type: 'spot', weight_percent: 40 } }],
    customer_sites: [{ id: site, company_id: A, facility_id: '735999000000000001' }, { id: site2, company_id: A, facility_id: '735999000000000002' }],
  }
  io.context.mockResolvedValue({ companyId: A, customerIds: ['c'], customers: [] })
  io.detail.mockResolvedValue({ invoice })
})
const page = async (query: Row = {}) => renderToStaticMarkup(await SpecificationPage({ params: Promise.resolve({ id: invoiceId }), searchParams: Promise.resolve(query) }) as ReactElement)

it('sums every stored interval to the invoiced quantity, also on the 25-hour day', async () => {
  const result = (await readInvoiceIntervalSpecification(A, invoice))!
  expect(result).toMatchObject({ interval: 'quarter', sharePercent: 100, kwh: 50 })
  expect(result.days.map(day => [day.date, day.rows.length])).toEqual([['2026-10-25', 100]])
  expect(result.costSek).toBeCloseTo(99 * 0.4 - 0.05, 8)
  const html = await page()
  expect(html).toContain('Förbrukning, pris och kostnad per kvart')
  expect(html).toContain('02:00–02:15 sommartid')
  expect(html).toContain('02:00–02:15 normaltid')
  expect(html).toContain('-10')
})
it('gives the same rows as a file', async () => {
  const response = await GET(new Request('http://x/'), { params: Promise.resolve({ id: invoiceId }) })
  const lines = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer()).trimEnd().split('\r\n')
  expect(lines).toHaveLength(101)
  expect(lines[0].startsWith('\ufeffDatum;Tid')).toBe(true)
  expect(lines[0]).toContain('Pris inkl. påslag och moms (öre/kWh)')
  expect(lines[2]).toBe('2026-10-25;00:15–00:30;+02:00;0,5;100;7,5;107,5;0,5375')
})
it('shows a consumer the price with VAT and the markup per kWh, and a business the price without', async () => {
  const html = await page()
  expect(html).toContain('Påslag per kWh: 7,5 öre inkl. moms')
  expect(html).toContain('Rörliga kostnader: Elcertifikat: 2,5 öre/kWh')
  expect(html).toContain('Elpris inkl. moms (öre/kWh)')
  expect(html).toContain('107,5')
  // 39,55 kr electricity and 50 kWh at 6 öre, both with 25 % VAT.
  expect(html).toContain('53,19 kr inkl. påslag och moms')
  expect(html).not.toContain('exkl.')
  expect(html).not.toContain('Månadsavgift')
  io.detail.mockResolvedValue({ invoice: { ...invoice, metadata: { approval: { invoice_snapshot: { customer: { customer_type: 'business' } } } } } })
  const business = await page()
  expect(business).toContain('39,55 kr exkl. påslag och moms')
  expect(business).not.toContain('inkl.')
})
it('is not shown for another customer, another company, a facility outside the invoice or an incomplete quantity', async () => {
  const file = (query = '') => GET(new Request(`http://x/${query}`), { params: Promise.resolve({ id: invoiceId }) })
  expect((await file(`?anlaggning=${underlay2}`)).status).toBe(404)
  expect(await readInvoiceIntervalSpecification(B, invoice)).toBeNull()
  io.detail.mockResolvedValue({ invoice: null })
  expect((await file()).status).toBe(404)
  await expect(page()).rejects.toThrow('NOT_FOUND')
  io.detail.mockResolvedValue({ invoice })
  io.tables.billing_underlays[0].total_kwh = 51
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect((await file()).status).toBe(503)
  expect(await page()).toContain('kan inte visas just nu')
})
it('covers each facility of a consolidated invoice and states the share of a mixed price', async () => {
  io.rpc.mockResolvedValue({ data: { underlayIds: [underlay, underlay2] }, error: null })
  io.detail.mockResolvedValue({ invoice: { ...invoice, billing_underlay_id: null, source_system: 'invoice_group_v1' } })
  const html = await page({ anlaggning: underlay2 })
  expect(html).toContain('Anläggning 735999000000000001')
  expect(html).toContain('40 % av din förbrukning har pris per kvart')
})
it('is referred to on the invoice only when the price is set per hour or quarter-hour', () => {
  const lines = (priceInterval: 'hour' | 'quarter' | null) => buildInvoiceLegalInformation({
    contract: { name: 'Kvartspris', number: null, startsOn: null, endsOn: null, assigned: false }, facility: { facilityId: '1', gridAreaCode: 'STH', priceArea: 'SE3' },
    period: { start: null, end: null, kwh: 1 }, previousYearKwh: null, actualConsumption: true, priceInterval, invoiceDate: '2026-12-22', customerKind: 'consumer', annualConsumptionKwh: null,
    company: { legalName: 'Testel AB', slug: 'testel', phone: '1', email: 'a@example.test', serviceHours: null, otherServices: 'Inga', compensationTerms: 'Se villkor', averageConsumerKwhPerYear: null, averageBusinessKwhPerYear: null, averageUserBasis: null },
    energyMix: [], salesYears: [], baseUrl: 'https://example.test',
  }).lines
  expect(lines('quarter').find(line => line.label === 'Specifikation per kvart')?.text).toContain('Mina sidor')
  expect(lines(null).some(line => line.label.startsWith('Specifikation'))).toBe(false)
})
