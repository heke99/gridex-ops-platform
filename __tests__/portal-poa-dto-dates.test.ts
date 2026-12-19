// AVT-099 (Ops part): the power of attorney answer to Mina sidor and the customer API
// keeps every actual date. A revocation kept its status but lost its date, and a
// draft without acceptance must not look accepted. Two companies get different references.
import { describe, expect, it } from 'vitest'
import { publicPortalPowerOfAttorney } from '@/lib/customer-portal/publicDto'

const base = {
  id: '99000000-0000-4000-8000-000000000001', contract_id: '99000000-0000-4000-8000-0000000000c1',
  customer_site_id: '99000000-0000-4000-8000-0000000000f1', scope: 'supplier_switch',
  created_at: '2026-10-01T08:00:00.000Z',
}

describe('AVT-099: power of attorney dates', () => {
  it('keeps the revocation date next to the revoked status', () => {
    const dto = publicPortalPowerOfAttorney('company-a', { ...base, status: 'revoked', signed_at: '2026-10-02T09:00:00.000Z',
      accepted_at: '2026-10-02T09:00:00.000Z', revoked_at: '2026-10-10T12:00:00.000Z' })
    expect(dto.status).toBe('revoked')
    expect(dto.revoked_at).toBe('2026-10-10T12:00:00.000Z')
  })

  it('shows no acceptance or revocation for a draft: unknown stays null, creation is separate', () => {
    const dto = publicPortalPowerOfAttorney('company-a', { ...base, status: 'draft' })
    expect(dto.accepted_at).toBeNull()
    expect(dto.signed_at).toBeNull()
    expect(dto.revoked_at).toBeNull()
    expect(dto.created_at).toBe('2026-10-01T08:00:00.000Z')
  })

  it('passes the exact end moment separately from the valid-to calendar day', () => {
    const dto = publicPortalPowerOfAttorney('company-a', { ...base, status: 'active', accepted_at: '2026-10-02T09:00:00.000Z',
      valid_to: '2027-10-01', expires_at: '2027-10-01T21:59:59.999Z' })
    expect(dto.valid_to).toBe('2027-10-01')
    expect(dto.expires_at).toBe('2027-10-01T21:59:59.999Z')
  })

  it('never exposes internal ids and differs between companies', () => {
    const a = publicPortalPowerOfAttorney('company-a', { ...base, status: 'active' })
    const b = publicPortalPowerOfAttorney('company-b', { ...base, status: 'active' })
    expect(JSON.stringify(a)).not.toContain(base.id)
    expect(a.power_of_attorney_reference).not.toBe(b.power_of_attorney_reference)
  })
})
