// Plan row 21v: the portal's public fullmakt showed no scopes for a move-out
// fullmakt because only supplier_switch and facility_information_lookup were
// passed. move_out is now shown too (additive: the field stays optional and the
// earlier values are unchanged). Unknown values are never shown. Two companies
// get different references for the same row.
import { describe, expect, it } from 'vitest'
import { publicPortalPowerOfAttorney } from '@/lib/customer-portal/publicDto'
import { isPoaSignedScope, POA_SIGNED_SCOPE_VALUES } from '@/lib/customers/poaPurposes'

const base = {
  id: '99000000-0000-4000-8000-000000000001', contract_id: null,
  customer_site_id: '99000000-0000-4000-8000-0000000000f1', status: 'signed',
  signed_at: '2026-12-01T09:00:00.000Z', accepted_at: '2026-12-01T09:00:00.000Z', created_at: '2026-12-01T08:00:00.000Z',
}

describe('portal fullmakt scopes (plan row 21v)', () => {
  it('shows move_out for a signed move-out fullmakt, with facility lookup when signed', () => {
    const moveOut = publicPortalPowerOfAttorney('company-a', { ...base, scope: 'move_out', signed_scope_snapshot: ['move_out'] })
    expect(moveOut.scopes).toEqual(['move_out'])
    expect(moveOut.assignment).toBe('move_out')
    const withLookup = publicPortalPowerOfAttorney('company-a', { ...base, scope: 'move_out',
      signed_scope_snapshot: ['move_out', 'facility_information_lookup'] })
    expect(withLookup.scopes).toEqual(['move_out', 'facility_information_lookup'])
  })

  it('keeps the switch scopes as before and drops unknown values', () => {
    const dto = publicPortalPowerOfAttorney('company-a', { ...base, scope: 'supplier_switch',
      signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup', 'billing_handoff', 'supplier_switch'] })
    expect(dto.scopes).toEqual(['supplier_switch', 'facility_information_lookup'])
  })

  it('shows no scopes before signing, and only unknown values give no field', () => {
    expect(publicPortalPowerOfAttorney('company-a', { ...base, signed_at: null, scope: 'move_out', signed_scope_snapshot: ['move_out'] }))
      .not.toHaveProperty('scopes')
    expect(publicPortalPowerOfAttorney('company-a', { ...base, scope: 'x', signed_scope_snapshot: ['x'] })).not.toHaveProperty('scopes')
  })

  it('is the same row for two companies with different references', () => {
    const row = { ...base, scope: 'move_out', signed_scope_snapshot: ['move_out'] }
    const a = publicPortalPowerOfAttorney('company-a', row)
    const b = publicPortalPowerOfAttorney('company-b', row)
    expect(a.scopes).toEqual(b.scopes)
    expect(a.power_of_attorney_reference).not.toBe(b.power_of_attorney_reference)
    expect(JSON.stringify(a)).not.toContain(base.id)
  })

  it('names exactly the three known scope values', () => {
    expect([...POA_SIGNED_SCOPE_VALUES]).toEqual(['supplier_switch', 'facility_information_lookup', 'move_out'])
    expect(['supplier_switch', 'facility_information_lookup', 'move_out'].every(isPoaSignedScope)).toBe(true)
    for (const value of ['MOVE_OUT', ' move_out', 'billing_handoff', '', null, 1, ['move_out']]) expect(isPoaSignedScope(value)).toBe(false)
  })
})
