import { beforeEach, describe, expect, it, vi } from 'vitest'

const guard = vi.fn()
const decide = vi.fn()
const runNow = vi.fn()
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: guard }))
vi.mock('@/lib/ediel/security/crlSourceProposals', () => ({ decideCrlSourceProposal: decide }))
vi.mock('@/lib/admin/crlSourceProposalsRunNow', () => ({ runCrlSourceProposalsForCompany: runNow }))

const { decideCrlSourceAction, runCrlSourceProposalsNowAction } = await import('@/app/admin/ediel/certificate-trust/certificates/actions')
const C = '00000000-0000-4000-8000-00000000000c'
const form = () => { const f = new FormData(); f.set('proposalId', 'p1'); f.set('decision', 'approve'); return f }

describe('CRL source actions are superadmin only', () => {
  beforeEach(() => { vi.clearAllMocks(); runNow.mockResolvedValue({ planned: 0, submitted: 0, failed: 0 }) })

  it('refuses a company admin with communication.write for both decide and run-now', async () => {
    guard.mockResolvedValue({ companyId: C, userId: 'u', isPlatformAdmin: false })
    await expect(decideCrlSourceAction(form())).rejects.toThrow(/superadmin/)
    await expect(runCrlSourceProposalsNowAction()).rejects.toThrow(/superadmin/)
    expect(decide).not.toHaveBeenCalled()
    expect(runNow).not.toHaveBeenCalled()
  })

  it('lets the platform superadmin run both', async () => {
    guard.mockResolvedValue({ companyId: C, userId: 'u', isPlatformAdmin: true })
    await decideCrlSourceAction(form())
    await runCrlSourceProposalsNowAction()
    expect(decide).toHaveBeenCalledOnce()
    expect(runNow).toHaveBeenCalledWith({ companyId: C, actorUserId: 'u' })
  })
})
