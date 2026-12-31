import { expect, it, vi } from 'vitest'
import { processCompanyProvisioningJobs } from '@/lib/tenant/provisioningWorker'

const ports = vi.hoisted(() => ({ send: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/auth/companyInvitationFlow', () => ({ deliverCompanyInvitationIntent: ports.send }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: ports.rpc,
  from: () => ({
    select() { return this },
    eq() { return this },
    maybeSingle: async () => ({ data: { status: 'pending', token: 'synthetic' } }),
  }),
} }))

it.each(['auth_invite','ediel_readiness_revalidate'])('skriver begripligt fel för %s', async job_key => {
  for (const [error, expected] of [
    [{ message: 'Tillfälligt avbrott', details: 'private' }, 'Tillfälligt avbrott'],
    [{ message: 'Tillfälligt avbrott', code: '55P03', details: 'private' }, 'Tillfälligt avbrott · 55P03'],
    [{ message: 'Tillfälligt avbrott', code: 'private' }, 'Tillfälligt avbrott'],
    [new Error('Försök senare'), 'Försök senare'], ['Försök igen', 'Försök igen'],
    [{ details: 'private' }, null], [{ message: ' ' }, null], [null, null],
  ] as const) {
    ports.rpc.mockResolvedValueOnce({ data: [{ id: 'one', job_key, lease_token: 'lease' }] }).mockResolvedValueOnce({})
    ports.send.mockRejectedValueOnce(error)
    const result = await processCompanyProvisioningJobs({ workerId: 'test', evaluateReadiness: async () => { throw error } })
    expect(result.failed).toBe(1)
    const saved = ports.rpc.mock.calls.at(-1)?.[1]
    expect(saved).toMatchObject({ p_job_id: 'one', p_lease_token: 'lease', p_succeeded: false })
    expect(saved.p_error_message).toEqual(expected ?? expect.stringMatching(/kunde inte/))
    expect(saved.p_error_message).not.toMatch(/object Object|private/)
  }
})
