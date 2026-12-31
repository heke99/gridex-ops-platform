import { beforeEach, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ current: null as unknown as import('./fixtures/postgrest-memory').MemoryDatabase }))
vi.mock('@/lib/supabase/service', async () => {
  const { memoryDatabase, memoryClient } = await import('./fixtures/postgrest-memory')
  db.current = memoryDatabase()
  return { supabaseService: memoryClient(db.current) }
})
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/companyCounts', () => ({
  readCompanyCounts: async (ids: string[]) => new Map(ids.map(id => [id, { count: () => 1 }])),
}))
import { listActorTestingSummaries } from '@/lib/ediel/actorTesting'

const supplierKeys = ['L1', 'L2', 'L3', 'L4', 'L5', 'L7', 'UL1', 'UL2', 'UL3', 'UL4', 'UL6']
const escoKeys = ['E3', 'E4', 'E5', 'E6', 'E7', 'E8', 'UE1', 'UE2']
const id = 'a4d77774-29ce-4dfb-bf9e-397c4a259ca0'
const summary = async () => (await listActorTestingSummaries({ scope: 'platform' }))[0]
beforeEach(() => {
  db.current.tables = {
    companies: [{ id, status: 'active', actor_role: 'supplier', ediel_id: '1', technical_contact_email: 'test@example.org', ediel_mailbox: 'test@example.org', org_number: 'test' }],
    ediel_brp_settings: [{ company_id: id, environment: 'production', brp_ediel_id: '1', is_active: true }],
    actor_test_results: [...supplierKeys, ...escoKeys].map(test_key => ({
      id: test_key, company_id: id, test_key, is_stale: false, status: 'passed',
    })),
  }
})

it('PROD-17 visar ett äldre godkänt resultat i historiken utan att räkna det som aktuellt', async () => {
  const first = db.current.tables.actor_test_results[0]
  Object.assign(first, { status: 'manual_verified', is_stale: true })
  const result = await summary()
  expect(result).toMatchObject({ totalRequired: 11, totalPassed: 10, prodatPassed: 5, utiltsPassed: 5 })
  expect(result.results.find(row => row.test_key === 'L1')).toMatchObject({ status: 'manual_verified', is_stale: true })
  expect(first.status).toBe('manual_verified')
  first.is_stale = false
  expect(await summary()).toMatchObject({ totalPassed: 11, actorTestStatus: 'approved' })
})

it.each(['energy_service_company', 'esco'])('AGT-07 räknar endast E3–E8 och UE1–UE2 för %s', async role => {
  db.current.tables.companies[0].market_role = role
  db.current.tables.actor_test_results[0].status = 'failed'
  expect(await summary()).toMatchObject({ prodatTotal: 6, utiltsTotal: 2, totalRequired: 8, totalPassed: 8, blockedTests: 0, actorTestStatus: 'approved' })
  for (const key of escoKeys) {
    const row = db.current.tables.actor_test_results.find(row => row.test_key === key)!
    row.status = 'failed'
    expect(await summary()).toMatchObject({ totalPassed: 7, blockedTests: 1, actorTestStatus: 'blocked' })
    row.status = 'passed'
  }
})

it('PROD-297 spärrar även ett stängt bolag med tidigare drift och alla prov godkända', async () => {
  Object.assign(db.current.tables.companies[0], { status: 'closed', live_ediel_enabled: true })
  const result = await summary()
  expect(result).toMatchObject({ totalPassed: 11, actorTestStatus: 'not_ready', productionReadiness: 'blocked' })
  expect(result.goLiveBlockers).toContain('Bolaget är pausat eller blockerat')
})
