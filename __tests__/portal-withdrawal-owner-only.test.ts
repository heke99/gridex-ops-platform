// masterplan: F005 (huvudplan H32)
// Ånger i kundportalen: bara ett aktivt ägarkonto får ångra, och den inloggade
// användaren skickas med som aktör.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  user: { id: '00000000-0000-4000-8000-0000000000a1' } as { id: string } | null,
  context: { companyId: 'company-a', customerIds: ['owner-cust', 'viewer-cust'], requestResponseCustomerIds: ['owner-cust'] },
  submit: vi.fn(),
}))

vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`) } }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: io.user }, error: null }) } }),
}))
vi.mock('@/lib/customer-portal/db', () => ({ getCustomerPortalContext: async () => io.context }))
vi.mock('@/lib/customer-legal/portalWithdrawal', () => ({ submitPortalWithdrawal: io.submit }))

import { submitPortalWithdrawalAction } from '@/app/portal/avtal/actions'

const contractId = '00000000-0000-4000-8000-0000000000c1'
const form = () => { const f = new FormData(); f.set('contract_id', contractId); f.set('confirm', 'ja'); return f }

beforeEach(() => {
  io.user = { id: '00000000-0000-4000-8000-0000000000a1' }
  io.submit.mockReset()
  io.submit.mockResolvedValue({ reference: 'ANGER-0000ABCD', withinDeadline: true })
})

describe('submitPortalWithdrawalAction', () => {
  it('passes only the owner accounts and the signed-in user to the withdrawal', async () => {
    await expect(submitPortalWithdrawalAction(form())).rejects.toThrow('REDIRECT:/portal/avtal?anger=mottagen&kvitto=ANGER-0000ABCD')
    expect(io.submit).toHaveBeenCalledExactlyOnceWith({
      companyId: 'company-a', customerIds: ['owner-cust'], contractId, actorUserId: '00000000-0000-4000-8000-0000000000a1',
    })
  })

  it('sends a signed-out visitor to the login page without registering anything', async () => {
    io.user = null
    await expect(submitPortalWithdrawalAction(form())).rejects.toThrow('REDIRECT:/login?next=%2Fportal%2Favtal')
    expect(io.submit).not.toHaveBeenCalled()
  })

  it('shows the error notice when the contract is not one the account owns', async () => {
    io.submit.mockRejectedValue(new Error('portal_withdrawal_contract_not_found'))
    await expect(submitPortalWithdrawalAction(form())).rejects.toThrow('REDIRECT:/portal/avtal?anger=fel')
  })

  it('tells the customer a withdrawal already exists instead of showing an error', async () => {
    io.submit.mockRejectedValue(new Error('portal_withdrawal_already_registered'))
    await expect(submitPortalWithdrawalAction(form())).rejects.toThrow('REDIRECT:/portal/avtal?anger=finns')
  })
})
