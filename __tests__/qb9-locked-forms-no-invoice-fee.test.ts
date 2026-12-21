// Owner decision 2026-12-19 (9 kap. 27 § ellagen): no staff form asks for an invoice fee, and the intake
// refuses a posted one at validation, before anything is written.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }))
vi.mock('@/app/admin/customers/actions', () => ({ createCustomerAction: vi.fn() }))
vi.mock('@/app/admin/customers/[id]/actions', () => ({ createCustomerDataRequestPackageAction: vi.fn() }))
vi.mock('@/components/admin/customers/CustomerIntakeEnhancer', () => ({ default: () => null }))
vi.mock('@/components/admin/customers/CustomerActionsMenu', () => ({ default: ({ children }: { children: React.ReactNode }) => children }))
vi.mock('next/link', () => ({ default: 'a' }))
vi.mock('@/app/admin/contracts/actions', () => ({ saveContractOfferAction: vi.fn() }))

import { validateCreateCustomerParams } from '@/app/admin/customers/actions.part-1'
import { ELECTRICITY_INVOICE_FEE_FORBIDDEN } from '@/lib/pricing/electricityInvoiceFee'

const intakeParams = (invoiceFeeSek: number | null) => ({
  companyId: 'company-a', actorUserId: 'staff-a', customerType: 'private', country: 'SE', optionalFeeLines: [],
  firstName: 'Syntetisk', lastName: 'Kund', invoiceFeeSek,
}) as unknown as Parameters<typeof validateCreateCustomerParams>[0]

describe('customer intake refuses an invoice fee at validation', () => {
  it('refuses a positive fee with the legal reason', () => {
    expect(validateCreateCustomerParams(intakeParams(19)).invoiceFeeSek).toBe(ELECTRICITY_INVOICE_FEE_FORBIDDEN)
  })
  it.each([0, null])('accepts %s from an older form', (fee) => {
    expect(validateCreateCustomerParams(intakeParams(fee)).invoiceFeeSek).toBeUndefined()
  })
})

describe('staff forms have no invoice fee field', () => {
  it('the customer intake form has no fee input', { timeout: 60_000 }, async () => {
    const { default: CustomerIntakeForm } = await import('@/components/admin/customers/CustomerIntakeForm')
    const offer = {
      id: 'offer-a', name: 'Syntetiskt erbjudande', campaign_name: null, contract_type: 'variable_monthly',
      fixed_price_ore_per_kwh: null, spot_markup_ore_per_kwh: 5, variable_fee_ore_per_kwh: null, monthly_fee_sek: 39,
      start_fee_sek: null, admin_fee_sek: null, break_fee_sek: null, green_fee_mode: 'none', green_fee_value: null,
      default_binding_months: null, default_notice_months: 1,
    }
    const html = renderToStaticMarkup(React.createElement(CustomerIntakeForm, {
      gridOwners: [], electricitySuppliers: [], priceAreas: [], contractOffers: [offer],
    } as unknown as React.ComponentProps<typeof CustomerIntakeForm>))
    expect(html).toContain('name="monthlyFeeSek"')
    expect(html).not.toContain('name="invoiceFeeSek"')
    expect(html).not.toContain('Fakturaavgift')
  })

  it('the contract offer form has no fee input and explains the monthly fee instead', { timeout: 60_000 }, async () => {
    const { default: ContractOfferAdminForm } = await import('@/components/admin/contracts/ContractOfferAdminForm')
    const html = renderToStaticMarkup(React.createElement(ContractOfferAdminForm, { companyId: 'company-a', offer: null, portfolios: [] }))
    expect(html).toContain('name="monthly_fee_sek"')
    expect(html).not.toContain('name="invoice_fee_sek"')
    expect(html).not.toContain('show_invoice_fee_on_website')
    expect(html).toMatch(/Elavtal har ingen\s+fakturaavgift/)
  })
})
