// r4456: NY.12, Z03L-SANDFONSTER
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ graph: vi.fn(), earliest: vi.fn(), values: {} as Record<string, string> }))
vi.mock('server-only', () => ({}))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useActionState: (_action: unknown, initial: object) => [{ ...initial, values: io.values }, vi.fn(), false] }))
vi.mock('@/app/admin/customers/actions', () => ({ createCustomerAction: vi.fn() }))
vi.mock('@/app/admin/customers/[id]/actions', () => ({ createCustomerDataRequestPackageAction: vi.fn() }))
vi.mock('@/lib/website/customerApplicationShared', () => ({ calculatedEarliestStartDate: io.earliest }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => {
  const empty: Record<string, unknown> = new Proxy({}, { get: (_, key) => key === 'then'
    ? (resolve: (value: unknown) => void) => resolve({ data: [], error: null }) : () => empty })
  return empty
} } }))
vi.mock('@/lib/customer-contracts/autoSendSigningLink', () => ({ autoSendSigningLinkAfterCreate: vi.fn() }))
vi.mock('@/lib/customers/matchingService', () => ({ matchCustomerIdentity: async () => ({ candidates: [] }) }))
vi.mock('@/lib/grid-owners/platformGridOwnerResolver', () => ({ normalizeGridOwnerIdToOps: async () => ({ opsGridOwnerId: null }) }))
vi.mock('@/lib/customers/canonicalOnboarding', async original => ({ ...await original<Record<string, unknown>>(), onboardCustomerGraph: io.graph }))

import { buildCreateCustomerParams, getFormValues } from '@/app/admin/customers/actions.part-1'
import { createCustomerGraph } from '@/app/admin/customers/actions.part-2'
import { buildAdminIntakeIdempotencyKey } from '@/app/admin/customers/actions.part-3'
import Form from '@/components/admin/customers/CustomerIntakeForm'

function form(overrides: Record<string, string>) {
  const data = new FormData()
  for (const [name, value] of Object.entries({
    customerType: 'private', firstName: 'Test', lastName: 'Syntet', email: 'syntet@example.test',
    country: 'SE', contractTypeOverride: 'variable_monthly', contractSigningMethod: 'draft',
    spotMarkupOrePerKwh: '0', overrideReason: 'Test', intakeFlowType: 'switch', ...overrides,
  })) data.set(name, value)
  return data
}

beforeEach(() => {
  io.earliest.mockReset().mockReturnValue('2027-04-04')
  io.graph.mockReset().mockRejectedValue(new Error('command captured'))
})

it.each(['principal-a', 'principal-b', 'gridex'])('stores the operator’s choice for %s and prices from the same day', async company => {
  const params = (mode: string) => buildCreateCustomerParams(form({ requestedStartMode: mode,
    contractStartDate: '2027-05-07', calculatedEarliestStartDate: '2000-01-01', companyId: 'other' }), 'operator', company)
  const earliest = params('earliest_possible'), chosen = params('specific_date')
  for (const [input, mode, day, calculated] of [
    [earliest, 'earliest_possible', '2027-04-04', '2027-04-04'],
    [chosen, 'specific_date', '2027-05-07', null],
  ] as const) {
    await expect(createCustomerGraph(input)).rejects.toThrow('command captured')
    // Priskvittot skapas vid underskriften och gäller från avtalets startdag (manual-price-signing.test.ts).
    expect(io.graph.mock.lastCall?.[0]).toMatchObject({ company_id: company, actor_user_id: 'operator',
      contract: { requested_start_mode: mode, requested_start_date: day, starts_at: day, expected_start_at: day,
        calculated_earliest_start_date: calculated }, price_snapshot: null })
  }
  expect(io.earliest).toHaveBeenCalledTimes(1)
  expect(buildAdminIntakeIdempotencyKey(earliest)).not.toBe(buildAdminIntakeIdempotencyKey(chosen))
})

