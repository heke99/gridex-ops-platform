// r4456: PB.07, PF.01, PF.07, PF.09, PF.15, PF.17
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({ approval: () => ({}), assertItemStillReady: vi.fn(), loadItemContext: vi.fn(), updateLegacyProjection: vi.fn() }))
import { invoiceFileProduction, renderInvoiceFile, rowsSha256, type InvoiceFileRow } from '@/lib/billing/invoiceFileExport'
import { renderNordfinInvoiceXml } from '@/lib/billing/nordfinInvoiceXml'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import type { CapwayConnectionConfig } from '@/lib/integrations/billing/capway/types'
import { productionInvoiceLines, productionInvoiceSummary } from '@/lib/production/invoiceSection'
import type { ProductionOffset } from '@/lib/production/invoiceOffset'
import { productionOffset } from './helpers/productionOffset'

const electricity = [
  { id: 'el-1', description: 'Elförbrukning', quantity: 1000, unit: 'kWh', unit_price_ex_vat: 0.76, amount_ex_vat: 760, vat_rate: 0.25, vat_amount: 190, amount_inc_vat: 950, line_type: 'energy' },
  { id: 'el-2', description: 'Månadsavgift', quantity: 1, unit: 'st', unit_price_ex_vat: 40, amount_ex_vat: 40, vat_rate: 0.25, vat_amount: 10, amount_inc_vat: 50, line_type: 'fixed_monthly_fee' },
]
const row = (offset?: ProductionOffset, values: Partial<InvoiceFileRow> = {}): InvoiceFileRow => ({
  invoice_export_item_id: '39000000-0000-4000-8000-000000001101', invoice_number: '100001', customer_number: 'K-1', customer_name: 'Anna Testsson', customer_type: 'private', identity_number: null,
  recipient: null, email: 'kund@example.com', delivery_method: 'email', reference: null, street: 'Testvägen 1', postal_code: '111 11', city: 'Teststad', country: 'SE', billing_month: '2026-11', period_start: '2026-11-01', period_end: '2026-12-01',
  price_area: 'SE3', kwh: 1000, amount_ex_vat: 800, vat_amount: 200, amount_inc_vat: 1000, currency: 'SEK', invoice_date: '2026-12-01', due_date: '2026-12-28', nordfin_client_id: '48',
  lines: electricity.map(({ id: _id, ...line }) => line), electricity: null, ...(offset ? { production: invoiceFileProduction(offset) } : {}), ...values })
const file = (rows: InvoiceFileRow[]) => ({ id: '39000000-0000-4000-8000-000000000777', billing_month: '2026-11', rows, rows_sha256: rowsSha256(rows), created_at: '2026-12-01T08:00:00.000Z' })
const config: CapwayConnectionConfig = { companyId: 'exempelbolag', environment: 'test', provider: 'capway_aptic', baseUrl: 'http://127.0.0.1', authMode: 'apikey', defaultPreferredChannel: 'Email', defaultPaymentProductCode: 'INVOICE', defaultPaymentCode: null, defaultPrintCode: null, defaultFormCode: null, defaultService: 'exempel', defaultFinancingMode: 'invoice_service' }
const capway = (offset?: ProductionOffset, lines: Record<string, unknown>[] = electricity, total = 1000) => buildCapwayInvoicePayload({ config, company: { name: 'Exempel Elhandel AB', org_number: '000000-0000' },
  customer: { id: 'kund-1', customer_number: 'K-1', name: 'Anna Testsson', email: 'kund@example.com' }, underlay: { price_area: 'SE3' }, pricingRun: { id: 'exempel-1', total_inc_vat: total, billing_period_start: '2026-11-01' },
  pricingLines: lines, invoiceDate: '2026-12-01T00:00:00.000Z', dueDate: '2026-12-28T00:00:00.000Z', paymentConditionDays: 27, ...(offset ? { productionOffset: offset } : {}) })
const tag = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))].map(m => m[1])
const cents = (values: string[]) => values.reduce((sum, v) => sum + Math.round(Number(v) * 100), 0)

