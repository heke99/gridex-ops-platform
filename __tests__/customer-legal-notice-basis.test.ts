import { beforeEach, expect, it, vi } from 'vitest'
import { recordCustomerLegalEvent } from '@/lib/customer-legal/records'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
beforeEach(() => { rpc.mockReset().mockResolvedValue({ data: 'id', error: null }) })
const input = { companyId: 'company', customerId: 'customer', contractId: 'contract', kind: 'contract_end_notice' as const,
  dueBy: '2027-01-30', details: { contractEndsOn: '2027-03-31', channel: 'manual_review_required' }, actorUserId: null }

it.each([
  ['2026-12-31', 'ellagen (1997:857) 9 kap. 15 §'],
  ['2027-01-01', 'SFS 2026:1281 12 kap. 11 §'],
])('A01 applies the law in force on %s independently of expiry and deadline', async (occurredOn, legalBasis) => {
  await recordCustomerLegalEvent({ ...input, occurredOn })
  expect(rpc).toHaveBeenCalledWith('gridex_record_customer_legal_event_v1', expect.objectContaining({
    p_company_id: 'company', p_record: expect.objectContaining({ occurredOn, legalBasis }),
  }))
})
it('A01 invalid event day cannot select a legal basis or write a record', async () => {
  await expect(recordCustomerLegalEvent({ ...input, occurredOn: '2026-02-29' })).rejects.toThrow()
  expect(rpc).not.toHaveBeenCalled()
})
