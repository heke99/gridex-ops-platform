// OPS-170, PROD-240, PROD-241
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, max: 1000, failAfter: false }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageAccess: async () => ({ companyId: 'c', isPlatformAdmin: false }) }))
vi.mock('@/app/admin/ediel/energy-sharing/actions', () => ({ registerEnergySharingCaseAction: vi.fn(), transitionEnergySharingCaseAction: vi.fn(), addEnergySharingPointAction: vi.fn(), setEnergySharingStartAction: vi.fn(), linkEnergySharingServiceAction: vi.fn() }))
vi.mock('@/app/admin/ediel/energy-sharing/pair-review-actions', () => ({ savePairReview: vi.fn() }))
vi.mock('@/app/admin/ediel/energy-sharing/point-test-actions', () => ({ savePointTest: vi.fn() }))
vi.mock('@/app/admin/ediel/energy-sharing/s-mode-actions', () => ({ recordSModeActivationAction: vi.fn(), revokeSModeActivationAction: vi.fn(), decideSModeInboundAction: vi.fn(), decideSModeRetroactiveAction: vi.fn(), decideSModeRepeatHoldAction: vi.fn(), createSModeRequestAction: vi.fn(), handOffSModeRequestAction: vi.fn(), withdrawSModeRequestAction: vi.fn(), handOffSModeEndAction: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  rpc: async (name: string) => ({ data: name === 'gridex_energy_sharing_link_overview_v1' ? null : [], error: null }),
  from: (table: string) => {
    let rows = [...(io.tables[table] ?? [])], limit = Infinity, after = false
    const q: Record<string, unknown> = {
      select: () => q, is: () => q,
      eq: (key: string, value: unknown) => { rows = rows.filter(row => !(key in row) || row[key] === value); return q },
      in: (key: string, values: unknown[]) => { rows = rows.filter(row => values.includes(row[key])); return q },
      gt: (key: string, value: string) => { after = true; rows = rows.filter(row => String(row[key]) > value); return q },
      order: (key: string, own?: { ascending?: boolean }) => { rows.sort((a, b) => String(a[key]).localeCompare(String(b[key])) * (own?.ascending === false ? -1 : 1)); return q },
      limit: (n: number) => { limit = n; return q },
      then: (done: (value: unknown) => unknown) => Promise.resolve(io.failAfter && after ? { data: null, error: { message: 'nere' } }
        : { data: rows.slice(0, Math.min(limit, io.max)), error: null, count: rows.length }).then(done),
    }
    return q
  } }) }))
import EnergySharingPage from '@/app/admin/ediel/energy-sharing/page'

const own = (n: number) => String(n).padStart(6, '0')
function register(cases: number, outputs: number) {
  io.tables = { energy_sharing_cases: Array.from({ length: cases }, (_, i) => ({ id: `case-${own(i)}`, company_id: 'c', metering_point_id: `7359${own(i)}`, status: 'bekraftad', notified_at: '2027-01-01T10:00:00Z' })), energy_sharing_case_points: [] }
  // Inmatningen först och uttagen sist i id-ordning: den gamla gränsen skar mellan parterna.
  for (let i = 0; i < cases; i++) for (let p = 0; p <= outputs; p++) io.tables.energy_sharing_case_points.push({ id: `${p ? 'b' : 'a'}-${own(i)}-${p}`, company_id: 'c', case_id: `case-${own(i)}`,
    metering_point_id: `P${own(i)}-${p}`, point_type: p ? 'uttag' : 'inmatning', share: '0.1', valid_from: '2027-01-01', valid_to: null })
}
const html = async () => renderToStaticMarkup(await EnergySharingPage({ searchParams: Promise.resolve({}) }))
const incomplete = (page: string) => page.split('Registrera både inmatning och uttag före prövning.').length - 1
beforeEach(() => { io.max = 1000; io.failAfter = false })

it.each([[200, 5, 1000], [200, 6, 1000], [30, 5, 100]])('%i ärenden med %i uttag och radgräns %i visar alla par', async (cases, outputs, max) => {
  register(cases, outputs); io.max = max
  const page = await html()
  expect(incomplete(page)).toBe(0)
  expect(page.split('Pröva andel av uppmätt inmatning').length - 1).toBe(cases)
}, 30_000)
it('ett litet register fungerar som förut och ett verkligt saknat uttag syns', async () => {
  register(2, 1); io.tables.energy_sharing_case_points = io.tables.energy_sharing_case_points.filter(row => row.id !== 'b-000001-1')
  expect(incomplete(await html())).toBe(1)
})
it('ett fel mitt i läsningen visar läsfel och föreslår ingen registrering av par', async () => {
  register(200, 5); io.failAfter = true
  const page = await html()
  expect(page).toContain('Ingående punkter kunde inte läsas.')
  expect(incomplete(page)).toBe(0)
})
it('ett öppet ärende syns även bakom 200 nyare avslutade', async () => {
  register(1, 1)
  io.tables.energy_sharing_cases[0].notified_at = '2026-12-01T10:00:00Z'
  for (let i = 0; i < 200; i++) io.tables.energy_sharing_cases.push({ id: `done-${own(i)}`, company_id: 'c', metering_point_id: `9${own(i)}`, status: 'avslutad', notified_at: '2027-02-01T10:00:00Z' })
  expect(await html()).toContain('735900000')
})
it('delad period: varje giltighetssegment för samma punkt visas', async () => {
  register(1, 1)
  io.tables.energy_sharing_case_points[1].valid_to = '2027-03-31'
  io.tables.energy_sharing_case_points.push({ ...io.tables.energy_sharing_case_points[1], id: 'c-1', valid_from: '2027-04-01', valid_to: null })
  const page = await html()
  expect(page).toContain('2027-01-01 – 2027-03-31'); expect(page).toContain('2027-04-01 –')
})
