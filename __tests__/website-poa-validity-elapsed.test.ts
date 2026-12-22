// Owner decision 2026-12-19 (combined plan section 8.1); not an Ediel masterplan ID.
// The website application API refuses a fullmakt whose period has already
// ended: its last valid day (the chosen one, or without a choice the default
// acceptance day and 12 months from the Stockholm acceptance day) is before
// today in Stockholm. 422 power_of_attorney_validity_elapsed on the fullmakt
// stage, judged after the idempotency lookup and before the application is
// reserved: a new application is refused and nothing is written, while a retry
// with the request key of a completed application gets its stored answer. A
// period ending today passes the fullmakt check. The refusal is a 422 result,
// not an error thrown to the route (which would answer 500). Staff repair of a
// stored application whose period has since ended reports a clear failure and
// writes nothing. Two companies, a pinned clock and Stockholm midnight.
// Declared ports: the Data API boundary (supabaseService, recording every call;
// the reservation insert is stopped with a synthetic error, which marks that an
// application got past the fullmakt check), evidence completion and the PDF
// archive of a replayed fullmakt. The database repeats the check
// (20261224560000, 20261224561000).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'

type Row = Record<string, unknown>
vi.mock('server-only', () => ({}))
const io = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; op: string; row?: Row }>,
  rows: {} as Record<string, Row[]>,
}))
vi.mock('@/lib/supabase/service', () => {
  const builder = (table: string) => {
    const filters: Array<(row: Row) => boolean> = []
    let op = 'select'
    const matching = () => (io.rows[table] ?? []).filter(row => filters.every(filter => filter(row)))
    const query: Record<string, unknown> = {
      select: () => query, is: () => query, or: () => query, order: () => query, limit: () => query,
      eq: (field: string, value: unknown) => { filters.push(row => row[field] === value); return query },
      neq: (field: string, value: unknown) => { filters.push(row => row[field] !== value); return query },
      in: (field: string, values: unknown[]) => { filters.push(row => values.includes(row[field])); return query },
      insert: (row: Row) => { op = 'insert'; io.calls.push({ table, op, row }); return query },
      update: (row: Row) => { op = 'update'; io.calls.push({ table, op, row }); return query },
      upsert: (row: Row) => { op = 'upsert'; io.calls.push({ table, op, row }); return query },
      delete: () => { op = 'delete'; io.calls.push({ table, op }); return query },
      maybeSingle: async () => {
        if (op === 'select') io.calls.push({ table, op })
        if (op === 'insert') return { data: null, error: { code: 'XX000', message: 'synthetic stop after the reservation' } }
        return { data: op === 'select' ? matching()[0] ?? null : null, error: null }
      },
    }
    query.single = query.maybeSingle
    query.then = (resolve: (value: unknown) => unknown) => {
      io.calls.push({ table, op })
      return Promise.resolve({ data: op === 'select' ? matching() : [], error: null }).then(resolve)
    }
    return query
  }
  return { supabaseService: {
    from: builder,
    rpc: async (name: string) => { io.calls.push({ table: `rpc:${name}`, op: 'rpc' }); return { data: null, error: { message: 'unexpected' } } },
  } }
})
vi.mock('@/lib/customers/poaEvidenceCompletion', () => ({
  completePoaCaptureEvidence: async () => { io.calls.push({ table: 'port:evidence_completion', op: 'replay' }) },
}))
vi.mock('@/lib/website/customerApplicationLegal', async (original) => ({
  ...await original<typeof import('@/lib/website/customerApplicationLegal')>(),
  ensureWebsitePoaPdfArchive: async () => { io.calls.push({ table: 'port:poa_archive', op: 'replay' }) },
}))

import { processWebsiteCustomerApplication } from '@/lib/website/customerApplicationProcess'
import { repairWebsiteCustomerApplication } from '@/lib/website/customerApplicationRepair'
import { normalizeStructuredPoa, websitePoaPeriodEndedError } from '@/lib/website/customerApplicationSchemas'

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
    method: 'bankid', ...(validity === undefined ? {} : { validity }) },
})

let keyCounter = 0
const nextKey = () => { keyCounter += 1; return `synthetic-elapsed-${String(keyCounter).padStart(4, '0')}` }
async function submit(tenant: Tenant, validity: unknown, options: { acceptedAt?: string; key?: string } = {}) {
  return processWebsiteCustomerApplication({
    client: client(tenant),
    idempotencyKey: options.key ?? nextKey(),
    rawBody: application(validity, options.acceptedAt),
    portalIdentitySubmissionMode: 'post_auth_allowed',
  })
}
type Result = Awaited<ReturnType<typeof submit>>
const expectElapsed = (result: Result, field = 'powerOfAttorney.validity') => {
  expect(result).toMatchObject({ ok: false, status: 422, body: {
    code: 'power_of_attorney_validity_elapsed', field, error_stage: 'power_of_attorney' } })
}
const reservations = (tenant?: Tenant) => io.calls.filter(call => call.table === 'website_customer_applications' && call.op === 'insert'
  && (!tenant || call.row?.company_id === tenant.company))
