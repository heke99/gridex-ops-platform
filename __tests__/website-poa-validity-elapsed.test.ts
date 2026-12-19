// Owner decision 2026-12-19 (combined plan section 8.1); not an Ediel masterplan ID.
// The website application API refuses a fullmakt whose chosen validity period
// has already ended: the resolved last valid day is before today in Stockholm.
// 422 power_of_attorney_validity_elapsed on powerOfAttorney.validity, before
// any database access; a period ending today passes the fullmakt check. The
// refusal is a 422 result of processWebsiteCustomerApplication, not an error
// thrown to the route (which would answer 500). Staff repair of a stored
// application whose chosen period has since ended reports a clear failure and
// writes nothing. Two companies and a pinned clock, around Stockholm midnight.
// Declared port: the Data API boundary (supabaseService), recording every
// table and RPC call. The database repeats the check (20261219560000).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'

type Row = Record<string, unknown>
vi.mock('server-only', () => ({}))
const io = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; op: string; row?: unknown }>,
  rows: {} as Record<string, Row[]>,
}))
vi.mock('@/lib/supabase/service', () => {
  const builder = (table: string) => {
    const filters: Row = {}
    let op = 'select'
    const query: Record<string, unknown> = {
      select: () => query, in: () => query, is: () => query, or: () => query, order: () => query, limit: () => query,
      eq: (field: string, value: unknown) => { filters[field] = value; return query },
      insert: (row: unknown) => { op = 'insert'; io.calls.push({ table, op, row }); return query },
      update: (row: unknown) => { op = 'update'; io.calls.push({ table, op, row }); return query },
      upsert: (row: unknown) => { op = 'upsert'; io.calls.push({ table, op, row }); return query },
      maybeSingle: async () => {
        if (op === 'select') io.calls.push({ table, op })
        const found = (io.rows[table] ?? []).find(row => Object.entries(filters).every(([key, value]) => row[key] === value))
        return { data: op === 'select' ? found ?? null : null, error: null }
      },
    }
    query.single = query.maybeSingle
    query.then = (resolve: (value: unknown) => unknown) => { io.calls.push({ table, op }); return Promise.resolve({ data: [], error: null }).then(resolve) }
    return query
  }
  return { supabaseService: {
    from: builder,
    rpc: async (name: string) => { io.calls.push({ table: `rpc:${name}`, op: 'rpc' }); return { data: null, error: { message: 'unexpected' } } },
  } }
})

import { processWebsiteCustomerApplication } from '@/lib/website/customerApplicationProcess'
import { repairWebsiteCustomerApplication } from '@/lib/website/customerApplicationRepair'
import { normalizeStructuredPoa } from '@/lib/website/customerApplicationSchemas'
import { WebsiteApplicationError } from '@/lib/website/customerApplicationShared'

const A = { company: '00000000-0000-4000-8000-0000000007a1', customer: '00000000-0000-4000-8000-0000000007a2' }
const B = { company: '00000000-0000-4000-8000-0000000007b1', customer: '00000000-0000-4000-8000-0000000007b2' }
type Tenant = typeof A
const PERSON = '198112189876'
const ACCEPTED_LONG_AGO = '2026-06-01T10:00:00Z'
// Noon in Stockholm on 19 December 2026.
const NOW = '2026-12-19T11:00:00Z'

const client = (tenant: Tenant) => ({
  id: `client-${tenant.company.slice(-2)}`, company_id: tenant.company, name: 'Synthetic integration', status: 'active',
  key_prefix: 'test', secret_hash: 'test-placeholder', scopes: ['website_applications.write'], allowed_ips: [], rate_limit_per_minute: 10, expires_at: null,
}) as IntegrationApiClient

const application = (validity: unknown, acceptedAt = ACCEPTED_LONG_AGO): Row => ({
  external_customer_id: 'external-7',
  customer: { email: 'application@example.test', customer_type: 'private', first_name: 'Syntetisk', last_name: 'Kund', personal_number: PERSON },
  metering_point: { site_facility_id: '735999225000000007', metering_point_id: 'mp-7-0001' },
  grid_area_code: 'ABC', price_area_code: 'SE3', resolution_status: 'grid_area_master_validated',
  price_option_reference: 'price-option-7', invoice_delivery_method: 'email', selected_component_references: [], site_count: 1,
  consents: { terms: true, power_of_attorney: true }, requested_start_mode: 'earliest_possible',
  settlement: { model: 'market_hourly', customer_accepts: 'pricing_model', energy_price_locked_at_signup: false,
    uses_actual_metered_consumption: true, market_data_role: 'indicative_preview_only', settlement_resolution: 'hour' },
  powerOfAttorney: { accepted: true, acceptedAt, scope: ['supplier_switch'], signerName: 'Syntetisk Kund', signerIdentityNumber: PERSON,
    method: 'bankid', validity },
})

