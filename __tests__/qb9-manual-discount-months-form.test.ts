// Plan rows 14–15 (owner decision 2026-12-19): the customer card's manual contract form asks how many whole
// months the customer discount lasts and sends it to the contract command; the campaign fields say they
// label the discount and do not change the price.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ created: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`) }, useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: vi.fn(async () => ({ userId: 'staff-a', permissions: ['contracts.write'] })) }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'staff-a' } } }) } })),
}))
vi.mock('@/lib/tenant/entityGuards', () => ({
  loadCustomerTenantContext: vi.fn(async () => ({ companyId: 'company-a' })),
  assertContractTenant: vi.fn(), assertCustomerSiteTenant: vi.fn(), assertMeteringPointTenant: vi.fn(),
}))
vi.mock('@/lib/customer-contracts/db', async original => ({
  ...await original<typeof import('@/lib/customer-contracts/db')>(),
  createCustomerContract: vi.fn(async (input: unknown) => { io.created(input); throw new Error('CREATE_CAPTURED') }),
}))
vi.mock('@/lib/customer-contracts/signingMethod', async original => ({
  ...await original<typeof import('@/lib/customer-contracts/signingMethod')>(),
  resolveContractSigningChoice: () => ({ ok: true, createStatus: 'draft', errors: {} }),
}))

import { createContractAction } from '@/components/admin/customers/contracts/actions'
import { CreateManualContractForm } from '@/components/admin/customers/contracts/ContractForms'

function manualForm(months?: string) {
  const form = new FormData()
  form.set('customer_id', 'customer-a')
  form.set('contract_name', 'Syntetiskt manuellt avtal')
  form.set('contract_type', 'variable_monthly')
  form.set('spot_markup_ore_per_kwh', '5')
  form.set('campaign_name', 'Vinter')
  form.set('discount_value', '20')
  form.set('discount_unit', 'sek_month')
  if (months !== undefined) form.set('discount_months', months)
  return form
}

beforeEach(() => { io.created.mockReset() })

describe('manual contract discount months', () => {
  it('sends the whole months of the discount to the contract command', async () => {
    await expect(createContractAction(manualForm('6'))).rejects.toThrow('CREATE_CAPTURED')
    expect(io.created).toHaveBeenCalledWith(expect.objectContaining({ discountValue: 20, discountUnit: 'sek_month', discountMonths: 6, campaignName: 'Vinter' }))
  })

  it('sends no months when the field is empty, so the command refuses the discount with its own message', async () => {
    await expect(createContractAction(manualForm(''))).rejects.toThrow('CREATE_CAPTURED')
    expect(io.created).toHaveBeenCalledWith(expect.objectContaining({ discountMonths: null }))
  })

  it('the manual form has the months field and campaign text that does not promise a price effect', () => {
    const html = renderToStaticMarkup(React.createElement(CreateManualContractForm, {
      customerId: 'customer-a', siteOptions: [], meteringPointOptions: [],
    } as unknown as React.ComponentProps<typeof CreateManualContractForm>))
    expect(html).toMatch(/<input[^>]*name="discount_months"[^>]*>/)
    expect(html).toContain('Rabattens längd (hela månader)')
    expect(html).toContain('märker avtalets rabatt')
    expect(html).not.toContain('så att kundkort och fakturering använder rätt underlag')
    expect(html).not.toContain('name="invoice_fee_sek"')
  })
})
