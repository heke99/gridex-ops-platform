// Startöversikten läser ruttens giltighetstid ur databasen och räknar inte en rutt som har gått ut.
import { beforeEach, expect, it, vi } from 'vitest'
const db = vi.hoisted(() => ({ route: {} as Record<string, unknown> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    let columns: string[] = []
    const rows = () => table === 'companies' ? [{ id: 'company-a', name: 'A' }]
      // Som databasen: bara de kolumner som frågan ber om kommer med.
      : table === 'ediel_route_profiles' ? [Object.fromEntries(Object.entries(db.route).filter(([key]) => columns.includes('*') || columns.includes(key)))] : []
    const chain: Record<string, unknown> = {}
    for (const method of ['eq', 'or', 'in', 'is', 'order', 'limit', 'range', 'maybeSingle']) chain[method] = () => chain
    chain.select = (value: string) => { columns = value.split(','); return chain }
    chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve)
    return chain
  },
  rpc: async () => ({ data: null, error: null }),
} }))
vi.mock('@/lib/website/customerApplicationAutomationReadiness', () => ({
  evaluateCustomerApplicationAutomationReadiness: async () => ({ ready: true, blockers: [], warnings: [], checks: {} }),
}))
import { getCompanyGoLiveSetupSummary } from '@/lib/ediel/platformGoLive'

const MISSING = 'PRODAT är inte aktiverat för produktion ännu.'
beforeEach(() => {
  db.route = { id: 'route', company_id: 'company-a', environment: 'production', message_family: 'PRODAT', is_enabled: true, is_active: true, valid_from: '2020-01-01T00:00:00Z', valid_to: null }
})
it('en gällande rutt räknas', async () => {
  for (const until of [null, '2099-01-01T00:00:00Z']) {
    db.route.valid_to = until
    expect((await getCompanyGoLiveSetupSummary('company-a'))?.blockers).not.toContain(MISSING)
  }
})
it.each([{ valid_to: '2021-01-01T00:00:00Z' }, { valid_from: '2099-01-01T00:00:00Z' }])('en rutt utanför sin giltighetstid räknas inte (%o)', async (change) => {
  Object.assign(db.route, change)
  expect((await getCompanyGoLiveSetupSummary('company-a'))?.blockers).toContain(MISSING)
})
