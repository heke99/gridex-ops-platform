import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({
  approval: (metadata: unknown) => ((metadata as { approval?: { status?: string } } | null)?.approval ?? {}),
  assertItemStillReady: vi.fn(),
  loadItemContext: vi.fn(),
  updateLegacyProjection: vi.fn(),
}))

import { buildInvoiceFileRow, invoiceDates, renderInvoiceFile, rowsSha256, type InvoiceFileRow } from '@/lib/billing/invoiceFileExport'

const now = new Date('2026-10-02T10:00:00Z')

const baseRow = buildInvoiceFileRow({
  item: { id: '11111111-2222-3333-4444-555555555555', period_start: '2026-09-01', period_end: '2026-10-01', total_kwh: '412.5', amount_ex_vat: '800', vat_amount: '200', amount_inc_vat: '1000', currency: 'SEK' },
  invoice: { invoice_number: null, price_area_code: 'SE3' },
  customer: { customer_number: 'K-1', name: 'Syntetisk Kund', customer_type: 'private', personal_number: '19121212-1212' },
  underlay: { price_area: 'SE3' },
  lines: [{ description: 'Elenergi', quantity: 412.5, unit: 'kWh', unit_price_ex_vat: 1.5, amount_ex_vat: 618.75 }, { description: '' }],
  legacyItem: { invoice_address_snapshot: { recipient: 'Syntetisk Kund', email: 'faktura@example.test', street: 'Gatan 1', postal_code: '11122', city: 'Stockholm', country: 'SE' } },
  billingMonth: '2026-09',
  now,
})

function row(overrides: Partial<InvoiceFileRow> = {}): InvoiceFileRow {
  return { ...baseRow, ...overrides }
}

