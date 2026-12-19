// ediel-defect: S12-ROUTE-ROLE (rättningsplanen 2026-12-07, steg 12)
// routeMaterializer läser rollen ur tenant_actor_roles, inte ur ediel_actor_settings.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ tables: [] as string[], rows: [] as Array<Record<string, unknown>> }))
vi.mock('@/lib/supabase/service', () => {
  const chain = (table: string) => {
    io.tables.push(table)
    const data = table === 'tenant_actor_roles' ? io.rows : []
    const result = { data, count: data.length, error: null }
    const q: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'not', 'limit', 'order', 'in', 'is']) q[m] = () => q
    q.maybeSingle = async () => ({ data: null, error: null })
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve)
    return q
  }
  return { supabaseService: { from: (table: string) => chain(table), rpc: vi.fn() } }
})

import { candidateCompanyIdsForTest, companyIdsFromTenantRoles, tenantRoleMatches } from '@/lib/ediel/routeMaterializer'

const at = new Date('2026-12-20T00:00:00Z')

beforeEach(() => { io.tables = []; io.rows = [] })

describe('roll per bolag ur tenant_actor_roles', () => {
  it('PRODAT kräver elhandlarroll; andra familjer tar alla roller', () => {
    expect(tenantRoleMatches({ company_id: 'a', role_code: 'electricity_supplier' }, 'PRODAT')).toBe(true)
    expect(tenantRoleMatches({ company_id: 'a', role_code: 'DDQ' }, 'prodat')).toBe(true)
    expect(tenantRoleMatches({ company_id: 'a', role_code: 'energy_service_company' }, 'PRODAT')).toBe(false)
    expect(tenantRoleMatches({ company_id: 'a', role_code: 'energy_service_company' }, 'UTILTS')).toBe(true)
  })

  it('väljer bara bolag med giltig roll vid tidpunkten', () => {
    const rows = [
      { company_id: 'x', role_code: 'electricity_supplier', valid_from: '2026-12-15T00:00:00Z', valid_to: null },
      { company_id: 'y', role_code: 'electricity_supplier', valid_from: '2027-01-01T00:00:00Z', valid_to: null },
      { company_id: 'z', role_code: 'electricity_supplier', valid_from: '2026-01-01T00:00:00Z', valid_to: '2026-12-01T00:00:00Z' },
      { company_id: 'w', role_code: 'energy_service_company', valid_from: '2026-01-01T00:00:00Z', valid_to: null },
      { company_id: null, role_code: 'electricity_supplier' },
      { company_id: 'x', role_code: 'ddq' },
    ]
    expect(companyIdsFromTenantRoles(rows, 'PRODAT', at)).toEqual(['x'])
    expect(companyIdsFromTenantRoles(rows, 'UTILTS', at)).toEqual(['w', 'x'])
  })

  it('kandidatbolagen läses ur tenant_actor_roles och inte ur ediel_actor_settings', async () => {
    io.rows = [{ company_id: 'x', role_code: 'electricity_supplier', valid_from: '2026-01-01T00:00:00Z', valid_to: null },
      { company_id: 'w', role_code: 'energy_service_company', valid_from: '2026-01-01T00:00:00Z', valid_to: null }]
    expect(await candidateCompanyIdsForTest({ environment: 'test', messageFamily: 'PRODAT' })).toEqual(['x'])
    expect(io.tables).toEqual(['tenant_actor_roles'])
    expect(await candidateCompanyIdsForTest({ gridOwnerCompanyId: 'g', environment: 'test', messageFamily: 'PRODAT' })).toEqual(['g'])
  })
})
