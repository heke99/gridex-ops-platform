// masterplan: TR-09, AT-TR-09
// M-11: cron-routen för CRL-källförslag autentiseras med den gemensamma CRON_SECRET (som crl-refresh), utan egen hemlighet.
import { NextRequest } from 'next/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

const run = vi.fn(async () => ({ planned: 2, submitted: 2, failed: 0 }))
vi.mock('@/lib/ediel/security/crlSourceProposals', () => ({ runCrlSourceProposalJob: run, supabaseCrlSourceProposalPort: () => ({}) }))
vi.mock('@/lib/ediel/security/crl/crlRefresh', () => ({ configuredCrlAllowedHosts: () => [] }))

import { GET } from '@/app/api/cron/ediel/crl-source-proposals/route'

const req = (token?: string) => new NextRequest('http://localhost/api/cron/ediel/crl-source-proposals', { headers: token ? { authorization: `Bearer ${token}` } : {} })

describe('crl-source-proposals cron auth', () => {
  afterEach(() => { vi.unstubAllEnvs(); run.mockClear() })
  it('accepts the shared CRON_SECRET', async () => {
    vi.stubEnv('CRON_SECRET', 'shared-secret')
    const res = await GET(req('shared-secret'))
    expect(res.status).toBe(200)
    expect(run).toHaveBeenCalledOnce()
    // The response reports submitted propose calls, not new proposals.
    expect(await res.json()).toEqual({ ok: true, result: { planned: 2, submitted: 2, failed: 0 } })
  })
  it('refuses missing or wrong tokens and a former dedicated secret', async () => {
    vi.stubEnv('CRON_SECRET', 'shared-secret')
    vi.stubEnv('EDIEL_CRL_SOURCE_PROPOSALS_CRON_SECRET', 'old-dedicated')
    for (const token of [undefined, 'wrong', 'old-dedicated']) expect((await GET(req(token))).status).toBe(401)
    expect(run).not.toHaveBeenCalled()
  })
  it('fails closed when CRON_SECRET is not set', async () => {
    vi.stubEnv('CRON_SECRET', '')
    expect((await GET(req('anything'))).status).toBe(401)
  })
})
