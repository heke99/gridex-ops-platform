import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ports = vi.hoisted(() => ({ roster: vi.fn(), check: vi.fn() }))
// Statutory invoice deadlines (N26) are proven in invoice-deadline-control.test.ts.
vi.mock('@/lib/billing/invoiceDeadlineControl', () => ({ runInvoiceDeadlineControl: async () => ({ created: 0 }), alertOverdueMeterValues: async () => undefined }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/analytics/cron', async (original) => ({
  ...await original<typeof import('@/lib/analytics/cron')>(), listAnalyticsCompanyIds: ports.roster,
}))
vi.mock('@/lib/metering/dailyMeteringControl', () => ({ runDailyMeteringControl: ports.check }))
const route = '/api/cron/metering/deadline'
async function invoke(at: string, token = 'metering-test') {
  vi.setSystemTime(new Date(at))
  const { GET } = await import('@/app/api/cron/metering/deadline/route')
  return GET(new NextRequest('https://example.invalid' + route, { headers: { authorization: 'Bearer ' + token } }))
}

describe('R44.3 preliminary metering deadline', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubEnv('CRON_SECRET', 'metering-test')
    vi.stubEnv('ANALYTICS_CRON_SECRET', '')
    ports.roster.mockResolvedValue(['a', 'b'])
    ports.check.mockResolvedValue({ requested: 0 })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.resetAllMocks()
  })
  it('keeps the morning scan and schedules both UTC candidates', () => {
    const { crons } = JSON.parse(readFileSync('vercel.json', 'utf8'))
    expect(crons).toContainEqual({ path: '/api/cron/data-quality/scan', schedule: '25 3 * * *' })
    expect(crons).toContainEqual({ path: route, schedule: '0 7,8 * * *' })
  })
  it('checks authorization before looking up companies', async () => {
    expect((await invoke('2027-01-03T08:00:00Z', 'invalid')).status).toBe(401)
    expect(ports.roster).not.toHaveBeenCalled()
  })
  it.each([['2027-03-27', 8], ['2027-03-28', 7], ['2027-10-30', 7], ['2027-10-31', 8]] as const)(
    'runs only at 09 Stockholm on %s', async (day, hour) => {
      for (const utc of [7, 8]) {
        const at = day + 'T0' + utc + ':00:00Z'
        expect((await invoke(at)).status).toBe(200)
        expect(ports.roster).toHaveBeenCalledTimes(utc === hour ? 1 : 0)
        expect(ports.check.mock.calls).toEqual(utc === hour
          ? ['a', 'b'].map(companyId => [{ companyId, now: new Date(at) }]) : [])
        vi.clearAllMocks()
      }
    })
  it('reports a partial run and continues with the next tenant', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    ports.check.mockRejectedValueOnce(new Error('synthetic failure'))
    const response = await invoke('2027-01-03T08:00:00Z')
    expect(response.status).toBe(500)
    expect(ports.check.mock.calls.map(([input]) => input.companyId)).toEqual(['a', 'b'])
    expect(await response.text()).not.toContain('synthetic failure')
  })
})
