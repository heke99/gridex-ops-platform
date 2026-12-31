// ediel-s4: platformGoLive.ts visar läsfel i stället för att dölja dem
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Result = { data: unknown; error: unknown }
const db = vi.hoisted(() => ({ tables: {} as Record<string, Result>, mailboxQuery: [] as unknown[][] }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      const result = Promise.resolve(db.tables[table] ?? { data: [], error: null })
      const chain: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'or', 'in', 'is', 'order', 'limit', 'range', 'maybeSingle']) {
        chain[method] = (...args: unknown[]) => {
          // Deliberately return unfiltered rows to exercise the local check too.
          if (table === 'ediel_mailboxes') db.mailboxQuery.push([method, ...args])
          return chain
        }
      }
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
    db.mailboxQuery = []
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

  const active = { environment: 'production', is_active: true }
  const own = { ...active, company_id: 'company-a', is_shared_platform_mailbox: false }
  const shared = { ...active, company_id: null, is_shared_platform_mailbox: true }

  it.each([
    { reason: 'foreign company', row: { ...own, company_id: 'company-b' } },
    { reason: 'foreign company marked shared', row: { ...shared, company_id: 'company-b' } },
    { reason: 'unshared', row: { ...shared, is_shared_platform_mailbox: false } },
    { reason: 'sharing unknown', row: { ...active, company_id: null } },
    { reason: 'missing owner column', row: { ...active, is_shared_platform_mailbox: true } },
    { reason: 'inactive', row: { ...own, is_active: false } },
    { reason: 'unknown activation', row: { ...shared, is_active: null } },
    { reason: 'test mailbox', row: { ...shared, environment: 'test' } },
  ])('does not count a mailbox when $reason', async ({ row }) => {
    db.tables.ediel_mailboxes = { data: [row], error: null }
    const summary = await getCompanyGoLiveSetupSummary('company-a')
    expect(summary).toMatchObject({
      status: 'blocked', hasSharedMailbox: false, sharedMailboxMode: 'missing',
      routeSimulation: { transportMode: 'missing' }, readErrors: [],
    })
    expect(summary?.blockers).toContain('Production mailbox/transport saknas eller är inte aktiv.')
  })

  it('scopes the production mailbox query before limiting and permits company-specific transport', async () => {
    db.tables.ediel_mailboxes = { data: [{ ...shared, is_shared_platform_mailbox: false }, own], error: null }
    const summary = await getCompanyGoLiveSetupSummary('company-a')
    expect(summary).toMatchObject({
      hasSharedMailbox: true, sharedMailboxMode: 'company_specific_mailbox',
      routeSimulation: { transportMode: 'company_specific_mailbox' },
    })
    expect(db.mailboxQuery).toEqual([
      ['select', 'company_id,environment,is_active,is_shared_platform_mailbox'],
      ['eq', 'environment', 'production'], ['eq', 'is_active', true],
      ['or', 'company_id.eq."company-a",and(company_id.is.null,is_shared_platform_mailbox.eq.true)'],
      ['order', 'company_id', { ascending: true, nullsFirst: true }], ['limit', 20],
    ])
  })

  it('prefers explicit platform sharing with either row order and in the list fallback', async () => {
    for (const data of [[shared], [own, shared], [shared, own]]) {
      db.tables.ediel_mailboxes = { data, error: null }
      const [summary] = await listPlatformGoLiveSetupSummaries()
      expect(summary).toMatchObject({
        companyId: 'company-a', hasSharedMailbox: true, sharedMailboxMode: 'shared_platform_mailbox',
        routeSimulation: { transportMode: 'shared_platform_mailbox' },
      })
    }
  })

  it('keeps a failed mailbox read visible as a blocker', async () => {
    db.tables.ediel_mailboxes = { data: null, error: { code: '57014', message: 'timeout' } }
    const summary = await getCompanyGoLiveSetupSummary('company-a')
    expect(summary?.readErrors).toEqual(['ediel_mailboxes'])
    expect(summary?.blockers[0]).toBe(goLiveReadErrorBlocker('ediel_mailboxes'))
    expect(summary?.sharedMailboxMode).toBe('missing')
  })

  it('rechecks legacy list rows against active registrations for each individual company', async () => {
    db.tables.platform_go_live_readiness_v = { data: ['company-a', 'company-b'].map(company_id => ({
      company_id, has_shared_mailbox: true, prodat_route_decision: { transportMode: 'shared_platform_mailbox' },
    })), error: null }
    db.tables.ediel_mailboxes = { data: [own, { ...shared, is_shared_platform_mailbox: false }], error: null }
    const [a, b] = await listPlatformGoLiveSetupSummaries()
    expect(a).toMatchObject({ companyId: 'company-a', hasSharedMailbox: true, sharedMailboxMode: 'company_specific_mailbox' })
    expect(b).toMatchObject({ companyId: 'company-b', hasSharedMailbox: false, sharedMailboxMode: 'missing', status: 'blocked' })
    expect(b.routeSimulation.transportMode).toBe('missing')
    db.tables.ediel_mailboxes = { data: null, error: { code: '57014', message: 'timeout' } }
    const [failed] = await listPlatformGoLiveSetupSummaries()
    expect(failed.readErrors).toEqual(['ediel_mailboxes'])
    expect(failed.blockers).toContain(goLiveReadErrorBlocker('ediel_mailboxes'))
    expect(failed.hasSharedMailbox).toBe(false)
  })

  it('a clean read reports no read errors', async () => {
    const summary = await getCompanyGoLiveSetupSummary('company-a')
    expect(summary?.readErrors).toEqual([])
  })
})
