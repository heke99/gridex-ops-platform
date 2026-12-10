// ediel-s4: platformGoLive.ts visar läsfel i stället för att dölja dem
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Result = { data: unknown; error: unknown }
const db = vi.hoisted(() => ({ tables: {} as Record<string, Result> }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      const result = Promise.resolve(db.tables[table] ?? { data: [], error: null })
      const chain: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'in', 'is', 'order', 'limit', 'maybeSingle']) chain[method] = () => chain
      chain.then = (resolve: (value: Result) => unknown, reject: (error: unknown) => unknown) => result.then(resolve, reject)
      return chain
    },
    rpc: () => Promise.resolve({ data: null, error: null }),
  },
}))
vi.mock('@/lib/website/customerApplicationAutomationReadiness', () => ({
  evaluateCustomerApplicationAutomationReadiness: async () => ({ ready: true, blockers: [], warnings: [], checks: {} }),
}))

import { getCompanyGoLiveSetupSummary, goLiveReadErrorBlocker, listPlatformGoLiveSetupSummaries } from '@/lib/ediel/platformGoLive'

describe('Steg 4: go-live readiness shows read failures', () => {
  beforeEach(() => {
    db.tables = { companies: { data: [{ id: 'company-a', name: 'A' }], error: null } }
  })

  it('a failed route read is a "could not read" blocker, not a missing-route claim alone', async () => {
    db.tables.ediel_route_profiles = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }
    const summary = await getCompanyGoLiveSetupSummary('company-a')
    expect(summary?.status).toBe('blocked')
    expect(summary?.readErrors).toEqual(['ediel_route_profiles'])
    expect(summary?.blockers[0]).toBe(goLiveReadErrorBlocker('ediel_route_profiles'))
  })

  it('an unreadable company throws instead of reporting "not found"', async () => {
    db.tables.companies = { data: null, error: { code: '08006', message: 'connection failure' } }
    await expect(getCompanyGoLiveSetupSummary('company-a')).rejects.toThrow(/go_live_read_failed:companies/)
  })

  it('an unreadable platform list throws instead of showing no companies', async () => {
    db.tables.platform_go_live_readiness_v = { data: null, error: { code: '08006', message: 'connection failure' } }
    db.tables.companies = { data: null, error: { code: '08006', message: 'connection failure' } }
    await expect(listPlatformGoLiveSetupSummaries()).rejects.toThrow(/go_live_read_failed/)
  })

  it('a clean read reports no read errors', async () => {
    const summary = await getCompanyGoLiveSetupSummary('company-a')
    expect(summary?.readErrors).toEqual([])
  })
})
