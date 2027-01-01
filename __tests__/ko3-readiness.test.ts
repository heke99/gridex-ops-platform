import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ current: null as unknown as import('./fixtures/postgrest-memory').MemoryDatabase }))
vi.mock('@/lib/supabase/service', async () => {
  const { memoryDatabase, memoryClient } = await import('./fixtures/postgrest-memory')
  db.current = memoryDatabase()
  return { supabaseService: memoryClient(db.current) }
})
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => ({ userId: 'admin' }) }))
vi.mock('@/app/admin/ediel/readiness/NewBusinessSection', () => ({ default: () => null }))
vi.mock('@/app/admin/ediel/readiness/actions', () => ({ runEdielClockHealthCheckAction: vi.fn(), saveAgtReadinessAction: vi.fn() }))
vi.mock('@/lib/tenant/edielPortalStatus', () => ({ readNewBusinessOverview: async () => [], readTestCompanies: async () => [] }))
import Page from '@/app/admin/ediel/readiness/page'

const render = async (page = '1') => renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ sida: page }) }))
const company = (id: string, status = 'active', lifecycle_status = 'active', is_active = true) => ({ id, status, lifecycle_status, is_active, name: 'Bolag ' + id })
beforeEach(() => {
  db.current.errors = {}
  db.current.tables = {
    companies: [company('A'), company('B', 'onboarding', 'onboarding', false),
      company('C', 'active', 'closing'), company('D', 'onboarding', 'suspended'), company('E', 'closed', 'closed'), company('F', 'paused')],
  }
})

it('ONB-13 tar med ett bolag under uppstart men aldrig stängda eller pausade bolag', async () => {
  const html = await render()
  expect(html).toContain('Bolag B (under uppstart)')
  expect(html).toContain('Bolag A')
  expect(html).not.toMatch(/Bolag [CDEF]/)
})

it('AGT-14 visar rätt bolag på varje rad, även efter den första sidan', async () => {
  const rows = Array.from({ length: 101 }, (_, n) => ({
    id: 'id' + n, created_at: String(n).padStart(3, '0'), company_id: n === 0 ? 'B' : 'A', actor_role: 'supplier', message_family: 'PRODAT',
    readiness_status: 'portal_ready', test_resource_name: 'Resurs ' + n, expires_at: '2099-01-01T00:00:00Z', released_at: null,
  }))
  db.current.tables.ediel_agt_readiness = rows
  db.current.tables.ediel_test_run_locks = [...rows, ...rows.map(row => ({ ...row, id: 'old' + row.id, created_at: '999', released_at: '2025-01-01' }))]
  const start = await render()
  expect(start).toContain('sida=2')
  expect(start).not.toContain('Resurs 0 ·')
  const last = await render('2')
  expect(last).toContain('Resurs 0 ·')
  expect(last.match(/Bolag B ·/g)).toHaveLength(2)
  expect(last).toContain('Föregående sida')
  expect(last).not.toContain('Nästa sida')
})

it('AGT-14 skiljer saknade uppgifter från fel vid läsning av bolag, status, lås och klocka', async () => {
  expect(await render()).toContain('Inga aktiva lås.')
  for (const table of ['companies', 'ediel_agt_readiness', 'ediel_test_run_locks', 'ediel_runtime_health_checks']) {
    db.current.errors[table] = { code: 'XX000', message: 'synthetic_failure' }
  }
  const html = await render()
  expect(html).not.toMatch(/synthetic_failure|Inga aktiva lås|registrerad ännu/)
  for (const item of ['Bolagen', 'Teststatusen', 'Testlåsen', 'Klockkontrollen']) expect(html).toContain(item + ' kunde inte läsas')
})

it('visar svenska förberedelser för aktörstest och förklarar hur en osäker klocka kontrolleras', async () => {
  db.current.tables.ediel_runtime_health_checks = [{
    id: 'prov', status: 'warning', measured_offset_ms: null, checked_at: '2026-12-01T10:00:00Z',
  }]
  const html = await render()
  expect(html).toContain('Spara förberedelserna')
  expect(html).toContain('Kontrollera klockan igen')
  expect(html).toContain('value="supplier">Elhandlare')
  expect(html).not.toMatch(/>Spara readiness|>System clock health|>AGT readiness|warning ·|>energy_service_company/)
})
