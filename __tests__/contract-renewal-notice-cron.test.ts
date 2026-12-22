// QB23: the scheduled route of contract renewal notices: authorised, one run at a time,
// bounded, with a JSON summary.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({ run: vi.fn(), lock: vi.fn() }))
vi.mock('@/lib/contract-renewals/runner', () => ({ runContractRenewalNotices: mocks.run }))
vi.mock('@/lib/automation/locks', () => ({ withAutomationLock: mocks.lock }))

import { GET, POST } from '@/app/api/cron/contracts/renewal-notices/route'

const SECRET = 'contract-renewal-test-secret-0123456789'
const URL = 'https://ops.example.invalid/api/cron/contracts/renewal-notices'
const summary = { scanned: 3, sent: 1, held: 1, manual: 1, cancelled: 0, failed: 0, receipts: 0, notReached: 0 }

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('CONTRACT_RENEWAL_NOTICES_CRON_SECRET', SECRET)
  vi.stubEnv('CRON_SECRET', '')
  mocks.lock.mockImplementation(async (input: { run: () => Promise<unknown> }) => input.run())
  mocks.run.mockResolvedValue(summary)
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-31T23:30:00.000Z'))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('contract renewal notices cron', () => {
  it('refuses without the secret', async () => {
    const response = await GET(new NextRequest(URL))
    expect(response.status).toBe(401)
    expect(mocks.run).not.toHaveBeenCalled()
    expect((await POST(new NextRequest(URL, { method: 'POST', headers: { authorization: 'Bearer wrong' } }))).status).toBe(401)
  })

  it('runs once under the lock with the Swedish day and a bounded limit', async () => {
    const response = await GET(new NextRequest(`${URL}?limit=9999`, { headers: { authorization: `Bearer ${SECRET}` } }))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, today: '2027-01-01', ...summary })
    expect(mocks.run).toHaveBeenCalledWith({ today: '2027-01-01', limit: 500 })
    expect(mocks.lock).toHaveBeenCalledWith(expect.objectContaining({ lockKey: 'contract-renewal-notices:daily', companyId: null }))
  })

  it('reports partial failures, a concurrent run and a failed run', async () => {
    mocks.run.mockResolvedValueOnce({ ...summary, failed: 2 })
    expect((await GET(new NextRequest(URL, { headers: { 'x-cron-secret': SECRET } }))).status).toBe(207)
    mocks.lock.mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'automation_already_running' }))
    expect((await GET(new NextRequest(URL, { headers: { 'x-cron-secret': SECRET } }))).status).toBe(202)
    mocks.lock.mockRejectedValueOnce(new Error('database down'))
    const failed = await GET(new NextRequest(URL, { headers: { 'x-cron-secret': SECRET } }))
    expect(failed.status).toBe(500)
    expect(await failed.json()).toMatchObject({ ok: false, code: 'contract_renewal_notices_failed' })
  })
})
