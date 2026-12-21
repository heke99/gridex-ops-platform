// masterplan-free: plan 20261219 avtalsmallar step C (staff preview and editing).
// The template edit form goes through the contract's own update path: a bound unsigned
// contract gets a partial patch for gridex_edit_unsigned_customer_contract_v1 (a price change
// re-binds and revokes links there), an unbound draft gets the full draft update with every
// stored value kept. Signed contracts are never editable. Synthetic rows only.
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => { throw new Error('no database in this test') }, rpc: () => { throw new Error('no rpc') } } }))

import {
  contractTemplateEditable,
  contractTemplateEditForm,
  contractTemplateFieldValue,
  SIGNATURE_INVITATION_HELD_WARNING,
} from '@/lib/customer-contracts/contractTemplateStaff'
import { prepareUnsignedContractEdit } from '@/lib/customer-contracts/revision'
import type { CustomerContractRow } from '@/lib/customer-contracts/types'

const META = { customerId: 'customer-1', editRequestId: '44444444-4444-4444-8444-444444444444', overrideReason: '', acknowledgeCurrentTerms: false }

function row(extra: Partial<CustomerContractRow> = {}): CustomerContractRow {
  return {
    id: 'contract-1', company_id: 'company-a', customer_id: 'customer-1', status: 'draft', signed_at: null, locked_at: null,
    contract_name: 'Kvartspris', contract_type: 'variable_quarterly', site_id: null, customer_site_id: 'site-1', metering_point_id: null,
    starts_at: '2027-03-01T00:00:00Z', ends_at: null, termination_notice_date: null, termination_reason: null, auto_renew_term_months: null,
    auto_renew_enabled: false, campaign_name: null, campaign_code: null, campaign_version: null, price_version: null, terms_version: null,
    fixed_price_ore_per_kwh: null, spot_markup_ore_per_kwh: 2.48, variable_fee_ore_per_kwh: null, monthly_fee_sek: 39.2, invoice_fee_sek: null,
    green_fee_mode: 'none', green_fee_value: null, discount_value: null, discount_unit: null, start_fee_sek: null, admin_fee_sek: null,
    break_fee_sek: null, binding_months: null, notice_months: 1, notice_days: null, vat_rate: 0.25, price_snapshot: {},
    contract_offer_id: null, public_contract_offer_id: null, contract_publication_version_id: null, price_plan_version_id: null,
    energy_direction: 'consumption', optional_fee_lines: [],
    contract_price_snapshot_id: null, updated_at: '2027-01-10T08:00:00.000Z',
    ...extra,
  } as unknown as CustomerContractRow
}

describe('contract template staff editing', () => {
  it('never offers editing for a signed or locked contract', () => {
    expect(contractTemplateEditable(row())).toBe(true)
    expect(contractTemplateEditable(row({ status: 'signed' } as Partial<CustomerContractRow>))).toBe(false)
    expect(contractTemplateEditable(row({ signed_at: '2027-01-01T00:00:00Z' } as Partial<CustomerContractRow>))).toBe(false)
    expect(contractTemplateEditable(row({ locked_at: '2027-01-01T00:00:00Z' } as Partial<CustomerContractRow>))).toBe(false)
  })

  it('a bound unsigned contract gets a partial patch of only the changed price for the unsigned-edit command', () => {
    const bound = row({ status: 'pending_signature', contract_price_snapshot_id: 'snapshot-1' } as Partial<CustomerContractRow>)
    const built = contractTemplateEditForm(bound, { spot_markup_ore_per_kwh: '2.10', monthly_fee_sek: '39.2' },
      { ...META, overrideReason: ' Kundrabatt ', acknowledgeCurrentTerms: true })
    expect(built.ok).toBe(true)
    if (!built.ok) return
    expect(built.changed).toEqual(['spot_markup_ore_per_kwh'])
    expect(Object.fromEntries(built.form.entries())).toEqual({
      customer_id: 'customer-1', customer_contract_id: 'contract-1', override_reason: 'Kundrabatt',
      edit_request_id: META.editRequestId, expected_updated_at: '2027-01-10T08:00:00.000Z', acknowledge_current_terms: 'on',
      spot_markup_ore_per_kwh: '2.10',
    })
  })

  it('refuses a change the unsigned-edit command cannot make on a bound contract, with a Swedish reason', () => {
    const bound = row({ status: 'pending_signature', contract_offer_id: 'offer-1' } as Partial<CustomerContractRow>)
    const built = contractTemplateEditForm(bound, { discount_months: '3' }, META)
    expect(built).toEqual({ ok: false, field: 'discount_months', message: expect.stringContaining('Skapa en ny avtalsversion') })
  })

  it('R10: the notice period in days can be changed on a bound unsigned contract', () => {
    const bound = row({ status: 'pending_signature', contract_offer_id: 'offer-1' } as Partial<CustomerContractRow>)
    const built = contractTemplateEditForm(bound, { notice_days: '30' }, { ...META, overrideReason: 'Uppsägningstid i dagar', acknowledgeCurrentTerms: true })
    expect(built).toMatchObject({ ok: true, changed: ['notice_days'] })
    if (!built.ok) return
    expect(prepareUnsignedContractEdit(bound, built.form)).toMatchObject({ ok: true, patch: { notice_days: 30, notice_months: null }, commercialChange: true })
  })

  it('an unbound draft gets the full update with every stored value kept and the edit applied', () => {
    const draft = row()
    const built = contractTemplateEditForm(draft, { monthly_fee_sek: '45', starts_at: '2027-04-01' }, META)
    expect(built.ok).toBe(true)
    if (!built.ok) return
    const form = Object.fromEntries(built.form.entries())
    expect(form).toMatchObject({
      customer_id: 'customer-1', customer_contract_id: 'contract-1', contract_name: 'Kvartspris', status: 'draft',
      spot_markup_ore_per_kwh: '2.48', monthly_fee_sek: '45', starts_at: '2027-04-01', vat_rate: '25', site_id: 'site-1',
      notice_months: '1', green_fee_mode: 'none',
    })
    expect(form).not.toHaveProperty('edit_request_id')
    expect(contractTemplateFieldValue(draft, 'starts_at')).toBe('2027-03-01')
  })

  it('the held invitation warning says the mail was not sent and why', () => {
    expect(SIGNATURE_INVITATION_HELD_WARNING).toContain('har inte skickats')
    expect(SIGNATURE_INVITATION_HELD_WARNING).toContain('verifierade avsändardomän')
  })
})
