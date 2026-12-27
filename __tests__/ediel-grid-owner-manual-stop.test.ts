import { beforeEach, describe, expect, it, vi } from 'vitest'
import { saveCommunicationRoute } from '@/lib/cis/db-routes'
import { saveCommunicationRouteAction } from '@/app/admin/cis/actions'
import { quickFixEdielRouteActivationAction, saveEdielCommunicationRouteAction } from '@/app/admin/ediel/routes/actions'

type Row = Record<string, unknown>
const company = '10000000-0000-4000-8000-000000000001'
const other = '10000000-0000-4000-8000-000000000002'
const routeId = '20000000-0000-4000-8000-000000000001'
const owner = '30000000-0000-4000-8000-000000000001'
const io = vi.hoisted(() => ({ from: vi.fn(), audit: vi.fn(), invalidate: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminActionAccess: async () => ({ userId: 'admin' }), isPlatformAdminContext: () => true,
}))
vi.mock('@/lib/tenant/scope', () => ({
  requireOperationalCompanyId: async () => company, getOperationalCompanyScope: async () => ({ companyId: company }),
}))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'admin' } } }) }, from: io.from,
}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from } }))
vi.mock('@/lib/cis/db-shared', () => ({}))
vi.mock('@/lib/cis/db-outbound', () => ({}))
vi.mock('@/lib/cis/db-data', () => ({}))
vi.mock('@/lib/masterdata/db', () => ({}))
vi.mock('@/lib/operations/db', () => ({}))
vi.mock('@/lib/operations/types', () => ({}))
vi.mock('@/lib/ediel/orchestrator', () => ({}))
vi.mock('@/lib/cis/edielAutomation', () => ({}))
vi.mock('@/app/admin/operations/control-actions', () => ({}))
vi.mock('@/lib/tenant/adminScope', () => ({}))
vi.mock('@/lib/cis/bulkMeteringCoverage', () => ({}))
vi.mock('@/lib/ediel/core/actorRegistry', () => ({}))
vi.mock('@/lib/ediel/config', () => ({}))
vi.mock('@/lib/ediel/gridOwnerTransport', () => ({}))
vi.mock('@/lib/ediel/partyRegistry', () => ({}))
vi.mock('@/lib/ediel/testing/retestInvalidation', () => ({ invalidateEdielAgtReadiness: io.invalidate }))
vi.mock('@/lib/ediel/db', () => ({ getEdielRouteProfileByCommunicationRouteId: async () => ({
  company_id: company, communication_route_id: routeId, message_family: 'UTILTS', environment: 'production',
  is_enabled: true, is_production_ready: true, production_mode: 'live',
}) }))

let route: Row
let edits: Row[]
let concurrent: Row

// READ returns a snapshot. Apply a competing write just before evaluating
// the actual UPDATE filters, even when updated_at happens to be unchanged.
function storage(table: string) {
  if (table === 'audit_logs') return { insert: io.audit }
  if (table !== 'communication_routes') throw Error('Unexpected access to ' + table)
  let patch: Row | null = null
  let fields = '*'
  const filters = new Map<string, unknown>()
  const query = {
    select(value: string) { fields = value; return query },
    eq(key: string, value: unknown) { expect(value).not.toBeNull(); filters.set(key, value); return query },
    is(key: string, value: null) { filters.set(key, value); return query },
    update(value: Row) { patch = value; return query },
    async maybeSingle() {
      expect(filters.get('id')).toBe(routeId)
      expect(filters.has('company_id')).toBe(true)
      if (patch) Object.assign(route, concurrent)
      if ([...filters].some(([key, value]) => route[key] !== value)) return { data: null, error: null }
      if (patch) {
        edits.push(patch)
        Object.assign(route, patch)
      }
      const data = fields === '*' ? { ...route } : Object.fromEntries(fields.split(',').map(key => [key, route[key]]))
      return { data, error: null }
    },
  }
  return query
}

beforeEach(() => {
  vi.clearAllMocks()
  io.from.mockImplementation(storage)
  io.audit.mockResolvedValue({ error: null })
  edits = []
  concurrent = {}
  route = {
    id: routeId, company_id: company, route_name: 'Nät', is_active: false, environment_type: 'production',
    route_scope: 'meter_values', route_type: 'ediel_partner', target_system: 'production_ediel',
    grid_owner_id: owner, market_party_role: 'grid_owner', route_group: 'grid_owner', updated_at: '2021-01-01T00:00:00Z',
  }
})

function form(overrides: Record<string, string> = {}) {
  const values = new FormData()
  for (const [k, v] of Object.entries({
    id: routeId, routeId, route_name: 'Nytt namn', is_active: 'on', activateRoute: 'true', route_scope: 'meter_values',
    route_type: 'ediel_partner', grid_owner_id: owner, target_system: 'production_ediel', ...overrides,
  })) values.set(k, v)
  return values
}