// Nothing but reads: the refusal comes before the application is reserved.
const expectNoWrites = () => expect(io.calls.filter(call => call.op !== 'select')).toEqual([])
// Past the fullmakt check the application goes on to reserve its key.
const expectPastPoaCheck = (result: Result, tenant: Tenant) => {
  expect((result.body as Row).code).not.toBe('power_of_attorney_validity_elapsed')
  expect(reservations(tenant).length).toBeGreaterThan(0)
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

describe('website application with a chosen fullmakt period that has already ended', () => {
  it('a chosen end before today is a 422 result with no writes, in each company', async () => {
    expectElapsed(await submit(A, { starts: 'on_signing', ends: 'end_date', end_date: '2026-11-30' }))
    expectElapsed(await submit(B, { starts: 'on_signing', ends: 'months', months: 3 }))
    expectNoWrites()
  })

  it('a period ending yesterday is refused; one ending today passes the fullmakt check', async () => {
    expectElapsed(await submit(A, { ends: 'end_date', end_date: '2026-12-18' }))
    expectNoWrites()
    expectPastPoaCheck(await submit(B, { ends: 'end_date', end_date: '2026-12-19' }), B)
    expect(reservations(A)).toEqual([])
  })

  it('an invalid choice is a 422 result before any database access, not a thrown error', async () => {
    expect(await submit(A, { months: 40 })).toMatchObject({ ok: false, status: 422, body: {
      code: 'power_of_attorney_validity_invalid', field: 'powerOfAttorney.validity' } })
    expect(io.calls).toEqual([])
  })

  it('the Stockholm day decides at midnight', async () => {
    // 22:59:59 UTC is 23:59:59 on 19 December in Stockholm: the last day is still today.
    vi.setSystemTime(new Date('2026-12-19T22:59:59Z'))
    expectPastPoaCheck(await submit(A, { ends: 'end_date', end_date: '2026-12-19' }), A)
    // 23:00:00 UTC is midnight, 20 December in Stockholm, although the UTC date is still the 19th.
    vi.setSystemTime(new Date('2026-12-19T23:00:00Z'))
    expectElapsed(await submit(B, { ends: 'end_date', end_date: '2026-12-19' }))
    expect(reservations(B)).toEqual([])
  })
})

describe('the start date the customer chose has already passed', () => {
  const start = (tenant: Tenant, extra: Row) => processWebsiteCustomerApplication({
    client: client(tenant), idempotencyKey: nextKey(), portalIdentitySubmissionMode: 'post_auth_allowed',
    rawBody: { ...application({ ends: 'end_date', end_date: '2027-05-31' }), ...extra },
  })
  it('is refused in Swedish before anything is stored; today, a later day and earliest possible are accepted', async () => {
    const refused = await start(A, { requested_start_mode: 'specific_date', requested_start_date: '2026-12-18' })
    expect(refused).toMatchObject({ ok: false, status: 422, body: { code: 'date_invalid', field: 'requested_start_date' } })
    expect(JSON.stringify(refused.body)).toMatch(/startdatumet har redan passerat/i)
    expectNoWrites()
    expectPastPoaCheck(await start(B, { requested_start_mode: 'specific_date', requested_start_date: '2026-12-19' }), B)
    expectPastPoaCheck(await start(A, { requested_start_mode: 'earliest_possible', requested_start_date: '2026-12-01' }), A)
  })
})

describe('website application without a choice: the default period (acceptance day and 12 months)', () => {
  it('accepted more than 12 months ago: 422 on powerOfAttorney.acceptedAt, no writes, in each company', async () => {
    expectElapsed(await submit(A, undefined, { acceptedAt: '2025-12-01T10:00:00Z' }), 'powerOfAttorney.acceptedAt')
    expectElapsed(await submit(B, undefined, { acceptedAt: '2025-06-01T10:00:00Z' }), 'powerOfAttorney.acceptedAt')
    expectNoWrites()
  })

  it('a default period ending today passes; one that ended yesterday is refused', async () => {
    // Accepted 20 December 2025 (Stockholm): valid through 19 December 2026.
    expectPastPoaCheck(await submit(A, undefined, { acceptedAt: '2025-12-20T10:00:00Z' }), A)
    // Accepted 19 December 2025: valid through 18 December 2026.
    expectElapsed(await submit(B, undefined, { acceptedAt: '2025-12-19T10:00:00Z' }), 'powerOfAttorney.acceptedAt')
    expect(reservations(B)).toEqual([])
  })

  it('the acceptance day is the Stockholm day, and today is the Stockholm day', async () => {
    // 23:30 UTC on 19 December 2025 is 20 December in Stockholm: valid through 19 December 2026.
    expectPastPoaCheck(await submit(A, undefined, { acceptedAt: '2025-12-19T23:30:00Z' }), A)
    vi.setSystemTime(new Date('2026-12-19T23:00:00Z'))
    expectElapsed(await submit(B, undefined, { acceptedAt: '2025-12-19T23:30:00Z' }), 'powerOfAttorney.acceptedAt')
  })

  it('websitePoaPeriodEndedError takes an injected today', () => {
    const poa = normalizeStructuredPoa(application(undefined, '2025-12-20T10:00:00Z') as never, { today: null })
    expect(websitePoaPeriodEndedError(poa, '2026-12-19')).toBeNull()
    expect(websitePoaPeriodEndedError(poa, '2026-12-20')).toMatchObject({ code: 'power_of_attorney_validity_elapsed', field: 'powerOfAttorney.acceptedAt' })
  })
})

describe('a retry with the request key of a completed application keeps its answer', () => {
  /** The stored row of an application accepted earlier under `key` (its payload hash taken from its reservation). */
  async function completedEarlier(tenant: Tenant, validity: unknown, acceptedAt: string, key: string) {
    vi.setSystemTime(new Date(acceptedAt))
    await submit(tenant, validity, { acceptedAt, key })
    const [reservation] = reservations(tenant)
    expect(reservation?.row?.payload_hash).toEqual(expect.any(String))
    io.rows.website_customer_applications = [...(io.rows.website_customer_applications ?? []), {
      id: `application-${tenant.company.slice(-2)}`, company_id: tenant.company, idempotency_key: key, payload_hash: reservation!.row!.payload_hash,
      status: 'contract_created', customer_id: tenant.customer, customer_number: 'SYNTHETIC-7', external_customer_id: 'external-7',
      customer_site_id: 'site-7', metering_point_id: 'metering-7', contract_id: 'contract-7', warnings: [],
      response_payload: { customer_id: tenant.customer, customer_number: 'SYNTHETIC-7', power_of_attorney_id: `poa-${tenant.company.slice(-2)}`,
        customer_site_id: 'site-7', metering_point_id: 'metering-7', contract_id: 'contract-7' },
    }]
    io.calls = []
    vi.setSystemTime(new Date(NOW))
  }

  it('a chosen period that has ended since: the same key replays, a new key is refused', async () => {
    const validity = { ends: 'end_date', end_date: '2026-11-30' }
    await completedEarlier(A, validity, ACCEPTED_LONG_AGO, 'synthetic-replay-a-0001')

    const replay = await submit(A, validity, { key: 'synthetic-replay-a-0001' })
    expect(replay).toMatchObject({ ok: true, body: { data: { idempotent: true, application_id: `application-${A.company.slice(-2)}`, customer_id: A.customer } } })
    expect(reservations()).toEqual([])

    // A new request with the same payload is a duplicate of the stored application (409, as before);
    // a new request for a period that has ended is refused.
    expect(await submit(A, validity, { key: 'synthetic-replay-a-0002' })).toMatchObject({ status: 409, body: { code: 'duplicate_application' } })
    expectElapsed(await submit(A, { ends: 'end_date', end_date: '2026-11-29' }, { key: 'synthetic-replay-a-0003' }))
    expect(reservations()).toEqual([])
  })

  it('a default period that has ended since: the same key replays in company B; company A\'s key is not B\'s', async () => {
    const acceptedAt = '2025-11-01T10:00:00Z'
    await completedEarlier(B, undefined, acceptedAt, 'synthetic-replay-b-0001')

    expect(await submit(B, undefined, { acceptedAt, key: 'synthetic-replay-b-0001' }))
      .toMatchObject({ ok: true, body: { data: { idempotent: true, application_id: `application-${B.company.slice(-2)}` } } })
    // The same key in company A finds no stored application there: a new application, refused.
    expectElapsed(await submit(A, undefined, { acceptedAt, key: 'synthetic-replay-b-0001' }), 'powerOfAttorney.acceptedAt')
    expect(reservations()).toEqual([])
  })
})

describe('staff repair of a stored website application whose period has since ended', () => {
  const stored = (tenant: Tenant, validity: unknown, acceptedAt = ACCEPTED_LONG_AGO): Row => ({
    id: `application-${tenant.company.slice(-2)}`, company_id: tenant.company, api_client_id: null, customer_id: tenant.customer,
    contract_id: null, customer_site_id: null, metering_point_id: null, status: 'received',
    payload: application(validity, acceptedAt), raw_payload: null, response_payload: {}, external_customer_id: 'external-7',
  })

  it.each<[string, unknown, string]>([
    ['a chosen period', { ends: 'end_date', end_date: '2026-11-30' }, ACCEPTED_LONG_AGO],
    ['the default period', undefined, '2025-11-01T10:00:00Z'],
  ])('%s: reports power_of_attorney_validity_elapsed and writes nothing; the other company is not read', async (_label, validity, acceptedAt) => {
    io.rows.website_customer_applications = [stored(A, validity, acceptedAt), stored(B, { ends: 'months', months: 12 })]
    io.rows.customers = [{ id: A.customer, company_id: A.company }, { id: B.customer, company_id: B.company }]

    const result = await repairWebsiteCustomerApplication(`application-${A.company.slice(-2)}`)

    expect(result).toMatchObject({ ok: false, status: 'failed', code: 'power_of_attorney_validity_elapsed', applicationId: `application-${A.company.slice(-2)}` })
    expect(io.calls.filter(call => call.op !== 'select')).toEqual([])
    expect(io.calls.map(call => call.table)).toEqual(['website_customer_applications', 'customers'])
  })
})
