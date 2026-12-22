// Owner decision 2026-12-19 (9 kap. 27 § ellagen): the price-engine page never
// implies an invoice fee for electricity; a portfolio management fee per
// invoice stays allowed. Also: the contract row type carries discount_months.
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { PRICE_UNIT_HELP_TEXT, PRICE_UNIT_OPTIONS, findPricingUnitOption } from '@/lib/pricing/unitOptions'
import { newPriceRowInvoiceFeeProblem } from '@/lib/pricing/electricityInvoiceFee'
import type { CustomerContractRow } from '@/lib/customer-contracts/types'

describe('price-engine page units', () => {
  it('offers no per-invoice unit', () => {
    expect(PRICE_UNIT_OPTIONS.map((option) => option.value)).not.toContain('sek_invoice')
    expect(PRICE_UNIT_OPTIONS.map((option) => option.label).join(' ')).not.toMatch(/faktura/i)
    expect(findPricingUnitOption('sek_invoice')).toBeNull()
  })

  it('the help text gives no kr/faktura example and says there is no invoice fee', () => {
    expect(PRICE_UNIT_HELP_TEXT).not.toContain('kr/faktura')
    expect(PRICE_UNIT_HELP_TEXT).toContain('får enligt lag inte ha någon fakturaavgift')
    expect(PRICE_UNIT_HELP_TEXT).toContain('förvaltningsavgift per faktura för portföljavtal')
  })

  it('the page has no form that saves a fee which never reaches an invoice', () => {
    const page = readFileSync('app/admin/pricing/page.tsx', 'utf8')
    expect(page).not.toContain('<form')
    expect(page).toContain('href="/admin/contracts"')
    expect(page).not.toContain('kr/faktura')
    expect(existsSync('app/admin/pricing/actions.ts')).toBe(false)
  })

  it('the save action refuses a fee per invoice but allows the portfolio management fee per invoice', () => {
    expect(newPriceRowInvoiceFeeProblem({ componentCode: 'custom_addon', componentType: 'custom_addon', unit: 'sek_invoice' })).not.toBeNull()
    expect(newPriceRowInvoiceFeeProblem({ componentCode: 'invoice_fee', componentType: 'invoice_fee', unit: 'sek_month' })).not.toBeNull()
    expect(newPriceRowInvoiceFeeProblem({ componentCode: 'portfolio_management_fee', componentType: 'portfolio_management_fee', unit: 'sek_invoice' })).toBeNull()
  })
})

describe('CustomerContractRow', () => {
  it('carries the per-customer discount length read with select("*")', () => {
    expectTypeOf<CustomerContractRow['discount_months']>().toEqualTypeOf<number | null | undefined>()
    const row = { id: 'c', customer_id: 'k', discount_value: 10, discount_unit: 'ore_per_kwh', discount_months: 6 } as Partial<CustomerContractRow>
    expect(row.discount_months).toBe(6)
  })
})
