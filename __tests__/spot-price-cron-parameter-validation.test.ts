import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { importDay } = vi.hoisted(() => ({ importDay: vi.fn() }))
vi.mock('@/lib/pricing/spot/spotPriceImporter', () => ({ importSpotPricesForDay: importDay, rebuildSpotPreviews: async () => [] }))

vi.mock('@/lib/pricing/spot/spotImportAlarm', () => ({ claimSpotImportAlarm: async () => true }))

import { POST } from '@/app/api/cron/pricing/spot-prices/route'

// API-39: invalid explicit parameters are client errors, import failures stay 5xx.
function request(search: string) {
  return new NextRequest(`https://gridex.test/api/cron/pricing/spot-prices${search}`, {
    method: 'POST',
    headers: { authorization: 'Bearer synthetic-cron-secret' },
  })
}

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'synthetic-cron-secret')
  vi.stubEnv('PRICING_CRON_SECRET', undefined)
  importDay.mockReset().mockResolvedValue({ calendarDate: '2026-02-27', result: {} })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('spot price cron parameter validation', () => {
  it.each(['?calendar_date=2026-02-30', '?calendarDate=2026-13-01', '?calendar_date=yesterday'])(
    'returns 400 for invalid calendar date %s without importing',
    async (search) => {
      const response = await POST(request(search))
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ ok: false, code: 'invalid_spot_price_cron_parameters' })
      expect(importDay).not.toHaveBeenCalled()
    },
  )

  it('returns 400 for an unknown price area without importing', async () => {
    const response = await POST(request('?calendar_date=2026-02-27&price_areas=SE9'))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ ok: false, code: 'invalid_spot_price_cron_parameters' })
    expect(importDay).not.toHaveBeenCalled()
  })

  it('imports a valid explicit date', async () => {
    const response = await POST(request('?calendar_date=2026-02-27&price_areas=SE3'))
    expect(response.status).toBe(200)
    expect(importDay).toHaveBeenCalledWith(expect.objectContaining({ calendarDate: '2026-02-27', priceAreas: ['SE3'] }))
  })

  it('keeps import failures as a 500 server error', async () => {
    importDay.mockRejectedValueOnce(new Error('synthetic provider outage'))
    const response = await POST(request('?calendar_date=2026-02-27'))
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ ok: false, code: 'spot_price_import_incomplete', failed: [{ calendar_date: '2026-02-27', status: 'import_aborted' }] })
  })
})