let keyCounter = 0
async function submit(tenant: Tenant, validity: unknown, acceptedAt?: string) {
  keyCounter += 1
  return processWebsiteCustomerApplication({
    client: client(tenant),
    idempotencyKey: `synthetic-elapsed-${String(keyCounter).padStart(4, '0')}`,
    rawBody: application(validity, acceptedAt),
    portalIdentitySubmissionMode: 'post_auth_allowed',
  })
}
const expectElapsed = (result: Awaited<ReturnType<typeof submit>>) => {
  expect(result).toMatchObject({ ok: false, status: 422, body: {
    code: 'power_of_attorney_validity_elapsed', field: 'powerOfAttorney.validity', error_stage: 'power_of_attorney' } })
}
// A refusal of the fullmakt check happens before any read or write.
const expectNoDatabaseAccess = () => expect(io.calls).toEqual([])
// Past the fullmakt check the application goes on to the database (idempotency first).
const expectPastPoaCheck = (result: Awaited<ReturnType<typeof submit>>) => {
  expect((result.body as Row).code).not.toBe('power_of_attorney_validity_elapsed')
  expect(io.calls.length).toBeGreaterThan(0)
}

beforeEach(() => {
  io.calls = []
  io.rows = {}
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('website application with a fullmakt period that has already ended', () => {
  it('a chosen end before today is a 422 result, with no database access, in each company', async () => {
    expectElapsed(await submit(A, { starts: 'on_signing', ends: 'end_date', end_date: '2026-11-30' }))
    expectElapsed(await submit(B, { starts: 'on_signing', ends: 'months', months: 3 }))
    expectNoDatabaseAccess()
  })

  it('a period ending yesterday is refused; one ending today passes the fullmakt check', async () => {
    expectElapsed(await submit(A, { ends: 'end_date', end_date: '2026-12-18' }))
    expectNoDatabaseAccess()
    expectPastPoaCheck(await submit(B, { ends: 'end_date', end_date: '2026-12-19' }))
  })

  it('an invalid choice is also a 422 result, not a thrown error', async () => {
    expect(await submit(A, { months: 40 })).toMatchObject({ ok: false, status: 422, body: {
      code: 'power_of_attorney_validity_invalid', field: 'powerOfAttorney.validity' } })
    expectNoDatabaseAccess()
  })

  it('the Stockholm day decides at midnight', async () => {
    // 22:59:59 UTC is 23:59:59 on 19 December in Stockholm: the last day is still today.
    vi.setSystemTime(new Date('2026-12-19T22:59:59Z'))
    const poa = (validity: unknown) => normalizeStructuredPoa(application(validity) as never)
    expect(poa({ ends: 'end_date', end_date: '2026-12-19' })?.validity).toMatchObject({ validFrom: '2026-06-01', validTo: '2026-12-19' })
    // 23:00:00 UTC is midnight, 20 December in Stockholm, although the UTC date is still the 19th.
    vi.setSystemTime(new Date('2026-12-19T23:00:00Z'))
    let caught: unknown
    try { poa({ ends: 'end_date', end_date: '2026-12-19' }) } catch (error) { caught = error }
    expect(caught).toBeInstanceOf(WebsiteApplicationError)
    expect(caught).toMatchObject({ status: 422, code: 'power_of_attorney_validity_elapsed', field: 'powerOfAttorney.validity' })
    expectElapsed(await submit(B, { ends: 'end_date', end_date: '2026-12-19' }))
    expectNoDatabaseAccess()
  })
})

describe('staff repair of a stored website application whose chosen period has since ended', () => {
  const stored = (tenant: Tenant, validity: unknown): Row => ({
    id: `application-${tenant.company.slice(-2)}`, company_id: tenant.company, api_client_id: null, customer_id: tenant.customer,
    contract_id: null, customer_site_id: null, metering_point_id: null, status: 'received',
    payload: application(validity), raw_payload: null, response_payload: {}, external_customer_id: 'external-7',
  })

  it('reports power_of_attorney_validity_elapsed and writes nothing; the other company is not read', async () => {
    io.rows.website_customer_applications = [stored(A, { ends: 'end_date', end_date: '2026-11-30' }), stored(B, { ends: 'months', months: 12 })]
    io.rows.customers = [{ id: A.customer, company_id: A.company }, { id: B.customer, company_id: B.company }]

    const result = await repairWebsiteCustomerApplication(`application-${A.company.slice(-2)}`)

    expect(result).toMatchObject({ ok: false, status: 'failed', code: 'power_of_attorney_validity_elapsed', applicationId: `application-${A.company.slice(-2)}` })
    expect(io.calls.filter(call => call.op !== 'select')).toEqual([])
    expect(io.calls.map(call => call.table)).toEqual(['website_customer_applications', 'customers'])
  })
})
