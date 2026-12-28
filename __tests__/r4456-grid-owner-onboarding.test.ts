// r4456 24.2
import { beforeEach, expect, it, vi } from 'vitest'
import { isCustomerGridOwner } from '@/lib/grid-owners/customerGridOwner'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'
import { intakeGridOwnerEdielId, normalizeGridOwnerIdToOps } from '@/lib/grid-owners/platformGridOwnerResolver'

let db: FakeDb
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() {
  return { ...db.client, rpc: async (name: string, args: { p_company_id: string; p_grid_owner_id: string }) => {
    expect(name).toBe('ediel_verified_intake_grid_owners_v1')
    const rows = db.tables.gridex_verified_grid_owners_v as (Parameters<typeof isCustomerGridOwner>[0] & {
      grid_owner_id: string; company_id: string | null
    })[]
    return { data: rows.filter(row => (row.company_id === null || row.company_id === args.p_company_id)
      && row.grid_owner_id === args.p_grid_owner_id && isCustomerGridOwner(row))
      .map(row => ({ id: row.grid_owner_id, name: 'Nät', edielId: row.ediel_id })), error: null }
  } }
} }))

const companies = ['principal-a', 'principal-b', 'own-trade']
const verified = {
  company_id: null, is_active: true, ediel_id: '91100', lifecycle_status: 'active',
  is_electricity_grid_owner_scope: true, can_start_supplier_switch: true, excluded_from_electricity_scope: false,
}
const invalid = [{ is_active: false }, { lifecycle_status: 'blocked' }, { excluded_from_electricity_scope: true },
  { is_electricity_grid_owner_scope: false }, { can_start_supplier_switch: false }, { ediel_id: null }]
const normalize = (companyId: string, gridOwnerId: string) => normalizeGridOwnerIdToOps({ companyId, gridOwnerId })

beforeEach(() => {
  const owners = [...companies.map(company_id => ({ id: 'ops-' + company_id, company_id })),
    { id: 'shared', company_id: null }, ...invalid.map((_, i) => ({ id: 'invalid-' + i, company_id: null }))]
  db = createFakeDb({
    grid_owners: owners,
    platform_grid_owners: owners.map(({ id }) => ({ id: 'link-' + id, ops_grid_owner_id: id })),
    gridex_verified_grid_owners_v: [
      ...companies.map(company_id => ({ ...verified, grid_owner_id: 'ops-' + company_id, company_id })),
      { ...verified, grid_owner_id: 'shared', can_start_supplier_switch: false },
      { ...verified, grid_owner_id: 'shared' },
      { ...verified, grid_owner_id: 'uncertain', ediel_id: '91101' },
      { ...verified, grid_owner_id: 'uncertain', ediel_id: '91102' },
      ...invalid.map((row, i) => ({ ...verified, ...row, grid_owner_id: 'invalid-' + i })),
    ],
  })
})

it.each(companies)('behåller gemensam verifierad nätägare och bara rätt bolags egna rader för %s', async company => {
  for (const prefix of ['', 'link-']) {
    expect((await normalize(company, prefix + 'shared')).opsGridOwnerId).toBe('shared')
    for (const id of companies) {
      expect((await normalize(company, prefix + 'ops-' + id)).opsGridOwnerId).toBe(id === company ? 'ops-' + id : null)
    }
    for (const index of invalid.keys()) {
      expect((await normalize(company, prefix + 'invalid-' + index)).opsGridOwnerId).toBeNull()
    }
  }
})

it.each(companies)('hämtar bara ett entydigt Ediel-id från rätt nätägare vid intag i %s', async company => {
  expect(await intakeGridOwnerEdielId(company, 'shared')).toBe('91100')
  expect(await intakeGridOwnerEdielId(company, 'uncertain')).toBeNull()
  for (const id of companies) {
    expect(await intakeGridOwnerEdielId(company, 'ops-' + id)).toBe(id === company ? '91100' : null)
  }
  for (const index of invalid.keys()) expect(await intakeGridOwnerEdielId(company, 'invalid-' + index)).toBeNull()
})
