import { expect, it, vi } from 'vitest'
import { createGridOwnerDataRequest } from '@/lib/cis/db-data'

const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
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
  const point = { metering_point_id: 'meter', status: 'active' }
  from.mockImplementation((table: string) => ({
    select() { return this },
    eq(column: string, value: string) {
      expect([column, value]).toEqual(['company_id', 'company'])
      return this
    },
    in() { return this },
    data: table === 'metering_points' ? [{ id: 'meter', reading_frequency: 'quarter_hour' }] : [
      { ...point, id: 'old', starts_at: '2025-01-01', ends_at: end, contract_type: 'fixed' },
      { ...point, id: 'new', starts_at: start, ends_at: null, contract_type: 'variable_hourly' },
    ],
  }))
  rpc.mockImplementation(async (name, args) => {
    expect(name).toBe('gridex_create_grid_owner_data_request_v1')
    expect(args.p_company_id).toBe('company')
    return { data: { request: args.p_request } }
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
