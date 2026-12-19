// 6A: the server side of revoking a fullmakt for staff and the customer.
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: vi.fn() } }))

import { PoaRevocationError, revokePowerOfAttorney } from '@/lib/customers/poaRevocation'

const A = 'a0000000-0000-4000-8000-000000000001', CUSTOMER = 'c0000000-0000-4000-8000-000000000001'
const POA = 'f0000000-0000-4000-8000-000000000001', STAFF = 'e0000000-0000-4000-8000-000000000001'

describe('revokePowerOfAttorney', () => {
  it('calls the command with the exact company, customer and actor and returns the time', async () => {
    const rpc = vi.fn(async () => ({ data: { power_of_attorney_id: POA, status: 'revoked', revoked_at: '2027-01-15T10:00:00Z', replayed: false }, error: null }))
    expect(await revokePowerOfAttorney({ companyId: A, customerId: CUSTOMER, powerOfAttorneyId: POA,
      actor: { kind: 'staff', userId: STAFF, reason: '  Kunden ringde in.  ' } }, rpc))
      .toEqual({ powerOfAttorneyId: POA, revokedAt: '2027-01-15T10:00:00Z', replayed: false })
    expect(rpc).toHaveBeenCalledWith('gridex_revoke_power_of_attorney_v1', { p_company_id: A, p_customer_id: CUSTOMER, p_power_of_attorney_id: POA,
      p_actor_kind: 'staff', p_actor_user_id: STAFF, p_reason: 'Kunden ringde in.', p_request_id: null })
  })

  it('refuses before the database without a staff reason or with a malformed id', async () => {
    const rpc = vi.fn()
    await expect(revokePowerOfAttorney({ companyId: A, customerId: CUSTOMER, powerOfAttorneyId: POA, actor: { kind: 'staff', userId: STAFF, reason: 'kort' } }, rpc))
      .rejects.toMatchObject({ code: 'poa_revocation_reason_required' })
    await expect(revokePowerOfAttorney({ companyId: 'x', customerId: CUSTOMER, powerOfAttorneyId: POA, actor: { kind: 'customer', portalUserId: null } }, rpc))
      .rejects.toMatchObject({ code: 'poa_not_found' })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('names known refusals and hides anything else', async () => {
    const refuse = (message: string) => vi.fn(async () => ({ data: null, error: { message } }))
    await expect(revokePowerOfAttorney({ companyId: A, customerId: CUSTOMER, powerOfAttorneyId: POA, actor: { kind: 'customer', portalUserId: null } },
      refuse('power_of_attorney_ended'))).rejects.toMatchObject({ code: 'power_of_attorney_ended' })
    const hidden = await revokePowerOfAttorney({ companyId: A, customerId: CUSTOMER, powerOfAttorneyId: POA, actor: { kind: 'customer', portalUserId: null } },
      refuse('permission denied for table secret')).catch((error: unknown) => error)
    expect(hidden).toBeInstanceOf(PoaRevocationError)
    expect(hidden).toMatchObject({ code: 'poa_revocation_failed' })
    // A receipt for another fullmakt is not accepted.
    const wrong = vi.fn(async () => ({ data: { power_of_attorney_id: STAFF, status: 'revoked', revoked_at: 'x' }, error: null }))
    await expect(revokePowerOfAttorney({ companyId: A, customerId: CUSTOMER, powerOfAttorneyId: POA, actor: { kind: 'customer', portalUserId: null } }, wrong))
      .rejects.toMatchObject({ code: 'poa_revocation_failed' })
  })
})
