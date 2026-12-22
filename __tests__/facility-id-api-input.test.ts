// One check of facility and metering point ids sent to the APIs: a wrong check digit is told with
// 422, an empty id is allowed. Synthetic values only.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const VALID = '735999000000000006', WRONG = '735999000000000001'
const io = vi.hoisted(() => ({ inserted: [] as Array<Record<string, unknown>>, refused: null as null | { code: string }, synced: 0 }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: async () => ({ ok: true, client: { id: 'client-a', company_id: 'company-a' } }),
  logIntegrationApiRequest: async () => {}, currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/api/strictRequest', async (original) => ({
  ...await original<typeof import('@/lib/api/strictRequest')>(),
  executeIdempotentPortalWrite: async (input: { invalidRequest?: Error & { code: string }; execute: () => Promise<Record<string, unknown>> }) => {
    if (input.invalidRequest) { io.refused = input.invalidRequest; throw input.invalidRequest }
    return { ...await input.execute(), replayed: false }
  },
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  const query: Record<string, unknown> = {
    insert: (row: Record<string, unknown>) => { io.inserted.push(row); return query },
    maybeSingle: async () => ({ data: table === 'customers' ? { id: 'customer-a', company_id: 'company-a', customer_reference: 'cus_a' } : null, error: null }),
    single: async () => ({ data: { facility_reference: 'fac_a', ...io.inserted.at(-1) }, error: null }),
  }
  for (const name of ['select', 'eq', 'is', 'limit', 'order']) query[name] = () => query
  return query
} } }))
vi.mock('@/lib/customer-portal/externalApi', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  logCustomerPortalSuccess: async () => {},
  requireCustomerPortalApiContextForIdentifiers: async () => ({ ok: true, client: { id: 'client-a', company_id: 'company-a' }, identity: { customer_id: 'customer-a', customer_number: '1', external_customer_id: 'x' } }),
}))
vi.mock('@/lib/customer-portal/tenantSync', () => ({ syncTenantCustomerRecords: async () => { io.synced += 1; return { summary: {} } } }))

import { facilityIdRequestError } from '@/lib/api/facilityIdInput'
import { POST as syncCustomer } from '@/app/api/v1/customer/sync/route'
import { handlePartnerApi } from '@/lib/partner-api/core'

const request = (path: string, body: unknown) => new NextRequest(`https://example.invalid${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'synthetic-key-0001' }, body: JSON.stringify(body),
})
beforeEach(() => { io.inserted = []; io.refused = null; io.synced = 0 })

describe('the check', () => {
  it.each([undefined, null, '', '  ', VALID, '735999 000000 000006', 'NAT-12345'])('%j is accepted', (value) => {
    expect(facilityIdRequestError([{ value, field: 'facility_id' }])).toBeUndefined()
  })
  it.each([WRONG, '12345', 735999, 'a'])('%j is refused with the field', (value) => {
    expect(facilityIdRequestError([{ value: VALID, field: 'facility_id' }, { value, field: 'metering_point_id', label: 'Mätpunkts-ID' }]))
      .toMatchObject({ status: 422, code: 'invalid_metering_point_id', field: 'metering_point_id' })
  })
})

describe('partner site', () => {
  const create = (facility: Record<string, unknown>) => handlePartnerApi(request('/api/partner/v1/sites', {
    customer_reference: 'cus_a', electricity_type: 'consumption', street: 'Gata 1', postal_code: '11111', city: 'Stad', ...facility,
  }), 'POST', ['sites'])
  it('refuses a wrong check digit and saves nothing', async () => {
    const response = (await create({ facility_id: WRONG }))!
    expect(response.status).toBe(422)
    expect((await response.json()).error).toMatchObject({ code: 'invalid_facility_id', field: 'facility_id' })
    expect(io.inserted).toEqual([])
  })
  it.each([[{}, null], [{ facility_id: '735999 000000 000006' }, VALID], [{ facility_id: 'NAT-12345' }, 'NAT-12345']])('%j is saved as %j', async (facility, saved) => {
    expect((await create(facility))!.status).toBe(201)
    expect(io.inserted).toMatchObject([{ company_id: 'company-a', facility_id: saved }])
  })
})

describe('customer sync', () => {
  const sync = (facility: Record<string, unknown>) => syncCustomer(request('/api/v1/customer/sync', { external_customer_id: 'x', facility_data: [{ facility_id: VALID }, facility] }))
  it('names the wrong id and syncs nothing', async () => {
    const response = await sync({ metering_point_id: WRONG })
    expect(response.status).toBe(422)
    expect(io.refused).toMatchObject({ code: 'invalid_metering_point_id', field: 'facility_data.1.metering_point_id' })
    expect(io.synced).toBe(0)
  })
  it('accepts a facility without id', async () => {
    expect((await sync({ address: { street: 'Gata 1', postal_code: '11111', city: 'Stad' } })).status).toBe(200)
    expect(io.synced).toBe(1)
  })
})
