// ediel-defect: C2-TJANSTEROLL-BOLAGSFILTER
// The real pollMailboxAction with IO ports: a route id never selects the
// tenant. A route-based poll runs for an explicit company or not at all.
import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
const io = vi.hoisted(() => ({ access: vi.fn(), admin: vi.fn(), scope: vi.fn(), operational: vi.fn(), poll: vi.fn() }))
vi.mock('@/lib/ediel/actionAccess', () => ({ requireEdielWriteActionAccess: io.access, requireEdielSendActionAccess: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ isPlatformAdminContext: io.admin, requirePlatformAdminActionAccess: vi.fn(),
  requireCompanyScopedActionAccess: vi.fn() }))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: io.scope }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: io.operational }))
vi.mock('@/lib/ediel/orchestrator', () => ({ pollAndIngestEdielMailbox: io.poll, sendQueuedEdielMessage: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn(), unstable_rethrow: vi.fn() }))

import { pollMailboxAction } from '@/app/admin/ediel/actions.part-2'

const customerCompany = '10000000-0000-4000-8000-00000000000c'
const selectedCompany = '10000000-0000-4000-8000-00000000000a'
const route = '20000000-0000-4000-8000-00000000000c'

function form(fields: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries({ mailbox: 'INBOX', limit: '10', ...fields })) data.set(key, value)
  return data
}

beforeEach(() => {
  Object.values(io).forEach((mock) => mock.mockReset())
  io.access.mockResolvedValue({ userId: 'actor' })
  io.admin.mockReturnValue(true)
  io.scope.mockResolvedValue({ companyId: null })
  io.operational.mockResolvedValue(undefined)
  io.poll.mockResolvedValue([])
})

describe('pollMailboxAction company scope', () => {
  it('refuses a route-only poll by a platform admin without a company before any import', async () => {
    await expect(pollMailboxAction(form({ communicationRouteId: route })))
      .rejects.toThrow('Välj bolag för mailboximporten. Ett route-id räcker inte för att välja bolag.')
    expect(io.operational).not.toHaveBeenCalled()
    expect(io.poll).not.toHaveBeenCalled()
  })

  it('refuses a poll without company or route', async () => {
    await expect(pollMailboxAction(form({}))).rejects.toThrow('Mailboximport måste köras mot ett valt bolag.')
    expect(io.poll).not.toHaveBeenCalled()
  })

  it.each([null, selectedCompany])('polls the customer card route under the posted customer company (admin scope %j)', async (scoped) => {
    io.scope.mockResolvedValue({ companyId: scoped })
    await pollMailboxAction(form({ communicationRouteId: route, companyId: customerCompany }))
    expect(io.operational).toHaveBeenCalledWith(customerCompany)
    expect(io.poll).toHaveBeenCalledTimes(1)
    expect(io.poll).toHaveBeenCalledWith(expect.objectContaining({ communicationRouteId: route, companyId: customerCompany }))
  })

  it('keeps a tenant user on their own company whatever the form posts', async () => {
    io.admin.mockReturnValue(false)
    io.scope.mockResolvedValue({ companyId: selectedCompany })
    await pollMailboxAction(form({ communicationRouteId: route, companyId: customerCompany }))
    expect(io.poll).toHaveBeenCalledWith(expect.objectContaining({ communicationRouteId: route, companyId: selectedCompany }))
  })
})
