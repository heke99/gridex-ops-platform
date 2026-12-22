// Ellagen 9 kap. 12 § / elmarknadslagen 12 kap. 8 §: an imported contract follows the same rule for the
// break fee as one entered by hand, also when only the offer says what kind of contract it is.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const A = 'aaaaaaaa-0000-4000-8000-000000000001', B = 'bbbbbbbb-0000-4000-8000-000000000001'
const OFFER_A = 'aaaaaaaa-0000-4000-8000-000000000002', OFFER_B = 'bbbbbbbb-0000-4000-8000-000000000002'
const io = vi.hoisted(() => ({ companyId: '', onboard: vi.fn(), inserted: [] as Array<{ table: string; row: Record<string, unknown> }>, stored: null as Record<string, unknown> | null, offer: {} as Record<string, unknown> }))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/customers/adminIntakeScope', () => ({
  requireAdminCustomerIntakeContext: async () => ({ actor: { userId: 'staff', permissions: ['customers.write'] }, companyId: io.companyId }),
}))
vi.mock('@/lib/customers/matchingService', () => ({ matchCustomerIdentity: async () => ({ candidates: [] }) }))
vi.mock('@/lib/grid-owners/platformGridOwnerResolver', () => ({ normalizeGridOwnerIdToOps: async () => ({ opsGridOwnerId: null }) }))
vi.mock('@/lib/customer-contracts/db', () => ({
  getContractOfferById: async (id: string, companyId: string) => (id === OFFER_A && companyId === A) || (id === OFFER_B && companyId === B)
    ? { id, company_id: companyId, name: 'Test', contract_type: 'variable_monthly', spot_markup_ore_per_kwh: 5, fixed_price_ore_per_kwh: 90, default_binding_months: 0, default_notice_months: 1, commercial_snapshot: {}, ...io.offer }
    : null,
}))
vi.mock('@/lib/customers/canonicalOnboarding', async (original) => ({
  ...await original<typeof import('@/lib/customers/canonicalOnboarding')>(), onboardCustomerGraph: io.onboard,
}))
vi.mock('@/lib/intakes/customerApplicationIntakes', () => ({
  getOrCreateCustomerApplicationIntake: async () => ({ created: true, intake: null }),
  completeCustomerApplicationIntake: vi.fn(), failCustomerApplicationIntake: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  const filters: Record<string, unknown> = {}
  const query: Record<string, unknown> = {
    insert: (row: Record<string, unknown>) => { io.inserted.push({ table, row }); return query },
    maybeSingle: async () => ({ data: table === 'customer_import_rows' && io.stored
      ? (filters.company_id === io.stored.company_id ? io.stored : null) : { id: 'stored-id' }, error: null }),
    single: async () => ({ data: { id: 'stored-id' }, error: null }),
    eq: (key: string, value: unknown) => { filters[key] = value; return query },
    then: (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null }),
  }
  for (const method of ['select', 'update', 'is', 'or', 'ilike', 'limit', 'in']) query[method] = () => query
  return query
} } }))

import { commitCustomerImportAction } from '@/app/admin/customers/actions'
import { initialCustomerImportActionState } from '@/app/admin/customers/actionState'

const HEADERS = 'customer_type;first_name;last_name;personal_number;email;facility_id;meter_point_id;grid_owner_name;grid_area_code;contract_offer_id;expected_start_date;fullmakt;kundbekraftelse'
const values = (offer: string) => `private;Test;Kund;19121212-1212;kund@example.invalid;735999260744000001;735999260744000018;Syntetiska nät;STH;${offer};2027-03-01;signed;confirmed`
const form = (header: string, value: string, offer = OFFER_A) => {
  const data = new FormData()
  data.set('bulkPayload', `${HEADERS};${header}\n${values(offer)};${value}`)
  return data
}
const contractSent = () => (io.onboard.mock.calls[0][0] as { company_id: string; contract: Record<string, unknown> })

beforeEach(() => {
  io.companyId = A
  io.inserted.length = 0
  io.stored = null
  io.offer = {}
  io.onboard.mockReset().mockRejectedValue(new Error('stop after command'))
})

describe('the break fee in the bulk import', () => {
  const run = (header: string, value: string) => commitCustomerImportAction(initialCustomerImportActionState, form(header, value))

  it.each<[string, Record<string, unknown>, string, string]>([
    ['a variable price offer', { default_binding_months: 12 }, 'break_fee_sek;override_reason', '500;Enligt offert'],
    ['a fixed price offer without a term', { contract_type: 'fixed' }, 'break_fee_sek;override_reason', '500;Enligt offert'],
    ['a mixed offer without a fixed share', { contract_type: 'mixed', default_binding_months: 12, commercial_snapshot: { portfolio_method: { mix_shares: { spot_percent: 50, portfolio_percent: 50, fixed_percent: 0 } } } }, 'break_fee_sek;override_reason', '500;Enligt offert'],
    ['a variable type in the row over a fixed offer', { contract_type: 'fixed', default_binding_months: 12 }, 'break_fee_sek;contract_type_override;override_reason', '500;variable_monthly;Test av annan typ'],
  ])('refuses the amount for %s and creates nothing', async (_name, offer, header, value) => {
    io.offer = offer
    const result = await run(header, value)
    expect(io.onboard).not.toHaveBeenCalled()
    expect(result.createdRows ?? 0).toBe(0)
    expect(JSON.stringify([result, io.inserted])).toMatch(/brytavgift bara finnas i/)
  })

  it('asks for a reason when the amount differs from the offer', async () => {
    io.offer = { contract_type: 'fixed', default_binding_months: 12 }
    await run('break_fee_sek', '500')
    expect(io.onboard).not.toHaveBeenCalled()
    expect(JSON.stringify(io.inserted)).toMatch(/Ange orsak när pris eller villkor ändras/)
  })

  it.each<[string, Record<string, unknown>, string, string, number | null]>([
    ['fixed price with the term of the offer', { contract_type: 'fixed', default_binding_months: 12 }, 'break_fee_sek;override_reason', '500;Enligt offert', 500],
    ['fixed price with the term of the row', { contract_type: 'fixed' }, 'break_fee_sek;binding_months;override_reason', '500;24;Enligt offert', 500],
    ['no amount', {}, 'break_fee_sek', '', null],
    ['zero', {}, 'break_fee_sek;override_reason', '0;Enligt offert', 0],
  ])('keeps it for %s', async (_name, offer, header, value, expected) => {
    io.offer = offer
    await run(header, value)
    expect(io.onboard).toHaveBeenCalledOnce()
    expect((io.onboard.mock.calls[0][0] as { contract: Record<string, unknown> }).contract.break_fee_sek).toBe(expected)
  })

  it.each([['binding_months', '36'], ['notice_months', '3'], ['notice_days', '14']])('asks for a reason when %s differs from the offer, also in the import', async (header, value) => {
    io.offer = { default_binding_months: 12, default_notice_months: 1 }
    await run(header, value)
    expect(io.onboard).not.toHaveBeenCalled()
    expect(JSON.stringify(io.inserted)).toMatch(/Ange orsak när pris eller villkor ändras/)
  })

  it('takes the terms of the offer as no change', async () => {
    io.offer = { default_binding_months: 12, default_notice_months: 1 }
    await run('binding_months;notice_months', '12;1')
    expect(contractSent().contract).toMatchObject({ source_type: 'catalog', binding_months: 12, notice_months: 1 })
  })
})