it.each(['', ' ', '2027-02-29', '2027-02-28T00:00:00Z'])('rejects invalid explicit date %j even with alternative dates', async contractStartDate => {
  const data = form({ requestedStartMode: 'specific_date', contractStartDate, confirmedStartDate: '2027-04-01', expectedStartDate: '2027-04-02' })
  await expect(createCustomerGraph(buildCreateCustomerParams(data, 'staff', 'gridex'))).rejects.toMatchObject({
    fieldErrors: { contractStartDate: expect.any(String) },
  })
  expect(io.graph).not.toHaveBeenCalled()
  expect(io.earliest).not.toHaveBeenCalled()
})

it.each(['', 'unknown'])('requires a valid mode for a switch contract (%j)', async requestedStartMode => {
  await expect(createCustomerGraph(buildCreateCustomerParams(form({ requestedStartMode }), 'staff', 'gridex')))
    .rejects.toMatchObject({ fieldErrors: { requestedStartMode: expect.any(String) } })
  expect(io.graph).not.toHaveBeenCalled()
  expect(io.earliest).not.toHaveBeenCalled()
})

it.each(['move_in','move_out_takeover'])('keeps %s independent of the switch calculation', async intakeFlowType => {
  const data = form({ intakeFlowType, requestedStartMode: 'earliest_possible', contractStartDate: '2027-03-26' })
  await expect(createCustomerGraph(buildCreateCustomerParams(data, 'staff', 'principal-b'))).rejects.toThrow('command captured')
  const contract = io.graph.mock.lastCall?.[0].contract
  expect(contract.starts_at).toBe('2027-03-26')
  expect(contract).not.toHaveProperty('calculated_earliest_start_date')
  expect(io.earliest).not.toHaveBeenCalled()
})

it('restores a specific date in the form and keeps switch controls out of moves', () => {
  function render(values: Record<string, string>) {
    io.values = getFormValues(form(values))
    return renderToStaticMarkup(React.createElement(Form, { gridOwners: [], electricitySuppliers: [], priceAreas: [], contractOffers: [],
      nextStepAccess: { canReadCustomer: true, canReadContracts: true, canReadInfoRequests: false, canRequestData: false } }))
  }
  const specific = render({ requestedStartMode: 'specific_date', contractStartDate: '2027-05-07' })
  expect(specific).toContain('Snarast möjligt')
  expect(specific).toContain('Valt datum')
  expect(specific).toContain('name="requestedStartMode"')
  expect(specific).toContain('value="2027-05-07"')
  expect(specific).not.toContain('name="moveInDate"')
  expect(render({ intakeFlowType: 'move_in' })).toContain('name="moveInDate"')
  expect(render({ requestedStartMode: 'earliest_possible' })).not.toContain('name="contractStartDate"')
  expect(render({ intakeFlowType: 'move_in' })).not.toContain('name="requestedStartMode"')
})

it('keeps the move date out of switch contracts and separates otherwise identical requests', () => {
  const params = (intakeFlowType: string) => buildCreateCustomerParams(form({ intakeFlowType,
    requestedStartMode: 'specific_date', moveInDate: '2027-04-04', contractStartDate: '2027-05-07' }), 'staff', 'gridex')
  const move = params('move_in'), change = params('switch')
  expect(change.moveInDate).toBeNull()
  expect(move.moveInDate).toBe('2027-04-04')
  expect(buildAdminIntakeIdempotencyKey(change)).not.toBe(buildAdminIntakeIdempotencyKey(move))
})

it('allows registration without a contract and does not invent a switch date', async () => {
  const data = form({ contractTypeOverride: '', contractSigningMethod: '', moveInDate: '2027-03-26' })
  const input = buildCreateCustomerParams(data, 'staff', 'gridex')
  expect(input.moveInDate).toBe('2027-03-26')
  await expect(createCustomerGraph(input)).rejects.toThrow('command captured')
  expect(io.graph.mock.lastCall?.[0].contract).toBeNull()
  expect(io.earliest).not.toHaveBeenCalled()
})
