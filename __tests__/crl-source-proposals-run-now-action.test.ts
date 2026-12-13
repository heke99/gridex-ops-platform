import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/security/crlSourceProposals', () => ({ runCrlSourceProposalJob: vi.fn(), supabaseCrlSourceProposalPort: vi.fn() }))
vi.mock('@/lib/ediel/security/crl/crlRefresh', () => ({ configuredCrlAllowedHosts: () => ['crl.example.se'] }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: vi.fn() }))

const { companyScopedCrlSourceProposalPort, runCrlSourceProposalsForCompany } = await import('@/lib/admin/crlSourceProposalsRunNow')

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const edition = (companyId: string) => ({ authorityVersionId: `${companyId.slice(0, -1)}e`, companyId, environment: 'production', caPems: [], crlUrls: [] })
const plan = (companyId: string) => ({ authorityVersionId: edition(companyId).authorityVersionId, companyId, url: 'http://crl.example.se/a.crl', evidence: { source: 'system' as const, issuer: 'CN=CA', certificates: [] } })

function fakePort() {
  return {
    listEditions: vi.fn(async () => [edition(A), edition(B)]),
    listCertificates: vi.fn(async () => []),
    propose: vi.fn(async () => 'proposal-id'),
  }
}

describe('CRL source proposal job run from the admin page', () => {
  it('plans only the caller company trust editions', async () => {
    const port = companyScopedCrlSourceProposalPort(fakePort(), A)
    expect((await port.listEditions()).map(e => e.companyId)).toEqual([A])
  })

  it('refuses to read or propose for another company', async () => {
    const inner = fakePort()
    const port = companyScopedCrlSourceProposalPort(inner, A)
    expect(() => port.listCertificates([A, B])).toThrow('crl_run_now_company_scope_violation')
    expect(() => port.propose(plan(B))).toThrow('crl_run_now_company_scope_violation')
    expect(inner.listCertificates).not.toHaveBeenCalled()
    expect(inner.propose).not.toHaveBeenCalled()
    await expect(port.propose(plan(A))).resolves.toBe('proposal-id')
  })

  it('runs the real job through the company-scoped port and audits the caller with the result', async () => {
    const inner = fakePort()
    const audit = vi.fn(async () => undefined)
    const runJob = vi.fn(async ({ port, allowedHosts }: { port: ReturnType<typeof fakePort>; allowedHosts: readonly string[] }) => {
      expect(allowedHosts).toEqual(['crl.example.se'])
      const editions = await port.listEditions()
      return { planned: editions.length, submitted: editions.length, failed: 0 }
    })
    const result = await runCrlSourceProposalsForCompany({ companyId: A, actorUserId: 'user-1' }, { port: inner, runJob: runJob as never, audit, allowedHosts: ['crl.example.se'] })
    expect(result).toEqual({ planned: 1, submitted: 1, failed: 0 })
    expect(audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId: A, actorUserId: 'user-1', action: 'EDIEL_CRL_SOURCE_PROPOSALS_RUN_NOW', newValues: result }))
  })

  it('requires a company and an actor', async () => {
    await expect(runCrlSourceProposalsForCompany({ companyId: '', actorUserId: 'user-1' }, { port: fakePort() })).rejects.toThrow('crl_run_now_requires_company_and_actor')
  })
})
