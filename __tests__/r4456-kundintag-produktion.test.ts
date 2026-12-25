// r4456: NY.60, PB.02
// The real customer intake up to the graph command. The import uses the same function. The database barrier has its own
// tests in r4456-produktion-installningar-sql.test.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const A = 'company-a', B = 'company-b'
const io = vi.hoisted(() => ({ open: new Set<unknown>(), commands: [] as Array<{ company_id: string; contract: Record<string, unknown> | null; metering_point?: unknown }> }))
/** No customer is registered yet, so every lookup is empty. */
const empty = vi.hoisted(() => () => { const query: Record<string, unknown> = new Proxy({}, { get: (_target, key) => key === 'then' ? (resolve: (value: unknown) => void) => resolve({ data: [], error: null }) : () => query }); return query })
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: empty, rpc: async (name: string, args: Record<string, unknown>) => {
  if (name !== 'ediel_production_offer_open_v1') throw Error(`unexpected ${name}`)
  return { data: io.open.has(args.p_company_id), error: null }
} } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-contracts/autoSendSigningLink', () => ({ autoSendSigningLinkAfterCreate: vi.fn() }))
vi.mock('@/lib/customers/matchingService', () => ({ matchCustomerIdentity: async () => ({ candidates: [] }) }))
vi.mock('@/lib/grid-owners/platformGridOwnerResolver', () => ({ normalizeGridOwnerIdToOps: async () => ({ opsGridOwnerId: null }) }))
vi.mock('@/lib/customers/canonicalOnboarding', async original => ({ ...await original<Record<string, unknown>>(),
  onboardCustomerGraph: async (command: never) => { io.commands.push(command); throw Error('command captured') } }))
vi.mock('@/lib/customer-contracts/db', async original => ({ ...await original<Record<string, unknown>>(),
  getContractOfferById: async (offerId: string, companyId: string) => companyId === A ? { id: offerId, company_id: A, energy_direction: offerId, contract_type: 'variable_monthly', name: 'Syntetiskt' } : null }))
import { createCustomerGraph } from '@/app/admin/customers/actions.part-2'

const intake = (values: Record<string, unknown>, company = A) => createCustomerGraph({ companyId: company, actorUserId: 'staff-a', customerType: 'private', firstName: 'Syntet', lastName: 'Testsson',
  email: 'syntet@example.test', country: 'SE', optionalFeeLines: [], contractStatus: 'draft', contractTypeOverride: 'variable_monthly', spotMarkupOrePerKwh: 0, overrideReason: 'Syntetiskt prov', ...values } as never)
beforeEach(() => { io.open.clear(); io.commands = [] })

describe('a customer specific contract for a production facility', () => {
  it('is refused while production contracts are off, before anything is written', async () => {
    await expect(intake({ siteType: 'production' })).rejects.toThrow('Nya avtal om elproduktion är avstängda'); expect(io.commands).toEqual([])
  })
  it('is saved as production while they are on, for the own company only', async () => {
    io.open.add(A)
    await expect(intake({ siteType: 'production' })).rejects.toThrow('command captured'); expect(io.commands[0].contract).toMatchObject({ energy_direction: 'production' })
    await expect(intake({ siteType: 'production' }, B)).rejects.toThrow('Nya avtal om elproduktion är avstängda'); expect(io.commands).toHaveLength(1)
  })
  it('does not stop a consumption contract, or a production facility without a contract', async () => {
    await expect(intake({ siteType: 'consumption' })).rejects.toThrow('command captured'); expect(io.commands[0].contract).not.toHaveProperty('energy_direction')
    await expect(intake({ siteType: 'production', contractTypeOverride: null })).rejects.toThrow('command captured'); expect(io.commands[1].contract).toBeNull()
  })
  it('is refused with its own reason when the offer is for the other kind of facility, whether production is on or off', async () => {
    for (const open of [false, true]) {
      if (open) io.open.add(A)
      for (const [offer, siteType] of [['consumption', 'production'], ['production', 'consumption'], ['production', 'mixed'], ['production', undefined]]) {
        await expect(intake({ contractOfferId: offer, siteType })).rejects.toThrow('Anläggningens typ stämmer inte med det valda avtalet')
      }
    }
    await expect(intake({ contractOfferId: 'consumption', siteType: 'production' }, B)).rejects.toThrow('Det valda avtalet finns inte för bolaget')
    expect(io.commands).toEqual([])
    await expect(intake({ contractOfferId: 'consumption', siteType: 'consumption' })).rejects.toThrow('command captured')
    await expect(intake({ contractOfferId: 'production', siteType: 'production' })).rejects.toThrow('command captured')
    await expect(intake({ contractOfferId: 'consumption', siteType: 'mixed', meterPointId: '735999900000000017' })).rejects.toThrow('command captured'); expect(io.commands.at(-1)!.metering_point).toMatchObject({ measurement_type: 'consumption' })
    expect(io.commands.map(command => command.contract?.energy_direction)).toEqual([undefined, 'production', undefined])
  })
})

it('binds only an identical, valid Swedish facility and point on new intake for a subsequent Z04', async () => {
  const valid = '735999888000000017'
  const invalid = '735999888000000018'
  const create = async (facilityId: string | null, meterPointId: string, duplicateResolution?: string) => {
    await expect(intake({ facilityId, meterPointId, duplicateResolution, siteType: 'consumption' }))
      .rejects.toThrow('command captured')
    const point = io.commands.at(-1)!.metering_point
    expect(point).toMatchObject({ meter_point_id: meterPointId, metering_point_id: meterPointId })
    return point
  }
  expect(await create(valid, valid)).toMatchObject({ ediel_metering_point_id: valid })
  expect(await create(valid, '735999888000000024')).not.toHaveProperty('ediel_metering_point_id')
  expect(await create(null, valid)).not.toHaveProperty('ediel_metering_point_id')
  expect(await create(invalid, invalid)).not.toHaveProperty('ediel_metering_point_id')
  expect(await create(valid, valid, 'update_existing')).not.toHaveProperty('ediel_metering_point_id')
})
