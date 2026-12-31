// EX-04: månadskörningens svar ska visa när ett bolag var upptaget, inte hanns med eller föll.
import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'

const run = vi.hoisted(() => vi.fn())
vi.mock('@/lib/billing/monthlyAutomation', () => ({ runMonthlyBillingAutomation: run }))
import { GET } from '@/app/api/cron/billing/monthly/route'

const counts = { billingMonth: '2026-12', processed: 2, postponed: 0, completed: 2, completedWithBlockers: 0, busy: 0, failed: 0, results: [] }
beforeEach(() => { vi.stubEnv('CRON_SECRET', 'prov'); vi.spyOn(console, 'warn').mockImplementation(() => undefined) })
it.each([
  [{}, 200, true], [{ completed: 1, completedWithBlockers: 1 }, 200, true],
  [{ busy: 1 }, 207, false], [{ postponed: 1 }, 207, false], [{ failed: 1 }, 503, false], [{ failed: 1, busy: 1 }, 503, false],
])('%o ger %s och ok=%s', async (change, status, ok) => {
  run.mockResolvedValue({ ...counts, ...change })
  const response = await GET(new NextRequest('https://f.invalid/api/cron/billing/monthly', { headers: { authorization: 'Bearer prov' } }))
  expect(response.status).toBe(status)
  expect(await response.json()).toMatchObject({ ok, approval_required: true, ...change })
})
