// Ellagen 9 kap. 12 § / elmarknadslagen 12 kap. 8 §: the fee for early termination is a cap for
// time-limited fixed price contracts and never exceeds the supplier's direct economic loss.
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {}, push() {} }), redirect: () => undefined }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/app/admin/contracts/actions', () => ({ saveContractOfferAction: async () => ({ status: 'idle', message: null }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => {
  const q = { select: () => q, eq: () => q, in: () => q, order: () => q, or: () => q, limit: () => q, maybeSingle: async () => ({ data: null, error: null }), then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }) }
  return q
} } }))

import { breakFeeProblem, breakFeeText } from '@/lib/pricing/breakFeePolicy'
import { prepareUnsignedContractEdit } from '@/lib/customer-contracts/revision'
import { resolvePricingConfiguration } from '@/lib/pricing/priceSourceResolver'
import ContractOfferAdminForm from '@/components/admin/contracts/ContractOfferAdminForm'

async function charged(contract: Record<string, unknown>, events: unknown) {
  const result = await resolvePricingConfiguration({
    companyId: 'company-a',
    contract: { break_fee_sek: 500, binding_months: 12, fixed_price_ore_per_kwh: 90, ...contract },
    underlay: { companyId: 'company-a', customerId: 'c', meteringPointId: 'm', priceArea: 'SE3', quantityKwh: 1, periodStart: '2026-11-01', periodEnd: '2026-12-01', pricingSnapshot: { billing_events: events } },
  } as unknown as Parameters<typeof resolvePricingConfiguration>[0])
  return result.priceComponents.filter((row) => row.componentType === 'break_fee').map((row) => row.amount)
}
const loss = (direct_loss_sek: number | null) => [{ type: 'early_termination', direct_loss_sek }]

describe('what is invoiced', () => {
  it('is the documented direct loss, at most the cap', async () => {
    expect(await charged({ contract_type: 'fixed' }, loss(120))).toEqual([120])
    expect(await charged({ contract_type: 'fixed' }, loss(900))).toEqual([500])
  })
  it('is nothing without an early termination or a documented loss', async () => {
    expect(await charged({ contract_type: 'fixed' }, [])).toEqual([])
    expect(await charged({ contract_type: 'fixed' }, ['early_termination'])).toEqual([])
    expect(await charged({ contract_type: 'fixed' }, loss(null))).toEqual([])
    expect(await charged({ contract_type: 'fixed' }, loss(0))).toEqual([])
  })
  it('is nothing for a contract without a fixed price or without a fixed term', async () => {
    expect(await charged({ contract_type: 'variable_hourly' }, loss(120))).toEqual([])
    expect(await charged({ contract_type: 'fixed', binding_months: 0 }, loss(120))).toEqual([])
  })
})

describe('what can be entered and shown', () => {
  it('refuses an amount in contracts that may not have the fee', () => {
    const base = { breakFeeSek: 500, bindingMonths: 12 }
    for (const contractType of ['variable_monthly', 'variable_hourly', 'variable_quarterly', 'portfolio', 'mixed']) expect(breakFeeProblem({ ...base, contractType })).toMatch(/fast pris/)
    expect(breakFeeProblem({ ...base, contractType: 'mixed', fixedPercent: 40 })).toBeNull()
    expect(breakFeeProblem({ breakFeeSek: 500, contractType: 'fixed' })).toMatch(/tidsbestämda/)
    expect(breakFeeProblem({ breakFeeSek: 500, contractType: 'fixed', endsAt: '2027-12-31' })).toBeNull()
    expect(breakFeeProblem({ breakFeeSek: 0, contractType: 'portfolio' })).toBeNull()
  })

  it('shows a cap, never a free amount', () => {
    expect(breakFeeText({ breakFeeSek: 500, contractType: 'fixed' })).toBe('Högst 500 kr vid förtida uppsägning, aldrig mer än vår direkta ekonomiska förlust')
    expect(breakFeeText({ breakFeeSek: 500, contractType: 'variable_hourly' })).toBe('Ingen')
    expect(breakFeeText({ breakFeeSek: null, contractType: 'fixed' })).toBe('Ingen')
  })

  it('the offer form has the field only for a fixed price share and calls it a cap', () => {
    const render = (offer: unknown) => renderToStaticMarkup(createElement(ContractOfferAdminForm, { companyId: 'a', portfolios: [], offer } as unknown as ComponentProps<typeof ContractOfferAdminForm>))
    const offer = (contract_type: string) => ({ id: 'o', name: 'Avtal', contract_type, commercial_snapshot: {}, break_fee_sek: null })
    expect(render(offer('variable_hourly'))).not.toContain('name="break_fee_sek"')
    const fixed = render(offer('fixed'))
    expect(fixed).toContain('name="break_fee_sek"')
    expect(fixed).toContain('Brytavgift, högsta belopp (kr)')
    expect(fixed).toContain('aldrig mer än er direkta ekonomiska förlust')
  })

  it('the customer intake refuses the amount for a contract type without a fixed price', async () => {
    const { validateCreateCustomerParams } = await import('@/app/admin/customers/actions.part-1')
    const errors = (contractTypeOverride: string) => validateCreateCustomerParams({ contractTypeOverride, breakFeeSek: 500 } as unknown as Parameters<typeof validateCreateCustomerParams>[0]).breakFeeSek
    expect(errors('variable_hourly')).toMatch(/fast pris/)
    expect(errors('fixed')).toBeUndefined()
  })

  it('the edit of an unsigned contract refuses the amount, but leaves an unchanged row alone', () => {
    const contract = { status: 'draft', signed_at: null, locked_at: null, contract_type: 'variable_hourly', contract_name: 'Avtal', break_fee_sek: 500, binding_months: 12, price_snapshot: {}, updated_at: '2026-12-01T00:00:00Z', vat_rate: 0.25,
      contract_price_snapshot_id: 'p', price_plan_version_id: 'v', source_type: 'manual_override' } as unknown as Parameters<typeof prepareUnsignedContractEdit>[0]
    const form = (fee: string) => { const f = new FormData(); f.set('edit_request_id', '00000000-0000-4000-8000-000000000001'); f.set('expected_updated_at', '2026-12-01T00:00:00Z'); f.set('break_fee_sek', fee); return f }
    expect(prepareUnsignedContractEdit(contract, form('600'))).toMatchObject({ ok: false, field: 'break_fee_sek' })
    expect(prepareUnsignedContractEdit(contract, form('500'))).toMatchObject({ ok: true, commercialChange: false })
  })
})