/** Exempelfilen är det som koden skriver. Kör med UPDATE_EXAMPLES=1 när formatet ändras. */
function example(name: string, body: string) {
  const path = `docs/billing/${name}`
  if (process.env.UPDATE_EXAMPLES === '1') writeFileSync(path, body)
  expect(existsSync(path) && readFileSync(path, 'utf8')).toBe(body)
}

// Kontrollsummor från koden före avdraget (steg 0).
const BEFORE = {
  capway: '71caf1ab16a6408511c92f55c6ea63e28a6af9a7cf13704bff11c4677f351735', credit: '4be3bcc01e8677183ab79ae8d057a9230f0b6d55e61ab455cc319bdc103fdfdb',
  csv: 'da2221f0100afd1e3eeadc7bbe0106a57237467527b3ddff6b5181b72f0f8efb', json: 'fd0a91de9acb7a0f2cddc7c5044076d7eecaf232f20ccba2d4bb1e910ba3b4ac',
  neutral: '82fd0ff611a6729cb18ffedd28e0b8c65059d0b61164e1852c3da27418481066', nordfin: '76dd7447a59b3bd421b352aa7b49e8e87863dad6e2551ee19af541729c2a4982',
}
const cases: Array<[string, ProductionOffset, { ex: number; vat: number; pay: number }]> = [
  ['undantagen från moms', productionOffset(), { ex: 720, vat: 200, pay: 920 }],
  ['momspliktig', productionOffset({ taxable: true }), { ex: 720, vat: 180, pay: 900 }],
  ['med avgift och sparat belopp', productionOffset({ fee: true, carryInOre: 1000 }), { ex: 730, vat: 205, pay: 935 }],
]
describe.each(cases)('the deduction for a customer: %s', (_name, offset, expected) => {
  it('is an ordinary row in the Nordfin file, and every sum equals the rows', () => {
    const xml = renderNordfinInvoiceXml([row(offset)])
    expect([tag(xml, 'InvoiceAmount'), tag(xml, 'RemainingAmount'), tag(xml, 'AmountExclVat'), tag(xml, 'InvoiceVATAmount')].flat().map(Number)).toEqual([expected.pay, expected.pay, expected.ex, expected.vat])
    const rows = xml.split('<InvoiceSpecification>')[1]
    expect(cents(tag(rows, 'Total'))).toBe(expected.pay * 100); expect(cents(tag(rows, 'Amount'))).toBe(expected.ex * 100)
    expect(tag(rows, 'LineType').slice(0, 3)).toEqual(['energy', 'fixed_monthly_fee', 'energy_correction'])
    expect(tag(rows, 'Quantity')[2]).toBe('-100'); expect(tag(rows, 'Description')[2]).toContain('Produktion')
    // Elens rader är desamma som utan produktion.
    expect(rows.startsWith(renderNordfinInvoiceXml([row()]).split('<InvoiceSpecification>')[1].split('    </InvoiceSpecification>')[0])).toBe(true)
  })
  it('is an ordinary debt row to Capway, and every sum equals the rows', () => {
    const debt = capway(offset).debts[0], rows = debt.debtRows!
    expect(debt).toMatchObject({ debtPrincipalType: 1, originalPrincipal: expected.ex, remainingPrincipal: expected.ex, originalVat: expected.vat, remainingVat: expected.vat, rounding: 0 })
    expect(rows.reduce((sum, r) => sum + Math.round(r.rowPrincipalAmount! * 100) + Math.round(r.vatAmount! * 100), 0)).toBe(expected.pay * 100)
    expect(rows.slice(0, 2)).toEqual(capway().debts[0].debtRows)
    expect(rows[2]).toMatchObject({ itemReference: 'energy_correction', itemCount: -100, rowPrincipalAmount: -80, vatCode: offset.section.parts[0].groups[0].vatPercent ? 'SE25' : 'SE0', includingVAT: false })
  })
  it('has its own columns in the CSV and Excel files, and the electricity amounts are unchanged', () => {
    const body = String(renderInvoiceFile(file([row(offset), row()]), 'csv').body), [head, first, second] = body.replace('﻿', '').split('\r\n').map(l => l.split(';'))
    const cell = (cells: string[], name: string) => cells[head.indexOf(name)]
    expect([cell(first, 'Belopp inkl moms'), cell(first, 'Moms'), cell(first, 'Att betala'), cell(first, 'Självfakturanummer')]).toEqual(['1000', '200', String(expected.pay), 'P-001-1'])
    expect([cell(second, 'Produktion'), cell(second, 'Att betala')]).toEqual(['', '1000'])
    expect(renderInvoiceFile(file([row(offset)]), 'xlsx').body).toBeTruthy()
  })
})

