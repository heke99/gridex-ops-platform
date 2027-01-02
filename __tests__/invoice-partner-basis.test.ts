import { XMLParser, XMLValidator } from 'fast-xml-parser'
import { read, utils } from 'xlsx'
import { expect, it, vi } from 'vitest'
import { buildInvoiceFileRow, renderInvoiceFile } from '@/lib/billing/invoiceFileExport'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import type { CapwayConnectionConfig } from '@/lib/integrations/billing/capway/types'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({ approval: () => ({}) }))

const config: CapwayConnectionConfig = {
  companyId: 'company-test', environment: 'test', provider: 'capway_aptic', baseUrl: 'http://127.0.0.1',
  authMode: 'apikey', defaultPreferredChannel: 'Email', defaultPaymentProductCode: 'INVOICE',
  defaultPaymentCode: null, defaultPrintCode: null, defaultFormCode: null, defaultService: 'test',
  defaultFinancingMode: 'invoice_service',
}
const now = new Date('2026-11-01T10:00:00Z')
const cases = [
  ['normalized_metering_values', 'MEASURED', null, 100, 'Uppmätt förbrukning'],
  ['consumption_estimate', 'ESTIMATED', null, 120, 'Uppskattad förbrukning'],
  ['normalized_metering_values+consumption_estimate', 'MEASURED_WITH_ESTIMATE', null, 120, 'Delvis uppskattad förbrukning'],
  ['consumption_estimate_reconciliation', 'RECONCILIATION', 'credit_preliminary', -120, 'Kredit av preliminär debitering'],
  ['consumption_estimate_reconciliation', 'RECONCILIATION', 'charge_final', 100, 'Slutlig debitering efter rättelse'],
] as const

function fixture(source: string, role: string | null, kwh: number) {
  const underlay = { price_area: 'SE3', source_system: source, settlement_type: kwh < 0 ? 'credit_invoice' : 'invoice',
    payload: role ? { reconciliation_role: role, reconciled_month: '2026-09', preliminary_kwh: 120, final_kwh: 100, difference_kwh: -20 } : {} }
  const customer = { id: 'prov', name: 'Provkund', customer_type: 'private' }
  const amounts = { amount_ex_vat: kwh, vat_amount: kwh / 4, amount_inc_vat: kwh * 1.25 }
  const lines = [{ description: 'Elhandel', quantity: kwh, unit: 'kWh', unit_price_ex_vat: 1, line_type: 'energy', vat_rate: 0.25, ...amounts }]
  const row = buildInvoiceFileRow({
    customer, underlay, lines, legacyItem: null, billingMonth: '2026-10', now, nordfinClientId: 'PROV',
    item: { id: 'test-94', total_kwh: kwh, ...amounts, period_start: '2026-10-01', period_end: '2026-11-01' },
    invoice: { invoice_number: 'P94', price_area_code: 'SE3' },
  })
  const file = { id: 'test-94', rows: [row], billing_month: '2026-10', created_at: now.toISOString(), rows_sha256: '0'.repeat(64) }
  const debt = buildCapwayInvoicePayload({ config, company: null, customer, underlay, pricingLines: lines,
    pricingRun: { id: 'price-94', billing_period_start: '2026-10-01', total_inc_vat: amounts.amount_inc_vat },
    invoiceDate: now.toISOString(), dueDate: '2026-11-21T10:00:00Z' }).debts[0]
  return { file, debt }
}

it.each(cases)('Nordfin och JSON visar %s / %s / %s med rätt tecken', (source, basis, role, kwh) => {
  const { file } = fixture(source, role, kwh)
  const xml = String(renderInvoiceFile(file, 'nordfin_xml').body)
  expect(XMLValidator.validate(xml)).toBe(true)
  const { Invoice, Electricity } = new XMLParser().parse(xml).Invoices.Inv
  expect(Invoice).toMatchObject({ AmountExclVat: kwh, InvoiceVATAmount: kwh / 4, InvoiceAmount: kwh * 1.25 })
  expect(Electricity).toMatchObject({ ConsumptionBasis: basis, InvoiceType: kwh < 0 ? 'CREDIT' : 'DEBIT' })
  if (role) expect(Electricity.Reconciliation).toMatchObject({ Role: role.toUpperCase(), ReconciledMonth: '2026-09',
    PreliminaryKwh: 120, FinalKwh: 100, DifferenceKwh: -20 })
  const json = JSON.parse(String(renderInvoiceFile(file, 'json').body)).invoices[0]
  expect(json.electricity.consumption_basis).toBe(basis.toLowerCase())
})

it.each(cases)('Capway och läsbara filer skiljer på %s / %s / %s', (source, basis, role, kwh, label) => {
  const { file, debt } = fixture(source, role, kwh)
  expect(debt).toMatchObject({ originalPrincipal: kwh, originalVat: kwh / 4, debtPrincipalType: kwh < 0 ? 2 : 1 })
  const csv = String(renderInvoiceFile(file, 'csv').body)
  const workbook = read(renderInvoiceFile(file, 'xlsx').body, { type: 'array' })
  const sheet = utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]])
  if (basis === 'MEASURED') {
    expect(debt.description).toBe('Elhandel 2026-10 · Elområde: SE3')
    expect(csv).not.toContain('Förbrukningsunderlag')
  } else {
    expect(debt.description).toContain(label)
    expect(csv).toContain(label)
    expect(sheet).toMatchObject([{ Förbrukningsunderlag: label }])
  }
  expect(String(renderInvoiceFile(file, 'csv', undefined, { legacyReplay: true }).body)).not.toContain('Förbrukningsunderlag')
})
