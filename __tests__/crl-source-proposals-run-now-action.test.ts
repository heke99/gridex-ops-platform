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

describe('CRL run-now safety (handoff review points)', () => {
  it('cannot create duplicates when cron and a click (or two clicks) run concurrently: the propose RPC is idempotent per edition and URL', async () => {
    const { readFileSync } = await import('node:fs')
    const sql = readFileSync('supabase/migrations/20261213900000_ediel_crl_source_system_proposals.sql', 'utf8')
    expect(sql).toMatch(/CREATE UNIQUE INDEX crl_source_proposals_one_per_edition_url ON gridex_certificate_trust\.crl_source_proposals\(company_id,authority_version_id,url\)/)
    expect(sql).toMatch(/ON CONFLICT \(company_id,authority_version_id,url\) DO NOTHING/)
  })

  it('never makes the person who clicks the proposer: plans go to the system port unchanged and carry no user id', async () => {
    const inner = fakePort()
    const port = companyScopedCrlSourceProposalPort(inner, A)
    await port.propose(plan(A))
    expect(inner.propose).toHaveBeenCalledExactlyOnceWith(plan(A))
    expect(JSON.stringify(inner.propose.mock.calls)).not.toContain('user-1')
  })

  it('audits only the counts and who started the run, no URLs or certificate content', async () => {
    const audit = vi.fn(async () => undefined)
    const runJob = vi.fn(async () => ({ planned: 2, submitted: 1, failed: 1 }))
    await runCrlSourceProposalsForCompany({ companyId: A, actorUserId: 'user-1' }, { port: fakePort(), runJob: runJob as never, audit, allowedHosts: [] })
    const logged = JSON.stringify(audit.mock.calls)
    expect(audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ newValues: { planned: 2, submitted: 1, failed: 1 } }))
    expect(logged).not.toMatch(/http|crl\.example|BEGIN CERTIFICATE/)
  })
})
