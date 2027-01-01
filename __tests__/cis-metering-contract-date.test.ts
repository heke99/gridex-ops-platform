import { expect, it, vi } from 'vitest'
import { createGridOwnerDataRequest } from '@/lib/cis/db-data'

const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/metering/requestSettings', () => ({ automaticMeteringRequestsEnabled: async () => true, meteringRequestEnvironment: async () => 'test' }))
vi.mock('@/lib/ediel/utilts/e73LocationReview', async original => ({ ...await original<object>(), staffE73Document: async () => 'document' }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from, rpc } }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: vi.fn() }))
vi.mock('@/lib/cis/db-shared', async (original) => ({
  ...await original<typeof import('@/lib/cis/db-shared')>(),
  getCustomerExportContext: async () => ({}),
  requireContextCompanyId: () => 'company',
  buildCustomerIdentityPayload: () => ({}),
  buildSitePayload: () => ({}),
  buildMeteringPointPayload: () => ({}),
  buildContractPayload: () => ({}),
}))

it.each([
  ['2026-01-01', '2025-12-31', '2025-12-31T23:00:00.000Z', 'hour'],
  ['2026-07-01', '2026-06-30', '2026-06-30T22:00:00.000Z', 'hour'],
  ['2026-07-01', '2026-06-30', '2026-06-30T23:00:00+01:00', 'hour'],
  ['2026-07-01', '2026-06-30', '2026-06-30T21:59:59.999Z', 'month'],
  ['2026-07-01', '2026-06-30', '2026-07-01', 'hour'],
])('resolves the Swedish contract on %s after %s for %s', async (start, end, instant, expected) => {
  const point = { customer_id: 'customer', metering_point_id: 'meter', status: 'active' }
  from.mockImplementation((table: string) => ({
    select() { return this },
    eq(column: string, value: string) {
      expect([column, value]).toEqual(['company_id', 'company'])
      return this
    },
    in() { return this },
    order() { return this },
    limit() { return this },
    gt() { return this },
    lt() { return this },
    data: table === 'metering_points' ? [{ id: 'meter', reading_frequency: 'quarter_hour' }] : [
      { ...point, id: 'old', starts_at: '2025-01-01', ends_at: end, contract_type: 'fixed' },
      { ...point, id: 'new', starts_at: start, ends_at: null, contract_type: 'variable_hourly' },
    ],
  }))
  rpc.mockImplementation(async (name, args) => {
    expect(name).toBe('gridex_create_grid_owner_data_request_v1')
    expect(args.p_company_id).toBe('company')
    return { data: { request: { ...args.p_request, company_id: args.p_company_id } } }
  })

  const request = await createGridOwnerDataRequest({
    actorUserId: null, customerId: 'customer', meteringPointId: 'meter',
    requestScope: 'meter_values', requestedPeriodStart: instant,
  })
  expect(request).toMatchObject({
    requested_period_start: instant,
    request_payload: {
      requested_period_start: instant,
      requested_resolution_source: 'contract_type',
      requested_resolution: expected,
      contract_resolution: expected,
    },
  })
})

vi.mock('@/lib/cis/db', () => ({ createGridOwnerDataRequest }))
vi.mock('@/lib/customers/dataTasks', () => ({ createCustomerDataTask: vi.fn() }))
vi.mock('@/lib/metering/validation', () => ({
  evaluateMeteringCompletenessForMonth: async () => ({ issues: [{ code: 'metering_values_missing' }] }),
}))
const prepare = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ediel/flows/shared', () => ({ resolveOutboundRuntimeEnvironment: async () => 'test' }))
vi.mock('@/lib/cis/edielAutomation', () => ({ ensureAndPrepareUtiltsFromDataRequest: prepare }))

function sharedPoint(hasOwnContract: boolean, existing: Record<string, string> = {}) {
  const meter = { id: 'meter', customer_id: 'customer', site_id: 'site', grid_owner_id: 'owner', reading_frequency: 'quarter_hour' }
  const foreign = { id: 'foreign', customer_id: 'other', metering_point_id: meter.id, status: 'active', contract_type: 'fixed' }
  const own = { ...foreign, id: 'own', customer_id: meter.customer_id, status: 'signed', contract_type: 'variable_hourly' }
  from.mockImplementation((table: string) => ({
    select() { return this },
    eq() { return this },
    in() { return this },
    order() { return this },
    gt() { return this },
    lt() { return this },
    limit() { return this },
    range() { return this },
    lte() { return this },
    or() { return this },
    data: table === 'customer_supply_periods' ? [] : table === 'metering_points' ? [meter] : table === 'metering_request_cases' ? [] : hasOwnContract ? [foreign, own] : [foreign],
  }))
  prepare.mockClear()
  rpc.mockImplementation(async (_, args) => ({
    data: { existing: true, request: { ...args.p_request, id: 'request', company_id: args.p_company_id, ...existing } },
  }))
}

it.each([[true, 'hour'], [false, 'quarter_hour']] as const)('isolates direct requests with own contract = %s', async (own, expected) => {
  sharedPoint(own)
  const request = await createGridOwnerDataRequest({
    actorUserId: null, customerId: 'customer', meteringPointId: 'meter', requestScope: 'meter_values',
  })
  expect(request.request_payload.requested_resolution).toBe(expected)
})

async function runMonthly() {
  const { runMeteringMarketDataAutopilot } = await import('@/lib/metering/monthlyAutopilot')
  return runMeteringMarketDataAutopilot({
    communicationRouteByPoint: new Map([['meter', 'test-route']]),
    actorUserId: 'actor', companyId: 'company', billingMonth: '2026-07', now: new Date('2026-09-10T12:00Z'),
  })
}

it('prepares the monthly request at the signed customer contract resolution', async () => {
  sharedPoint(true)
  expect((await runMonthly()).requested).toBe(1)
  expect(rpc.mock.lastCall?.[1].p_request.request_payload.requested_resolution).toBe('hour')
  expect(prepare).toHaveBeenCalledOnce()
})

it.each(['customer_id', 'company_id', 'site_id', 'metering_point_id', 'grid_owner_id', 'request_scope', 'authorization_document_id'])(
  'stops before preparation on a reused automation key with another %s', async (field) => {
    sharedPoint(true, { [field]: 'other' })
    expect((await runMonthly()).decisions[0].decision).toBe('REVIEW')
    expect(prepare).not.toHaveBeenCalled()
  },
)
