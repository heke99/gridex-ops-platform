// API-104: repeated current-price reads reuse the shared market data (interval
// cover and verified daily summary) bound to source, price area and interval end,
// while tenant-scoped resolution and source policies are still read per call.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, string | number>
const io = vi.hoisted(() => ({
  intervals: [] as Row[],
  rpc: [] as Array<{ p_sources: string[]; p_price_area: string; p_at: string }>,
  summaries: 0,
  resolutions: 0,
  policies: [] as string[],
  area: 'SE3',
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/energy/resolutionBinding', () => ({
  loadPricingEnergyResolution: async () => { io.resolutions += 1; return { id: 'resolution', priceArea: io.area } },
}))
vi.mock('@/lib/pricing/marketPriceSources', async (original) => ({
  ...await original<typeof import('@/lib/pricing/marketPriceSources')>(),
  loadMarketPriceSourcePolicies: async (companyId: string) => {
    io.policies.push(companyId)
    return [{ sourceKey: 'src', priority: 1, maxAgeMinutes: 1440, allowIndicativeLatest: false, supportedResolutions: ['hourly'], priceAreas: ['SE3', 'SE4'], forecastPolicy: 'disabled', portfolioPolicy: 'disabled' }]
  },
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:54321', 'synthetic-unit-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          const url = new URL(String(input))
          if (url.pathname.endsWith('/spot_price_daily_summaries')) {
            io.summaries += 1
            return Response.json({ provider_fetched_at: '2026-12-01T11:00:00.000Z', status: 'verified' })
          }
          if (url.pathname !== '/rest/v1/rpc/gridex_spot_price_intervals_at_v1') throw new Error(`Unexpected read: ${url.pathname}`)
          const args = JSON.parse(String(init?.body)) as { p_sources: string[]; p_price_area: string; p_at: string }
          io.rpc.push(args)
          const at = Date.parse(args.p_at)
          return Response.json(io.intervals.filter(row => args.p_sources.includes(String(row.source))
            && row.price_area === args.p_price_area
            && Date.parse(String(row.time_start)) <= at && Date.parse(String(row.time_end)) > at))
        },
      },
    }),
  }
})

import { loadCurrentMarketPrice, resetCurrentMarketPriceCache } from '@/lib/pricing/spot/currentMarketPrice'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'

const tenantA = { company_id: '00000000-0000-4000-8000-00000000000a' } as IntegrationApiClient
const tenantB = { company_id: '00000000-0000-4000-8000-00000000000b' } as IntegrationApiClient
const row = (area: string, start: string, end: string, price: number): Row => ({
  source: 'src', price_area: area, time_start: start, time_end: end, sek_per_kwh: price, resolution: 'hour',
})
const at = (iso: string) => new Date(iso)

beforeEach(() => {
  resetCurrentMarketPriceCache()
  Object.assign(io, { rpc: [], summaries: 0, resolutions: 0, policies: [], area: 'SE3' })
  io.intervals = [
    row('SE3', '2026-12-01T12:00:00.000Z', '2026-12-01T13:00:00.000Z', 0.9),
    row('SE3', '2026-12-01T13:00:00.000Z', '2026-12-01T14:00:00.000Z', 1.1),
    row('SE4', '2026-12-01T12:00:00.000Z', '2026-12-01T13:00:00.000Z', 1.5),
  ]
})

describe('API-104 current market price reuse', () => {
  it('reads the interval and daily summary once for repeated calls in the same interval', async () => {
    const first = await loadCurrentMarketPrice({ client: tenantA, resolutionId: 'resolution', now: at('2026-12-01T12:10:00.000Z') })
    const second = await loadCurrentMarketPrice({ client: tenantA, resolutionId: 'resolution', now: at('2026-12-01T12:10:20.000Z') })
    expect(second).toEqual(first)
    expect(io.rpc).toHaveLength(1)
    expect(io.summaries).toBe(1)
    // Tenant-scoped reads are never shared.
    expect(io.resolutions).toBe(2)
    expect(io.policies).toEqual([tenantA.company_id, tenantA.company_id])
  })

  it('still authorizes every tenant separately while sharing only market data', async () => {
    await loadCurrentMarketPrice({ client: tenantA, resolutionId: 'resolution', now: at('2026-12-01T12:10:00.000Z') })
    await loadCurrentMarketPrice({ client: tenantB, resolutionId: 'resolution', now: at('2026-12-01T12:10:05.000Z') })
    expect(io.policies).toEqual([tenantA.company_id, tenantB.company_id])
    expect(io.rpc).toHaveLength(1)
  })

  it('re-reads after the interval ends', async () => {
    await loadCurrentMarketPrice({ client: tenantA, resolutionId: 'resolution', now: at('2026-12-01T12:59:50.000Z') })
    const next = await loadCurrentMarketPrice({ client: tenantA, resolutionId: 'resolution', now: at('2026-12-01T13:00:00.000Z') })
    expect(next.price_sek_per_kwh).toBe(1.1)
    expect(io.rpc).toHaveLength(2)
  })

  it('re-reads after the bounded time-to-live even inside the same interval', async () => {
    await loadCurrentMarketPrice({ client: tenantA, resolutionId: 'resolution', now: at('2026-12-01T12:10:00.000Z') })
    io.intervals[0].sek_per_kwh = 0.95
    const later = await loadCurrentMarketPrice({ client: tenantA, resolutionId: 'resolution', now: at('2026-12-01T12:11:00.000Z') })
    expect(later.price_sek_per_kwh).toBe(0.95)
    expect(io.rpc).toHaveLength(2)
    expect(io.summaries).toBe(2)
  })

  it('keys reuse by price area', async () => {
    await loadCurrentMarketPrice({ client: tenantA, resolutionId: 'resolution', now: at('2026-12-01T12:10:00.000Z') })
    io.area = 'SE4'
    const se4 = await loadCurrentMarketPrice({ client: tenantA, resolutionId: 'resolution', now: at('2026-12-01T12:10:01.000Z') })
    expect(se4.price_area).toBe('SE4')
    expect(se4.price_sek_per_kwh).toBe(1.5)
    expect(io.rpc).toHaveLength(2)
  })

  it('does not reuse an empty cover', async () => {
    io.intervals = []
    await expect(loadCurrentMarketPrice({ client: tenantA, resolutionId: 'resolution', now: at('2026-12-01T12:10:00.000Z') }))
      .rejects.toMatchObject({ code: 'current_market_price_unavailable' })
    io.intervals = [row('SE3', '2026-12-01T12:00:00.000Z', '2026-12-01T13:00:00.000Z', 0.9)]
    const price = await loadCurrentMarketPrice({ client: tenantA, resolutionId: 'resolution', now: at('2026-12-01T12:10:01.000Z') })
    expect(price.price_sek_per_kwh).toBe(0.9)
  })
})
