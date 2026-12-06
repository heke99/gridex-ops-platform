// API-100: the preferred market price source must win before any row limit.
// API-101: the covering interval is read through the range-indexed lookup RPC.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, string | number>
const io = vi.hoisted(() => ({ intervals: [] as Row[], reads: [] as Array<{ p_sources: string[]; p_price_area: string; p_at: string }> }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/energy/resolutionBinding', () => ({
  loadPricingEnergyResolution: async () => ({ id: 'resolution', priceArea: 'SE3' }),
}))
vi.mock('@/lib/pricing/marketPriceSources', async (original) => ({
  ...await original<typeof import('@/lib/pricing/marketPriceSources')>(),
  loadMarketPriceSourcePolicies: async () => [
    { sourceKey: 'secondary', priority: 2, maxAgeMinutes: 1440, allowIndicativeLatest: false, supportedResolutions: ['hourly', 'quarterly'], priceAreas: ['SE3'], forecastPolicy: 'disabled', portfolioPolicy: 'disabled' },
    { sourceKey: 'preferred', priority: 1, maxAgeMinutes: 1440, allowIndicativeLatest: false, supportedResolutions: ['hourly'], priceAreas: ['SE3'], forecastPolicy: 'disabled', portfolioPolicy: 'disabled' },
  ],
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:54321', 'synthetic-unit-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          const url = new URL(String(input))
          const table = url.pathname.split('/').at(-1)
          if (table === 'spot_price_daily_summaries') {
            return Response.json({ provider_fetched_at: NOW, status: 'verified' })
          }
          if (url.pathname !== '/rest/v1/rpc/gridex_spot_price_intervals_at_v1') throw new Error(`Unexpected read: ${url.pathname}`)
          const args = JSON.parse(String(init?.body)) as { p_sources: string[]; p_price_area: string; p_at: string }
          io.reads.push(args)
          // Models the SQL contract: half-open [start, end) cover, newest start first, 20 rows.
          const at = Date.parse(args.p_at)
          const rows = io.intervals
            .filter(row => args.p_sources.includes(String(row.source)) && row.price_area === args.p_price_area
              && Date.parse(String(row.time_start)) <= at && Date.parse(String(row.time_end)) > at)
            .sort((a, b) => String(b.time_start).localeCompare(String(a.time_start)))
          return Response.json(rows.slice(0, 20))
        },
      },
    }),
  }
})

import { loadCurrentMarketPrice, resetCurrentMarketPriceCache } from '@/lib/pricing/spot/currentMarketPrice'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'

const NOW = '2026-12-01T12:20:00.000Z'
const client = { company_id: '00000000-0000-4000-8000-000000000001' } as IntegrationApiClient
const row = (source: string, start: string, end: string, price: number, resolution = 'hour'): Row => ({
  source, price_area: 'SE3', time_start: start, time_end: end, sek_per_kwh: price, resolution,
})

beforeEach(() => {
  resetCurrentMarketPriceCache()
  io.reads = []
  io.intervals = [
    row('preferred', '2026-12-01T12:00:00.000Z', '2026-12-01T13:00:00.000Z', 0.9),
    // 20 later-starting overlapping rows from the lower-priority source.
    ...Array.from({ length: 20 }, (_, n) => row('secondary', `2026-12-01T12:${String(n + 1).padStart(2, '0')}:00.000Z`, '2026-12-01T12:30:00.000Z', 0.1, 'quarter_hour')),
  ]
})

describe('current market price source priority', () => {
  it('selects the preferred source even when lower-priority rows fill the limit, in one read', async () => {
    const price = await loadCurrentMarketPrice({ client, resolutionId: 'resolution', now: new Date(NOW) })
    expect(price.provider).toBe('preferred')
    expect(price.price_sek_per_kwh).toBe(0.9)
    expect(price.available_resolutions).toEqual(['hourly'])
    expect(io.reads).toEqual([{ p_sources: ['preferred'], p_price_area: 'SE3', p_at: NOW }])
  })

  it('falls back to the remaining sources with at most one extra read', async () => {
    io.intervals = io.intervals.filter(r => r.source !== 'preferred')
    const price = await loadCurrentMarketPrice({ client, resolutionId: 'resolution', now: new Date(NOW) })
    expect(price.provider).toBe('secondary')
    expect(price.selected_resolution).toBe('quarterly')
    expect(price.available_resolutions).toEqual(['quarterly'])
    expect(io.reads.map(read => read.p_sources)).toEqual([['preferred'], ['secondary']])
  })
})
