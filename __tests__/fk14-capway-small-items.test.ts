// masterplan: FK-14 (C6), owner decision B1a 2026-12-19
import { describe, expect, it } from 'vitest'
import { syntheticCapwaySeller } from './helpers/capwaySellerFixture'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import type { CapwayConnectionConfig } from '@/lib/integrations/billing/capway/types'

const config: CapwayConnectionConfig = {
  companyId: 'synthetic-company', environment: 'test', provider: 'capway_aptic', baseUrl: 'http://127.0.0.1',
  authMode: 'apikey', defaultService: 'synthetic-service', defaultFinancingMode: 'invoice_service',
}

type Line = Record<string, unknown>
const energy: Line = { id: 'energy', description: 'Spotpris', line_type: 'energy', quantity: 750, unit: 'kWh',
  unit_price_ex_vat: 0.45, amount_ex_vat: 337.5, vat_rate: 0.25, vat_amount: 84.38, amount_inc_vat: 421.88 }
const fee: Line = { id: 'fee', description: 'Fast månadsavgift', line_type: 'monthly_fee', quantity: 1, unit: 'month',
  unit_price_ex_vat: 75, amount_ex_vat: 75, vat_rate: 0.25, vat_amount: 18.75, amount_inc_vat: 93.75 }

function build(lines: Line[], options: { total?: number; customer?: Record<string, unknown> } = {}) {
  const total = options.total ?? lines.reduce((sum, line) => sum + Number(line.amount_inc_vat), 0)
  return buildCapwayInvoicePayload({
    config, seller: syntheticCapwaySeller, customer: options.customer ?? { id: 'customer' }, underlay: { price_area: 'SE3' },
    pricingRun: { id: 'pricing', total_inc_vat: Math.round(total * 100) / 100 },
    invoiceDate: '2026-12-19T12:00:00.000Z', dueDate: '2027-01-28T12:00:00.000Z', pricingLines: lines,
    delivery: { recipient: 'Kund', email: 'kund@example.invalid', reference: null, street: 'Kundgatan 1', postalCode: '11122',
      city: 'Stockholm', country: 'SE', channelCode: 'Email' },
  })
}

describe('FK-14 Capway, smått', () => {
  it('B1a: antal är kWh och styckpriset är priset per kWh; radbeloppet ligger kvar i rowPrincipalAmount', () => {
    const [energyRow, feeRow] = build([energy, fee]).debts[0].debtRows ?? []
    expect(energyRow).toMatchObject({ itemCount: 750, itemNetAmount: 0.45, rowPrincipalAmount: 337.5, vatAmount: 84.38, vatCode: 'SE25' })
    expect(feeRow).toMatchObject({ itemCount: 1, itemNetAmount: 75, rowPrincipalAmount: 75 })
  })

  it('B1a: när lagrat styckpris inte ger radbeloppet skickas radbeloppet per kWh, så antal gånger pris blir raden', () => {
    // Timvis spotpris: snittpriset 0,45123 × 750 = 338,4225, men raden är summan av timmarna, 338,40.
    const hourly = { ...energy, unit_price_ex_vat: 0.45123, amount_ex_vat: 338.4, vat_amount: 84.6, amount_inc_vat: 423 }
    const [row] = build([hourly]).debts[0].debtRows ?? []
    expect(row).toMatchObject({ itemCount: 750, itemNetAmount: 0.4512, rowPrincipalAmount: 338.4 })
    expect(Math.round(Number(row.itemCount) * Number(row.itemNetAmount) * 100)).toBe(33840)
  })

  it('B1a: en rad utan antal är en post till radbeloppet', () => {
    const [row] = build([{ ...fee, quantity: null, unit_price_ex_vat: null }]).debts[0].debtRows ?? []
    expect(row).toMatchObject({ itemCount: 1, itemNetAmount: 75 })
  })

  it('momskod: 0 % utan moms blir SE0, men en okänd momssats eller moms på 0 % stoppar i stället för att skickas momsfritt', () => {
    expect(build([{ ...fee, vat_rate: 0, vat_amount: 0, amount_inc_vat: 75 }]).debts[0].debtRows?.[0].vatCode).toBe('SE0')
    expect(build([{ ...fee, vat_rate: 0.12, vat_amount: 9, amount_inc_vat: 84 }]).debts[0].debtRows?.[0].vatCode).toBe('SE12')
    expect(() => build([{ ...fee, vat_rate: 0.2, vat_amount: 15, amount_inc_vat: 90 }])).toThrow(/momssats som inte kan skickas/)
    expect(() => build([{ ...fee, vat_rate: 0, vat_amount: 18.75 }])).toThrow(/momssats som inte kan skickas/)
    expect(() => build([{ ...fee, vat_rate: 0.245, vat_amount: 18.38, amount_inc_vat: 93.38 }])).toThrow(/momssats som inte kan skickas/)
  })

  it('förnamn och efternamn tas från kundens egna fält, inte från namnets sista ord', () => {
    const customer = { id: 'customer', customer_type: 'private', first_name: 'Anna Maria', last_name: 'von Berg', name: 'Anna Maria von Berg' }
    expect(build([fee], { customer }).customer).toMatchObject({ juridicalType: 0, firstname: 'Anna Maria', lastname: 'von Berg' })
    // Utan egna fält delas hela namnet som tidigare.
    expect(build([fee], { customer: { id: 'customer', name: 'Anna Berg' } }).customer).toMatchObject({ firstname: 'Anna', lastname: 'Berg' })
  })

  it('en förening är en juridisk person', () => {
    const customer = { id: 'customer', customer_type: 'association', company_name: 'Brf Synteten', name: 'Brf Synteten' }
    expect(build([fee], { customer }).customer).toMatchObject({ juridicalType: 1, firstname: null, lastname: 'Brf Synteten' })
  })

  it('avrundningen är bara öresjustering: mer än 50 öre mot radsumman stoppar', () => {
    expect(build([fee], { total: 94 }).debts[0].rounding).toBe(0.25)
    expect(build([fee], { total: 93.25 }).debts[0].rounding).toBe(-0.5)
    expect(() => build([fee], { total: 94.26 })).toThrow(/mer än 50 öre/)
    expect(() => build([fee], { total: 193.75 })).toThrow(/mer än 50 öre/)
  })
})