it('writes exactly the same files as before for invoices without production', () => {
  const hash = (body: string | Uint8Array) => createHash('sha256').update(body).digest('hex')
  const f = file([row(), row(undefined, { invoice_number: '100002', email: null, delivery_method: 'paper' })])
  // The JSON file carries the stored row as it is; its frozen hash was taken with the end date 2026-11-30.
  const stored = file(f.rows.map((r) => ({ ...r, period_end: '2026-11-30' })))
  expect({ csv: hash(renderInvoiceFile(f, 'csv').body), neutral: hash(renderInvoiceFile(f, 'csv', 'gridex_neutral_invoice_file_bytes_v2').body), json: hash(renderInvoiceFile(stored, 'json').body), nordfin: hash(renderInvoiceFile(f, 'nordfin_xml').body),
    capway: hash(JSON.stringify(capway())), credit: hash(JSON.stringify(capway(undefined, [{ ...electricity[0], quantity: -1000, amount_ex_vat: -760, vat_amount: -190, amount_inc_vat: -950 }], -950))) }).toEqual(BEFORE)
})

it("uses only what the partners' own material has", () => {
  const offset = productionOffset({ fee: true, carryInOre: 1000 }), names = (xml: string) => new Set([...xml.matchAll(/<([A-Za-z]+)[ />]/g)].map(m => m[1]))
  const sample = readFileSync('docs/billing/nordfin-exempelfil.xml', 'utf8'), known = names(sample), types = new Set(tag(sample, 'LineType'))
  const xml = renderNordfinInvoiceXml([row(offset)]), added = xml.split('<InvoiceSpecification>')[1].split('<InvoiceRowsSpecification>').slice(3)
  expect([...names(xml)].filter(name => !known.has(name))).toEqual([])
  expect(added).toHaveLength(3)
  for (const text of added) { expect(types).toContain(tag(text, 'LineType')[0]); for (const field of ['Quantity', 'Unit', 'UnitPrice']) expect(tag(text, field)[0]).toBeTruthy() }
  // Huvudet är radernas summa, som i exempelfilens båda fakturor.
  for (const invoice of [...sample.split('<Inv>').slice(1), xml]) {
    const [head, rows] = invoice.split('<InvoiceSpecification>')
    expect([cents(tag(head, 'AmountExclVat')), cents(tag(head, 'InvoiceAmount'))]).toEqual([cents(tag(rows, 'Amount')), cents(tag(rows, 'Total'))])
  }
  const fields = (o?: ProductionOffset) => { const debt = capway(o).debts[0]; return [Object.keys(debt), Object.keys(debt.debtRows![0]), debt.extraFields!.map(f => f.name)] }
  expect(fields(offset)).toEqual(fields()); expect(Object.keys(capway(offset).debts[0].debtRows!.at(-1)!)).toEqual(Object.keys(capway().debts[0].debtRows![0]))
})

