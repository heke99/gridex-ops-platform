// r4456 24.2
import { beforeEach, expect, it, vi } from 'vitest'
import { isCustomerGridOwner } from '@/lib/grid-owners/customerGridOwner'
import { createFakeDb } from './helpers/poaMailFakeDb'
import { listIntakeGridOwners, listIntakePriceAreas } from '@/lib/grid-owners/intakeGridOwners'

vi.mock('server-only', () => ({}))
const access = vi.hoisted(() => vi.fn())
vi.mock('@/lib/admin/guards', () => ({ requireCompanyOperationalActionAccess: access }))
const read = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: read, rpc } }))

const actors = ['principal-a', 'principal-b', 'own-trade']
function owner(id: string, company: string | null, edielId = '51001') {
  return { grid_owner_id: id, company_id: company, name: 'Nät ' + id, ediel_id: edielId,
    is_active: true, lifecycle_status: 'active', excluded_from_electricity_scope: false,
    can_start_supplier_switch: true, is_electricity_grid_owner_scope: true,
    certificate_fingerprint_sha256: 'private', communication_email: 'private@example.invalid',
  }
}
beforeEach(() => {
  read.mockReset()
  access.mockReset().mockResolvedValue({ companyId: actors[0], userId: 'operator' })
  const db = createFakeDb({ price_areas: [{ code: 'SE3', name: 'Område', sort_order: 3 }], gridex_verified_grid_owners_v: [
    ...actors.map(id => owner(id, id)),
    owner('gemensam', null), owner('gemensam', null),
    { ...owner('ingen rutt', null), can_start_supplier_switch: false },
    { ...owner('spärrad', actors[0]), lifecycle_status: 'blocked' },
    owner('utanför format', null, '1234'),
    ...Array.from({ length: 250 }, () => owner('dubbel', null)), owner('dubbel', null, '51002'),
  ] })
  read.mockImplementation(db.client.from)
  rpc.mockReset().mockImplementation(async (name, { p_company_id, p_grid_owner_id }) => {
    expect(name).toBe('ediel_verified_intake_grid_owners_v1')
    expect(p_grid_owner_id).toBeNull()
    // The test port keeps all original eligibility predicates. The live SQL
    // and its extra restrictions run in ediel-verified-grid-owner-link.
    const options = db.tables.gridex_verified_grid_owners_v as ReturnType<typeof owner>[]
    return { data: options.filter(row => (row.company_id === null || row.company_id === p_company_id) && isCustomerGridOwner(row))
      .map(row => ({ ...row, id: row.grid_owner_id, edielId: row.ediel_id })), error: null }
  })
})

it.each(actors)('visar enbart id och namn för egna och gemensamma verifierade nät i %s', async companyId => {
  access.mockResolvedValue({ companyId, userId: 'operator' })
  const list = await listIntakeGridOwners(companyId, 'operator')
  expect(access).toHaveBeenCalledWith(companyId, { anyOf: ['customers.write', 'customers.register'] })
  expect(await listIntakePriceAreas(companyId, 'operator')).toEqual([{ code: 'SE3', name: 'Område' }])
  expect(list).toHaveLength(2)
  expect(list).toEqual(expect.arrayContaining([
    { id: companyId, name: 'Nät ' + companyId },
    { id: 'gemensam', name: 'Nät gemensam' },
  ]))
})

it.each([{companyId: actors[1], userId: 'operator'}, {companyId: actors[0], userId: 'other'}, null])(
  'läser ingenting när aktör, bolag eller medlemskap inte längre stämmer (%#)', async actor => {
    if (actor) access.mockResolvedValue(actor)
    else access.mockRejectedValue(new Error('Forbidden'))
    await expect(listIntakeGridOwners(actors[0], 'operator')).rejects.toThrow('Forbidden')
    await expect(listIntakePriceAreas(actors[0], 'operator')).rejects.toThrow('Forbidden')
    expect(read).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })
