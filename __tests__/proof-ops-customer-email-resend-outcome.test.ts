// finding: OPS-1811-02
// A failed resend is returned to the customer card as its own outcome, never as
// the same navigation as a queued resend.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ resend: vi.fn(), revalidate: vi.fn() }))
const customer = '00000000-0000-4000-8000-000000000001'
const log = '00000000-0000-4000-8000-000000000002'
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) } }))
vi.mock('next/cache', () => ({ revalidatePath: io.revalidate }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: 'staff' }) }))
vi.mock('@/lib/tenant/entityGuards', () => ({ loadCustomerTenantContext: async () => ({ companyId: 'company' }) }))
vi.mock('@/lib/email/resendCustomerEmail', () => ({ resendCustomerEmail: io.resend }))

import { resendCustomerEmailAction } from '@/app/admin/customers/[id]/email-actions'

async function target() {
  const data = new FormData(); data.set('customer_id', customer); data.set('log_id', log)
  return resendCustomerEmailAction(data).then(() => null, (error: { url?: string }) => error.url)
}
beforeEach(() => { io.resend.mockReset(); io.revalidate.mockReset() })

it.each([
  ['queued', 'queued'], ['failed', 'failed'],
])('a %s resend returns resend=%s', async (outcome, shown) => {
  io.resend.mockResolvedValue(outcome)
  expect(await target()).toBe(`/admin/customers/${customer}?tab=communication&resend=${shown}`)
})

it('a thrown queue error is reported as failed, not as a normal return', async () => {
  io.resend.mockRejectedValue(new Error('queue down'))
  expect(await target()).toBe(`/admin/customers/${customer}?tab=communication&resend=failed`)
  expect(io.revalidate).not.toHaveBeenCalled()
})
