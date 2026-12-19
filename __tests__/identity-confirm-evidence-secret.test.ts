// 6B short term: the identity-change confirmation hashes the client IP with the
// mandatory evidence secret only. Without the secret nothing is decided and the
// customer sees a plain "try later" page; the log carries presence only.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ decide: vi.fn() }))
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': '192.0.2.10, 10.0.0.1', 'user-agent': 'test' }) }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) } }))
vi.mock('@/lib/customer-service/identityChange', () => ({
  IdentityChangeError: class extends Error { code = 'x' },
  decideIdentityChangeByToken: io.decide,
}))

import { decideIdentityChangeAction } from '@/app/confirm/identity/[token]/actions'

const token = 'a'.repeat(64)
const form = () => { const data = new FormData(); data.set('token', token); data.set('decision', 'approve'); return data }
const run = () => decideIdentityChangeAction(form()).then(() => null, (error: { url?: string }) => error.url ?? null)

beforeEach(() => { io.decide.mockReset().mockResolvedValue('applied') })
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

it('passes an HMAC of the first forwarded IP, never the IP itself', async () => {
  vi.stubEnv('SIGNATURE_EVIDENCE_SECRET', 'synthetic-signature-evidence-secret-0123456789abcdef')
  expect(await run()).toBe(`/confirm/identity/${token}?result=applied`)
  const options = io.decide.mock.calls[0]![2] as { ipHash: string }
  expect(options.ipHash).toMatch(/^[0-9a-f]{64}$/)
  expect(JSON.stringify(io.decide.mock.calls[0])).not.toContain('192.0.2.10')
})

it('decides nothing without the evidence secret and logs presence only', async () => {
  vi.stubEnv('SIGNATURE_EVIDENCE_SECRET', '')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key-not-for-evidence')
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  expect(await run()).toBe(`/confirm/identity/${token}?result=evidence_unavailable`)
  expect(io.decide).not.toHaveBeenCalled()
  expect(JSON.stringify(log.mock.calls)).toContain('"configured":false')
  expect(JSON.stringify(log.mock.calls)).not.toContain('service-role-key')
})