describe('invoice file export', () => {
  it('refuses a self-billed production invoice in the customer invoice file, and still takes an ordinary credit (PROD-302)', () => {
    const build = (underlay: Record<string, unknown>) => buildInvoiceFileRow({
      item: { id: '11111111-2222-3333-4444-555555555555', total_kwh: 100, amount_ex_vat: -80, vat_amount: 0, amount_inc_vat: -80, currency: 'SEK' },
      invoice: { invoice_number: 'P-7' }, customer: { customer_number: 'K-1', name: 'Syntetisk Kund', customer_type: 'private' }, underlay, lines: [], legacyItem: null, billingMonth: '2026-09', now,
    })
    expect(() => build({ energy_direction: 'production', settlement_type: 'self_billing' })).toThrow(/P-7 är en självfaktura/)
    expect(build({ energy_direction: 'production', settlement_type: 'credit_invoice' }).electricity?.invoice_type).toBe('credit')
  })
  it('builds one row per invoice from the invoice, customer card and delivery snapshot', () => {
    const r = row()
    // OPS-1811-11: an unnumbered invoice gets no file-local reserve number.
    expect(r.invoice_number).toBeNull()
    expect(r.identity_number).toBe('19121212-1212')
    expect(r.email).toBe('faktura@example.test')
    expect(r.amount_inc_vat).toBe(1000)
    expect(r.kwh).toBe(412.5)
    expect(r.lines).toHaveLength(1)
    expect(r.invoice_date).toBe('2026-10-02')
    // Private customer: 20 days lands on the 22nd, so the due date moves to the 28th (owner decision 2026-12-03).
    expect(r.due_date).toBe('2026-10-28')
  })

  it('counts the term from the file date: business gets the agreed days, consumers no earlier than the 28th', () => {
    const build = (customer: Record<string, unknown>, paymentDays: number, at: string) => buildInvoiceFileRow({
      item: { id: '11111111-2222-3333-4444-555555555555', amount_inc_vat: 1 }, invoice: {}, customer, underlay: {}, lines: [],
      legacyItem: null, billingMonth: '2027-01', now: new Date(at), paymentDays })
    expect(build({ customer_type: 'business', org_number: '556677-8899' }, 30, '2027-01-15T10:00:00Z').due_date).toBe('2027-02-14')
    expect(build({ customer_type: 'private' }, 20, '2027-01-15T10:00:00Z').due_date).toBe('2027-02-28')
    expect(build({ customer_type: 'private' }, 20, '2027-02-09T10:00:00Z').due_date).toBe('2027-03-28')
    expect(build({}, 20, '2027-01-09T10:00:00Z').due_date).toBe('2027-01-29')
    // A later send never shortens the period: the same draft sent ten days later falls due ten days later.
    expect(build({ customer_type: 'business' }, 30, '2027-01-25T10:00:00Z').due_date).toBe('2027-02-24')
  })

  it('uses the organisation number for business customers', () => {
    const business = buildInvoiceFileRow({
      item: { id: '11111111-2222-3333-4444-555555555555', amount_inc_vat: 1 },
      invoice: {},
      customer: { customer_type: 'business', org_number: '556677-8899', personal_number: '19121212-1212', company_name: 'AB Test' },
      underlay: {},
      lines: [],
      legacyItem: null,
      billingMonth: '2026-09',
      now,
    })
    expect(business.identity_number).toBe('556677-8899')
    expect(business.customer_name).toBe('AB Test')
  })

  it.each([
    { type: 'variable', months: 0, expectedEnd: null, expectedRemaining: null },
    { type: 'spot_hourly', months: null, expectedEnd: null, expectedRemaining: null },
    { type: 'variable', months: 6, expectedEnd: '2027-01-31', expectedRemaining: 3 },
    // OPS-1811B-17: the contract end (ends_at) is the delivery end, never the binding end.
    { type: 'fixed', months: null, expectedEnd: null, expectedRemaining: null },
    { type: 'fixed', months: 0, expectedEnd: null, expectedRemaining: null },
    { type: 'fixed', months: 12, expectedEnd: '2027-07-31', expectedRemaining: 9 },
  ])('keeps delivery end separate from binding for $type with $months binding months', ({
    type, months, expectedEnd, expectedRemaining,
  }) => {
    const exported = buildInvoiceFileRow({
      item: { id: '11111111-2222-3333-4444-555555555555', amount_inc_vat: 1 },
      invoice: {},
      customer: {},
      underlay: {},
      lines: [],
      legacyItem: null,
      billingMonth: '2026-09',
      now,
      contract: {
        contract_type: type,
        actual_start_date: '2026-07-31',
        binding_months: months,
        ends_at: '2027-02-28',
        notice_months: 1,
      },
    })
    expect(exported.electricity?.contract).toMatchObject({
      type, binding_months: months, binding_end_date: expectedEnd,
      binding_months_remaining: expectedRemaining, notice_months: 1,
    })
  })

  // finding: OPS-1811B-17
  it('leaves the binding end unknown when the start is unknown, even with a contract end', () => {
    const exported = buildInvoiceFileRow({
      item: { id: '11111111-2222-3333-4444-555555555555', amount_inc_vat: 1 },
      invoice: {}, customer: {}, underlay: {}, lines: [], legacyItem: null, billingMonth: '2026-09', now,
      contract: { contract_type: 'fixed', binding_months: 12, ends_at: '2027-02-28' },
    })
    expect(exported.electricity?.contract).toMatchObject({ start_date: null, binding_months: 12,
      binding_end_date: null, binding_months_remaining: null })
  })

  // finding: OPS-1811B-19
  it.each([
    [{ actual_start_at: '2026-08-01' }, '2026-08-01', '2027-02-01'],
    [{ confirmed_start_at: '2026-08-15' }, '2026-08-15', '2027-02-15'],
    [{ actual_start_date: '2026-08-03', actual_start_at: '2026-08-01' }, '2026-08-03', '2027-02-03'],
  ])('binds the file contract to the shared start resolver %j, not the planned start', (dates, start, end) => {
    const exported = buildInvoiceFileRow({
      item: { id: '11111111-2222-3333-4444-555555555555', amount_inc_vat: 1 },
      invoice: {}, customer: {}, underlay: {}, lines: [], legacyItem: null, billingMonth: '2026-09', now,
      contract: { contract_type: 'fixed', starts_at: '2026-07-01', binding_months: 6, ...dates },
    })
    expect(exported.electricity?.contract).toMatchObject({ start_date: start, binding_end_date: end })
  })

  it('renders identical CSV for the same rows (re-download gives the same file)', () => {
    const file = { id: 'aaaaaaaa-0000-0000-0000-000000000000', billing_month: '2026-09', rows: [row()], rows_sha256: rowsSha256([row()]), created_at: '2026-10-02T10:00:00Z' }
    const a = renderInvoiceFile(file, 'csv')
    const b = renderInvoiceFile(file, 'csv')
    expect(a.body).toBe(b.body)
    expect(a.fileName).toBe('fakturor-2026-09-aaaaaaaa.csv')
    expect(String(a.body).startsWith('﻿Fakturanummer;')).toBe(true)
    expect(rowsSha256([row()])).toBe(rowsSha256([row()]))
  })

  it('neutralises spreadsheet formulas and quotes separators in customer text', () => {
    const file = { id: 'aaaaaaaa-0000-0000-0000-000000000000', billing_month: '2026-09', rows: [row({ customer_name: '=HYPERLINK("x")', reference: 'a;b' })], rows_sha256: 'x', created_at: 'x' }
    const body = String(renderInvoiceFile(file, 'csv').body)
    expect(body).toContain(`"'=HYPERLINK(""x"")"`)
    expect(body).toContain('"a;b"')
  })

  it('renders JSON with a format version and the stored rows, and an xlsx workbook', () => {
    const file = { id: 'aaaaaaaa-0000-0000-0000-000000000000', billing_month: '2026-09', rows: [row()], rows_sha256: 'abc', created_at: 'x' }
    const json = JSON.parse(String(renderInvoiceFile(file, 'json').body))
    expect(json.format).toBe('gridex_invoice_file_v1')
    expect(json.invoices[0].invoice_export_item_id).toBe('11111111-2222-3333-4444-555555555555')
    const xlsx = renderInvoiceFile(file, 'xlsx')
    expect(xlsx.body).toBeInstanceOf(Uint8Array)
  })

  it('gives a fixed 20-day payment term', () => {
    expect(invoiceDates(new Date('2026-12-20T12:00:00Z'))).toEqual({ invoiceDate: '2026-12-20', dueDate: '2027-01-09' })
  })

  it.each([
    ['2026-03-15T22:30:00Z', '2026-03-15', '2026-04-04'],
    ['2026-10-15T22:30:00Z', '2026-10-16', '2026-11-05'],
  ])('keeps a 20-day Stockholm payment term across a clock change from %s', (instant, invoiceDate, dueDate) => {
    expect(invoiceDates(new Date(instant))).toEqual({ invoiceDate, dueDate })
  })
})

