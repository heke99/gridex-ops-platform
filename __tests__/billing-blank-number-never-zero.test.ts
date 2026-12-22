// Blank amounts, quantities and VAT rates in billing are missing values, never 0 (AVT-048).
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: vi.fn() } }))
import { readInvoiceCreditTotalsV2 } from '@/lib/billing/invoiceCreditDeduction'
import { orePerKwh } from '@/lib/billing/consumerPriceDisplay'
import { readInvoiceCreditTotals } from '@/lib/customer-portal/invoiceCreditTotals'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'

const invoice = '44000000-0000-4000-8000-000000000001', company = '44000000-0000-4000-8000-000000000002'
beforeEach(() => vi.resetAllMocks())

it('leaves out credit totals that are blank', async () => {
  io.rpc.mockResolvedValue({ error: null, data: [{ invoice_id: invoice, credited_amount_inc_vat: ' ', remaining_amount_inc_vat: ' ', credit_deducted_inc_vat: ' ', amount_to_pay_inc_vat: ' ', deducted_credit_notes: [] }] })
  expect((await readInvoiceCreditTotals(company, [invoice]))?.has(invoice)).toBe(false)
  expect((await readInvoiceCreditTotalsV2(company, [invoice]))?.get(invoice)?.amount_to_pay ?? null).toBeNull()
})
it('shows no price per kWh for a blank unit price', () => {
  expect(orePerKwh({ unit: 'kWh', unit_price: '  ' }, 'SEK')).toBeNull()
  expect(orePerKwh({ unit: 'kWh', unit_price: 0 }, 'SEK')).toBe('0 öre/kWh')
})

const line = { id: 'rad', description: 'Spotpris', line_type: 'energy', unit: 'kWh', quantity: 10, unit_price_ex_vat: 1, amount_ex_vat: 10, vat_amount: 2.5, amount_inc_vat: 12.5, vat_rate: 0.25, metadata: { invoice_price_label: 'Spotpris' } }
const build = (changes: Record<string, unknown>) => buildCapwayInvoicePayload({
  config: { defaultFinancingMode: 'service' } as never, seller: { creditorReference: '556000-0000', legalName: 'Testel AB' } as never,
  customer: { id: 'kund', full_name: 'Test Kund' }, pricingRun: { id: 'k', total_inc_vat: null }, pricingLines: [{ ...line, ...changes }],
  underlay: { price_area: 'SE3' }, delivery: { street: null, postalCode: null, city: null } as never,
}).debts[0].debtRows![0]
it('stops a Capway row without amount, VAT or VAT rate instead of sending 0', () => {
  for (const blank of ['  ', '', null]) {
    expect(() => build({ amount_ex_vat: blank })).toThrow('saknar belopp eller moms')
    expect(() => build({ vat_amount: blank })).toThrow('saknar belopp eller moms')
    expect(() => build({ vat_rate: blank, vat_amount: 0, amount_inc_vat: 10 })).toThrow('saknar momssats')
  }
})
it('never prints 0 öre for a blank unit price and never sends a blank quantity', () => {
  expect(build({}).description).toContain('100 öre/kWh')
  const blank = build({ unit_price_ex_vat: ' ' })
  expect(blank.description).toBe('Spotpris')
  expect(blank).toMatchObject({ itemCount: 10, itemNetAmount: 1 })
  expect(build({ quantity: ' ' })).toMatchObject({ itemCount: 1, itemNetAmount: 10 })
})