describe('nothing to pay', () => {
  const zero = productionOffset({ electricityOre: 4000 })
  it('never reaches a partner', () => {
    expect(() => renderNordfinInvoiceXml([row(zero)])).toThrow('nordfin_nothing_to_pay')
    expect(() => capway(zero)).toThrow('inget att betala')
  })
  it('is in the company file with the saved surplus, amount to pay 0 and no due date', () => {
    const [head, cells] = String(renderInvoiceFile(file([row(zero, { amount_ex_vat: 32, vat_amount: 8, amount_inc_vat: 40 })]), 'csv').body).replace('﻿', '').split('\r\n').map(l => l.split(';'))
    expect(['Belopp inkl moms', 'Produktion', 'Sparat till nästa faktura', 'Att betala', 'Förfallodatum'].map(name => cells[head.indexOf(name)])).toEqual(['40', '-80', '40', '0', ''])
  })
  it('says that nothing is to be paid', () => {
    expect(productionInvoiceSummary(zero)).toMatchObject({ settled: true, toPayText: 'Att betala: 0,00 kr. Fakturan är reglerad med din elproduktion. Du behöver inte betala något.' })
    expect(productionInvoiceSummary(productionOffset())).toMatchObject({ settled: false, toPayText: 'Att betala: 920,00 kr' })
  })
})

it('still asks for money when the deduction is larger than the electricity before VAT', () => {
  const debt = capway(productionOffset({ electricityOre: 9000 }), [{ ...electricity[0], amount_ex_vat: 72, vat_amount: 18, amount_inc_vat: 90 }], 90).debts[0]
  expect(debt).toMatchObject({ debtPrincipalType: 1, originalPrincipal: -8, originalVat: 18 })
})
it('refuses a deduction that is not approved or has been given back, and sums that do not match', () => {
  expect(() => invoiceFileProduction({ ...productionOffset(), frozenAt: null })).toThrow()
  expect(() => capway({ ...productionOffset(), reversedAt: '2026-12-02T00:00:00Z' })).toThrow('inte är godkänt')
  expect(() => productionInvoiceLines({ ...productionOffset(), appliedOre: '7999' })).toThrow('production_invoice_section_invalid')
  expect(() => capway({ ...productionOffset(), electricityOre: '99900', amountToPayOre: '91900' })).toThrow('summan stämmer inte')
})
it('shows the document facts for self-billing, and none of its words for a deduction only', () => {
  const text = (o: ProductionOffset) => JSON.stringify(productionInvoiceSummary(o))
  for (const fact of ['Självfakturering P-001-1', 'Säljare: Anna Testsson', 'Köpare: Exempel Elhandel AB', '735999100000000011', '100 kWh à 80 öre/kWh', 'Säljaren är undantagen från moms', 'Invänd senast 2026-12-11']) expect(text(productionOffset())).toContain(fact)
  const only = text(productionOffset({ form: 'deduction_only' }))
  expect(only).not.toMatch(/självfaktur/i); expect(only).toContain('100 kWh à 80 öre/kWh'); expect(only).toContain('Säljaren är undantagen från moms')
})
it('never tells the customer to send an own invoice', () => {
  const notice = { code: 'hold_own_invoice', periodMonth: '2026-01', kwh: '100' }
  const text = JSON.stringify(productionInvoiceSummary({ ...productionOffset(), notices: [notice] } as ProductionOffset))
  expect(text).toContain('Ersättningen är inte avräknad'); expect(text).not.toMatch(/egen faktura/)
})
it('shows a payout beside the invoice as its own row', () => {
  expect(productionInvoiceLines(productionOffset({ mode: 'pay_out' })).map(l => [l.line_type, l.description.split(' ')[0], l.amount_inc_vat])).toEqual([['production', 'Produktion', -80], ['production_balance', 'Ersättning', 80]])
})
it('matches the example files that the company can show its partner', () => {
  example('nordfin-exempelfil-produktion.xml', renderNordfinInvoiceXml([row(productionOffset({ fee: true })), row(productionOffset({ taxable: true }), { invoice_number: '100002' })]))
  example('capway-exempel-produktion.json', `${JSON.stringify([capway(productionOffset({ fee: true })), capway(productionOffset({ taxable: true }))], null, 2)}\n`)
})