describe('dispatch hardening (source contract)', () => {
  const root = resolve(__dirname, '..')
  const dispatch = readFileSync(resolve(root, 'lib/billing/invoiceApprovedDispatch.ts'), 'utf8')
  const testCenter = readFileSync(resolve(root, 'lib/billing/invoiceTestCenterDispatch.ts'), 'utf8')

  it('one misconfigured tenant cannot stop the retry batch', () => {
    const retry = dispatch.slice(dispatch.indexOf('export async function processDueApprovedInvoiceRetries'))
    expect(retry).toContain('try {')
    expect(retry).toContain('parkConfigurationError(companyId, itemId, error)')
    expect(dispatch).toContain("status: 'configuration_error'")
  })

  it('a file provider is never sent through the API', () => {
    expect(dispatch).toContain("if (selected.provider !== 'capway_aptic') throw new InvoiceProviderConfigError('invoice_provider_file_export'")
    expect(dispatch).toMatch(/if \(approveOnly\) \{[\s\S]*?\n {8}continue\n {6}\}\n {6}const result = await sendApprovedItem/)
  })

  it('the test center checks the tenant selection before approving anything', () => {
    const check = testCenter.indexOf('await assertTenantSelectsCapwayTest(companyId)')
    expect(check).toBeGreaterThan(-1)
    expect(testCenter).toContain("text(row.billing_provider_environment) !== 'test'")
  })
})

// finding: OPS-1811-11
describe('OPS-1811-11 the file never invents an invoice number', () => {
  const input = (provider: 'file_export' | 'nordfin', invoice: Record<string, unknown>) => ({
    item: { id: '11111111-2222-3333-4444-555555555555', amount_inc_vat: 1 }, invoice, customer: {}, underlay: {}, lines: [],
    legacyItem: null, billingMonth: '2026-09', now, provider, nordfinClientId: '48',
  })
  it('uses the stored persistent reference for a neutral file without a GX fallback number', () => {
    const row = buildInvoiceFileRow(input('file_export', { invoice_reference: 'INV-REF-1' }))
    expect(row.invoice_number).toBeNull()
    expect(row.invoice_reference).toBe('INV-REF-1')
  })
  it('refuses a neutral file row without a stored reference', () => {
    expect(() => buildInvoiceFileRow(input('file_export', {}))).toThrow()
  })
  it('refuses a Nordfin row without a stored invoice number', () => {
    expect(() => buildInvoiceFileRow(input('nordfin', {}))).toThrow(/fakturanummer/)
  })
})
