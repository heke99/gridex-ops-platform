import { expect, it, vi } from 'vitest'
import { submitPortalWithdrawal } from '@/lib/customer-legal/portalWithdrawal'
const state = vi.hoisted(() => ({ save: vi.fn(), status: 'signed' }))
vi.mock('@/lib/customer-legal/earlyStartRequest', () => ({ readEarlyStartContracts: async () => new Set() }))
vi.mock('@/lib/customer-legal/records', () => ({ recordCustomerLegalEvent: state.save }))
vi.mock('@/lib/customer-legal/db', () => ({
  scopedSelect: (company: string) => ({
    eq() {
      return this
    },
    is() {
      return this
    },
    limit: () => ({ data: [] }),
    maybeSingle: () => ({
      data:
        company === 'a'
          ? {
              id: 'one',
              company_id: 'a',
              customer_id: 'owner',
              withdrawal_deadline_at: null,
              status: state.status,
            }
          : null,
    }),
  }),
}))
const submit = (companyId: string) =>
  submitPortalWithdrawal({ companyId, customerIds: ['owner'], actorUserId: 'user', contractId: 'one' })
it('records a signed contract for assessment without assuming a deadline', async () => {
  const receipt = await submit('a')
  expect(receipt.text).not.toContain('efter ångerfrist')
  expect(state.save).toHaveBeenCalledWith(
    expect.objectContaining({ details: expect.objectContaining({ withinDeadline: null }) }),
  )
})
it('does not grant access to another company or an unsigned draft', async () => {
  await expect(submit('b')).rejects.toThrow('portal_withdrawal_contract_not_found')
  state.status = 'draft'
  await expect(submit('a')).rejects.toThrow('portal_withdrawal_no_withdrawal_right')
})