function untouched() {
  expect(edits).toEqual([])
  expect(io.audit).not.toHaveBeenCalled()
  expect(io.invalidate).not.toHaveBeenCalled()
}

const stop = 'ordinarie kontrollen'
const saves = [
  { name: 'Ediel', action: saveEdielCommunicationRouteAction },
  { name: 'CIS', action: saveCommunicationRouteAction },
]

describe.each([...saves, { name: 'Snabbval', action: quickFixEdielRouteActivationAction }])('$name', ({ action }) => {
  it('kan inte öppna en pausad nätägarkanal med en fortsatt godkänd profil', async () => {
    await expect(action(form())).rejects.toThrow(stop)
    expect(route.is_active).toBe(false)
    untouched()
  })
  it('låter en samtidig paus vinna och avbryter innan följdskrivningar', async () => {
    route.is_active = true
    concurrent = { is_active: false }
    await expect(action(form())).rejects.toThrow('Vägen har ändrats')
    expect(route.is_active).toBe(false)
    untouched()
  })
  it('skriver inte till ett annat bolag', async () => {
    route.company_id = other
    await expect(action(form())).rejects.toThrow('annat bolag')
    untouched()
  })
  it('kan inte öppna en annan väg som just blivit en nätägarväg', async () => {
    route.grid_owner_id = route.route_group = route.market_party_role = null
    concurrent = { route_group: 'grid_owner' }
    await expect(action(form({ grid_owner_id: '' }))).rejects.toThrow('Vägen har ändrats')
    expect(route.is_active).toBe(false)
    untouched()
  })
})

describe.each(saves)('$name sparar', ({ name, action }) => {
  it.each([['route_scope', 'supplier_switch'], ['grid_owner_id', ''], ['route_type', 'file_export'],
    ['target_system', 'partner_system']])('kan inte klassificera om en stängd väg via %s', async (key, value) => {
    for (const is_active of ['true', 'false']) {
      await expect(action(form({ [key]: value, is_active }))).rejects.toThrow(stop)
    }
    untouched()
  })
  it('kan fortfarande pausa vägen och spara anteckningar utan att öppna den', async () => {
    route.is_active = true
    await action(form({ is_active: '' }))
    await action(form({ is_active: '', route_notes: 'paus', notes: 'paus' }))
    expect(route).toMatchObject({ is_active: false, notes: 'paus' })
    expect(edits).toHaveLength(2)
    expect(name === 'Ediel' ? io.invalidate : io.audit).toHaveBeenCalledTimes(2)
  })
  it('kan aktivera en vanlig testväg', async () => {
    Object.assign(route, { environment_type: 'agt_test', target_system: 'test_ediel' })
    await action(form({ target_system: 'test_ediel' }))
    expect(route).toMatchObject({ company_id: company, is_active: true })
    expect(edits).toHaveLength(1)
  })
})

const input = {
  companyId: company, id: routeId, actorUserId: 'admin', routeName: 'Nät', isActive: true,
  routeScope: 'meter_values', routeType: 'ediel_partner', gridOwnerId: owner, targetSystem: 'production_ediel',
} as const

describe('Gemensam skrivning', () => {
  it.each(['grid_owner_id', 'market_party_role', 'route_group'])('känner igen enbart %s', async key => {
    const value = route[key]
    Object.assign(route, { grid_owner_id: null, market_party_role: null, route_group: null, [key]: value })
    await expect(saveCommunicationRoute({ ...input, gridOwnerId: key === 'grid_owner_id' ? owner : null })).rejects.toThrow(stop)
    untouched()
  })
  it('kan inte byta en vanlig aktiv väg till en skyddad nätägarväg', async () => {
    route.grid_owner_id = route.route_group = route.market_party_role = null
    route.is_active = true
    await expect(saveCommunicationRoute(input)).rejects.toThrow(stop)
    untouched()
  })
  it('kan inte skapa en ny aktiv produktionsväg från det vanliga formuläret', async () => {
    await expect(saveCommunicationRoute({ ...input, id: undefined })).rejects.toThrow(stop)
    untouched()
  })
  it('kan inte göra en tidigare bolagsväg global', async () => {
    await expect(saveCommunicationRoute({ ...input, companyId: null })).rejects.toThrow('annat bolag')
    untouched()
  })
  it('kan inte skriva om en kvittens till en vanlig kanal', async () => {
    route.route_scope = 'ediel_ack'
    await expect(saveCommunicationRoute(input)).rejects.toThrow('ordinarie prövningen')
    untouched()
  })
})
