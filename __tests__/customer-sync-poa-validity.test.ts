// The customer-portal sync API accepts the same fullmakt validity choice as the
// website and partner APIs (owner decision 2026-12-19): an optional `validity`
// object, parsed by the shared readApiPoaValidityInput/resolveApiPoaValidity
// and judged against the Stockholm acceptance day. Errors are 422
// POWER_OF_ATTORNEY_VALIDITY_INVALID / _ELAPSED (the sync's upper-case codes).
// valid_from/valid_to keep working; a validity that disagrees with them is
// refused. A period that has already ended (last valid day before today in
// Stockholm, owner decision 2026-12-19) is refused with _ELAPSED, also through
// the older valid_to and the default period (acceptance day and 12 months).
// The refusal comes after the idempotency lookup: a retry with the key of a
// completed request replays its answer, a new request is refused. Proved through the mounted POST /api/v1/customer/sync
// route, the real tenant sync and the real portal error mapper, with two
// companies and a pinned clock.
// Declared ports: in-memory Supabase tables (unique reference index, revocation
// stamp, write idempotency), a stubbed portal identity resolver, and stubbed
// evidence, authorization-chain, archive and domain-event writers. The database
// repeats the check (20261219510000, 20261219560000 and 20261219561000, proved in
// poa-portal-sync-validity-sql and poa-api-validity-elapsed-sql).
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import { publicReference } from '@/lib/integrations/publicReferences'
import { normalizePoaValidityChoice } from '@/lib/customers/poaValidity'

type Row = Record<string, unknown>
const database = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  sideEffects: [] as Row[],
  authorize: null as null | ((...args: unknown[]) => Promise<unknown>),
  log: [] as Row[],
}))

function revocationStamp(row: Row) {
  if (row.status === 'revoked') row.revoked_at = row.revoked_at ?? '2026-12-18T00:00:00.000Z'
  else row.revoked_at = null
}

function query(table: string) {
  if (!Object.hasOwn(database.tables, table)) throw new Error(`Unexpected table: ${table}`)
  const filters: Array<(row: Row) => boolean> = []
  let maximum = Infinity
  let patch: Row | null = null
  let inserted: Row | null = null
  let failure: { code: string; message: string } | null = null
  const matching = () => database.tables[table].filter(row => filters.every(filter => filter(row))).slice(0, maximum)
  const applyPatch = (rows: Row[]) => {
    for (const row of rows) {
      Object.assign(row, patch)
      if (table === 'powers_of_attorney') revocationStamp(row)
    }
  }
  const port = {
    select: () => port,
    eq: (field: string, value: unknown) => { filters.push(row => row[field] === value); return port },
    is: (field: string, value: unknown) => { filters.push(row => (row[field] ?? null) === value); return port },
    in: (field: string, values: unknown[]) => { filters.push(row => values.includes(row[field])); return port },
    match: (values: Row) => { for (const [field, value] of Object.entries(values)) filters.push(row => row[field] === value); return port },
    order: () => port,
    limit: (value: number) => { maximum = value; return port },
    update: (value: Row) => { patch = value; return port },
    insert: (value: Row) => {
      const row: Row = { id: `${table}-${database.tables[table].length + 1}`, ...value }
      if (table === 'powers_of_attorney') {
        if (row.reference && database.tables[table].some(other =>
          other.company_id === row.company_id && other.reference === row.reference)) {
          failure = { code: '23505', message: 'duplicate key value violates unique constraint "uq_powers_of_attorney_company_reference"' }
          return port
        }
        revocationStamp(row)
      }
      database.tables[table].push(row)
      inserted = row
      return port
    },
    maybeSingle: async () => {
      if (failure) return { data: null, error: failure }
      if (inserted) return { data: { ...inserted }, error: null }
      const rows = matching()
      if (patch) applyPatch(rows)
      return { data: rows[0] ?? null, error: null }
    },
    then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => {
      if (failure) return Promise.resolve({ data: null, error: failure }).then(resolve, reject)
      const rows = matching()
      if (patch) applyPatch(rows)
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject)
    },
  }
  return port
}

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: query } }))
vi.mock('@/lib/customer-portal/externalApi', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContextForIdentifiers: (...args: unknown[]) => database.authorize!(...args),
}))
vi.mock('@/lib/integrations/apiAuth', async (original) => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  logIntegrationApiRequest: async (entry: Row) => { database.log.push(entry) },
}))
vi.mock('@/lib/events/domainEvents', () => ({
  emitDomainEvent: async () => { database.sideEffects.push({ kind: 'event' }) },
  attemptWebhookFanoutFastPath: async () => undefined,
  replayScopedDomainEvent: async () => undefined,
}))
vi.mock('@/lib/customers/poaEvidenceCompletion', () => ({
  completePoaCaptureEvidence: async (input: Row) => { database.sideEffects.push({ kind: 'evidence', ...input }) },
}))
vi.mock('@/lib/legal/authorizationChain', () => ({
  ensureAuthorizationDocumentFromPowerOfAttorney: async (input: Row) => { database.sideEffects.push({ kind: 'authorization', ...input }) },
}))
vi.mock('@/lib/customers/poaDocuments', () => ({
  ensurePoaPdfArchive: async (input: Row) => { database.sideEffects.push({ kind: 'archive', ...input }) },
}))
const { POST } = await import('@/app/api/v1/customer/sync/route')
const { handleCustomerPortalRouteError } = await import('@/lib/customer-portal/externalApi')
const { syncTenantCustomerRecords } = await import('@/lib/customer-portal/tenantSync')
const { ApiInputError } = await import('@/lib/api/strictRequest')

const A = { company: '00000000-0000-4000-8000-0000000000a1', customer: '00000000-0000-4000-8000-0000000000a2',
  contract: '00000000-0000-4000-8000-0000000000a3', bundle: '00000000-0000-4000-8000-0000000000a4', module: '00000000-0000-4000-8000-0000000000a5' }
const B = { company: '00000000-0000-4000-8000-0000000000b1', customer: '00000000-0000-4000-8000-0000000000b2',
  contract: '00000000-0000-4000-8000-0000000000b3', bundle: '00000000-0000-4000-8000-0000000000b4', module: '00000000-0000-4000-8000-0000000000b5' }
type Tenant = typeof A
const ACCEPTED_AT = '2026-12-18T10:00:00+01:00'
const NOW = '2026-12-19T11:00:00Z'

const clientOf = (tenant: Tenant) => ({
  id: `client-${tenant.company.slice(-2)}`, company_id: tenant.company, name: 'Synthetic client', status: 'active',
  key_prefix: 'synthetic', secret_hash: 'synthetic-hash', scopes: ['customer_sync.write'], allowed_ips: [],
  rate_limit_per_minute: 60, expires_at: null,
}) as IntegrationApiClient
const identityOf = (tenant: Tenant) => ({
  id: null, company_id: tenant.company, customer_id: tenant.customer, external_customer_id: 'synthetic-external', email: null,
  customer_number: 'synthetic-number', auth_user_id: null, customer_portal_user_id: null, match_strength: 'exact',
  match_method: 'external_customer_id', provider: null, customer: { id: tenant.customer, company_id: tenant.company, status: 'active' },
})

let keyCounter = 0
function poaBody(tenant: Tenant, poa: Row, extra: Row = {}) {
  return {
    external_customer_id: 'synthetic-external',
    ...extra,
    power_of_attorney: {
      document_reference: publicReference('legal_document', tenant.company, tenant.module),
      scope: ['supplier_switch'],
      accepted: true,
      accepted_at: ACCEPTED_AT,
      signer_name: 'Synthetic Signer',
      signer_identity_number: '190001010000',
      method: 'bankid',
      ...poa,
    },
  }
}
async function sync(tenant: Tenant, poa: Row, extra: Row = {}, key?: string) {
  database.authorize = async () => ({ ok: true, startedAt: Date.now(), client: clientOf(tenant), identity: identityOf(tenant) })
  keyCounter += 1
  const response = await POST(new NextRequest('https://gridex.test/api/v1/customer/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': key ?? `synthetic-poa-validity-key-${String(keyCounter).padStart(4, '0')}` },
    body: JSON.stringify(poaBody(tenant, poa, extra)),
  }))
  return { status: response.status, body: await response.json() as Row }
}

const poas = (tenant: Tenant) => database.tables.powers_of_attorney.filter(row => row.company_id === tenant.company)
const otherCompanyRow = (): Row => ({
  id: 'b-poa', company_id: B.company, customer_id: B.customer, contract_id: B.contract, scope: 'supplier_switch', status: 'signed',
  reference: 'poa_b_reference', signed_scope_snapshot: ['supplier_switch'], valid_from: '2026-06-01', valid_to: '2027-05-31',
  // An earlier fullmakt of company B for another document version: a sync of B records a new one beside it.
  evidence_payload: { legal_bundle_version_document_id: 'b-earlier-module', scopes: ['supplier_switch'] }, revoked_at: null,
})

beforeEach(() => {
  database.sideEffects = []
  database.log = []
  // Noon in Stockholm on 19 December 2026; ACCEPTED_AT is the day before.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  database.tables = {
    customer_portal_write_idempotency: [],
    customers: [
      { id: A.customer, company_id: A.company, first_name: 'Före', metadata: {} },
      { id: B.customer, company_id: B.company, first_name: 'Annan', metadata: {} },
    ],
    customer_contracts: [A, B].map(tenant => ({
      id: tenant.contract, company_id: tenant.company, customer_id: tenant.customer, customer_site_id: null, site_id: null,
      metering_point_id: null, website_application_id: null, legal_bundle_version_id: tenant.bundle,
    })),
    website_customer_applications: [],
    legal_bundle_version_documents: [A, B].map(tenant => ({
      id: tenant.module, legal_bundle_version_id: tenant.bundle, module_key: 'power_of_attorney', legacy_legal_text_version_id: null,
      title: 'Fullmakt', rendered_body: 'Syntetisk fullmaktstext', content_sha256: 'a'.repeat(64), template_version: '1',
      created_at: '2026-01-01T00:00:00.000Z', origin: 'synthetic',
    })),
    powers_of_attorney: [otherCompanyRow()],
  }
})

afterEach(() => { vi.useRealTimers() })

const expectRefused = (result: { status: number; body: Row }, code: string) => {
  expect(result.status).toBe(422)
  expect(result.body).toMatchObject({ error: { code, field: 'power_of_attorney.validity' } })
}
const expectNothingStored = () => {
  expect(poas(A)).toEqual([])
  expect(database.tables.powers_of_attorney).toEqual([otherCompanyRow()])
  expect(database.tables.customers[0]).toMatchObject({ first_name: 'Före' })
  expect(database.sideEffects).toEqual([])
}

describe('customer sync with a fullmakt validity choice', () => {
  it('stores the chosen period, its frozen choice and passes it on; the other company is untouched', async () => {
    const result = await sync(A, { validity: { starts: 'fixed_date', start_date: '2027-01-01', ends: 'months', months: 6 } })

    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ data: { summary: { powers_of_attorney: { created: 1, updated: 0, skipped: 0 } } } })
    const [stored] = poas(A)
    const choice = normalizePoaValidityChoice({ starts: 'fixed_date', start_date: '2027-01-01', ends: 'months', months: 6 }, '2026-12-18')
    expect(stored).toMatchObject({ company_id: A.company, customer_id: A.customer, status: 'signed',
      valid_from: '2027-01-01', valid_to: '2027-06-30', valid_until: '2027-06-30' })
    expect((stored.evidence_payload as Row).validity_choice).toEqual(choice)
    expect((stored.evidence_payload as Row).source).toBe('customer_portal_api')
    expect(stored.fullmakt_snapshot).toMatchObject({ validity: choice, valid_from: '2027-01-01', valid_to: '2027-06-30' })
    expect(database.sideEffects).toContainEqual(expect.objectContaining({
      kind: 'authorization', companyId: A.company, validFrom: '2027-01-01', validTo: '2027-06-30' }))
    expect(database.tables.powers_of_attorney.find(row => row.id === 'b-poa')).toEqual(otherCompanyRow())
  })

  it('resolves the default start against the Stockholm acceptance day, camelCase dates included', async () => {
    // 23:30 UTC on 17 December is 18 December in Stockholm.
    const result = await sync(A, { accepted_at: '2026-12-17T23:30:00Z', validity: { ends: 'end_date', endDate: '2027-03-31' } })

    expect(result.status).toBe(200)
    expect(poas(A)[0]).toMatchObject({ valid_from: '2026-12-18', valid_to: '2027-03-31' })
  })

  it('the same choice in company B is stored in company B only', async () => {
    const result = await sync(B, { validity: { starts: 'on_signing', ends: 'months', months: 3 } })

    expect(result.status).toBe(200)
    expect(poas(A)).toEqual([])
    const created = poas(B).find(row => row.id !== 'b-poa')
    expect(created).toMatchObject({ company_id: B.company, customer_id: B.customer, valid_from: '2026-12-18', valid_to: '2027-03-17' })
    expect(poas(B).find(row => row.id === 'b-poa')).toEqual(otherCompanyRow())
  })

  it('accepts valid_from/valid_to sent with the validity when they are the resolved period', async () => {
    const result = await sync(A, { validity: { starts: 'on_signing', ends: 'months', months: 3 }, valid_from: '2026-12-18', valid_to: '2027-03-17' })

    expect(result.status).toBe(200)
    expect(poas(A)[0]).toMatchObject({ valid_from: '2026-12-18', valid_to: '2027-03-17' })
  })
})

describe('customer sync refuses an invalid validity with 422 and stores nothing', () => {
  it.each<[string, unknown]>([
    ['more than 36 months', { months: 40 }],
    ['an unknown key', { forever: true }],
    ['not an object', '12 months'],
    ['a start before the acceptance day', { starts: 'fixed_date', start_date: '2026-12-17' }],
    ['an end on or before the start (a passed last day)', { ends: 'end_date', end_date: '2026-12-18' }],
  ])('%s: POWER_OF_ATTORNEY_VALIDITY_INVALID', async (_label, validity) => {
    const result = await sync(A, { validity }, { profile: { first_name: 'Efter' } })

    expectRefused(result, 'POWER_OF_ATTORNEY_VALIDITY_INVALID')
    expectNothingStored()
    expect(database.log).toContainEqual(expect.objectContaining({ statusCode: 422, errorCode: 'POWER_OF_ATTORNEY_VALIDITY_INVALID' }))
  })

  it.each<[string, Row]>([
    ['valid_to', { valid_to: '2027-12-31' }],
    ['valid_from', { valid_from: '2026-12-20' }],
    ['both', { valid_from: '2027-01-01', valid_to: '2027-01-31' }],
  ])('a validity that disagrees with %s is refused, not picked silently', async (_label, dates) => {
    const result = await sync(A, { validity: { starts: 'on_signing', ends: 'months', months: 3 }, ...dates })

    expectRefused(result, 'POWER_OF_ATTORNEY_VALIDITY_INVALID')
    expect(result.body).toMatchObject({ error: { message: expect.stringContaining('valid_from/valid_to') } })
    expectNothingStored()
  })

  it('a direct call without the route parser is refused before any write', async () => {
    const payload = poaBody(A, { validity: { months: 40 } }, { profile: { first_name: 'Efter' } })
    const error = await syncTenantCustomerRecords({ client: clientOf(A), identity: identityOf(A) as never, payload: payload as never })
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ApiInputError)
    expect(error).toMatchObject({ status: 422, code: 'POWER_OF_ATTORNEY_VALIDITY_INVALID', field: 'power_of_attorney.validity' })
    expectNothingStored()
  })
})

describe('customer sync without a validity keeps valid_from/valid_to', () => {
  it('stores the sent dates as before and records no validity choice', async () => {
    const result = await sync(A, { valid_from: '2026-12-18', valid_to: '2027-02-28' })

    expect(result.status).toBe(200)
    const [stored] = poas(A)
    expect(stored).toMatchObject({ company_id: A.company, valid_from: '2026-12-18', valid_to: '2027-02-28' })
    expect(stored).not.toHaveProperty('valid_until')
    expect(stored.evidence_payload).not.toHaveProperty('validity_choice')
    expect(stored.fullmakt_snapshot).not.toHaveProperty('validity')
  })

  it('a null validity is the same as none', async () => {
    const result = await sync(A, { validity: null, valid_to: '2027-02-28' })

    expect(result.status).toBe(200)
    expect(poas(A)[0]).toMatchObject({ valid_from: '2026-12-18', valid_to: '2027-02-28' })
    expect(poas(A)[0].evidence_payload).not.toHaveProperty('validity_choice')
  })
})

describe('portal error mapper for the database validity check (20261219510000)', () => {
  const map = (message: string) => handleCustomerPortalRouteError({
    request: new NextRequest('https://gridex.test/api/v1/customer/sync', { method: 'POST' }),
    client: clientOf(A), startedAt: Date.now(), error: { code: '22023', message, details: 'internal detail' },
  })

  it.each(['poa_validity_invalid', 'poa_validity_mismatch', 'poa_validity_start_in_past', 'poa_validity_months_invalid',
    'poa_validity_end_before_start', 'poa_validity_too_long'])('%s is 422 POWER_OF_ATTORNEY_VALIDITY_INVALID', async (message) => {
    const response = map(message)
    expect(response.status).toBe(422)
    const body = await response.json()
    expect(body).toMatchObject({ error: { code: 'POWER_OF_ATTORNEY_VALIDITY_INVALID', field: 'power_of_attorney.validity' } })
    expect(JSON.stringify(body)).not.toContain('internal detail')
  })

  it('poa_validity_elapsed is 422 POWER_OF_ATTORNEY_VALIDITY_ELAPSED', async () => {
    const response = map('poa_validity_elapsed')
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ error: { code: 'POWER_OF_ATTORNEY_VALIDITY_ELAPSED', field: 'power_of_attorney.validity' } })
  })
})

describe('customer sync refuses a fullmakt period that has already ended (owner decision 2026-12-19)', () => {
  const LONG_AGO = '2026-06-01T10:00:00+02:00'
  const expectElapsed = (result: { status: number; body: Row }, field: string) => {
    expect(result.status).toBe(422)
    expect(result.body).toMatchObject({ error: { code: 'POWER_OF_ATTORNEY_VALIDITY_ELAPSED', field } })
  }

  it('a chosen period that ended before today: 422 _ELAPSED and nothing stored, in either company', async () => {
    const a = await sync(A, { accepted_at: LONG_AGO, validity: { starts: 'on_signing', ends: 'end_date', end_date: '2026-11-30' } },
      { profile: { first_name: 'Efter' } })
    expectElapsed(a, 'power_of_attorney.validity')
    expectNothingStored()
    expect(database.log).toContainEqual(expect.objectContaining({ statusCode: 422, errorCode: 'POWER_OF_ATTORNEY_VALIDITY_ELAPSED' }))

    const b = await sync(B, { accepted_at: LONG_AGO, validity: { ends: 'months', months: 3 } })
    expectElapsed(b, 'power_of_attorney.validity')
    expect(database.tables.powers_of_attorney).toEqual([otherCompanyRow()])
  })

  it('a chosen period ending yesterday is refused; one ending today is stored for the calling company only', async () => {
    expectElapsed(await sync(A, { accepted_at: LONG_AGO, validity: { ends: 'end_date', end_date: '2026-12-18' } }), 'power_of_attorney.validity')
    expectNothingStored()

    const result = await sync(B, { accepted_at: LONG_AGO, validity: { ends: 'end_date', end_date: '2026-12-19' } })
    expect(result.status).toBe(200)
    expect(poas(A)).toEqual([])
    expect(poas(B).find(row => row.id !== 'b-poa')).toMatchObject({ company_id: B.company, customer_id: B.customer,
      valid_from: '2026-06-01', valid_to: '2026-12-19', valid_until: '2026-12-19' })
  })

  it('the older valid_to before today: 422 _ELAPSED on power_of_attorney.valid_to, nothing stored', async () => {
    const result = await sync(A, { accepted_at: LONG_AGO, valid_from: '2026-06-01', valid_to: '2026-12-18' }, { profile: { first_name: 'Efter' } })

    expectElapsed(result, 'power_of_attorney.valid_to')
    expectNothingStored()
  })

  it('the older valid_to of today is stored as sent; company A is untouched', async () => {
    const result = await sync(B, { accepted_at: LONG_AGO, valid_from: '2026-06-01', valid_to: '2026-12-19' })

    expect(result.status).toBe(200)
    expect(poas(B).find(row => row.id !== 'b-poa')).toMatchObject({ valid_from: '2026-06-01', valid_to: '2026-12-19' })
    expect(poas(A)).toEqual([])
  })

  it('the Stockholm day decides at midnight, for validity and for valid_to', async () => {
    // 22:59:59 UTC is 23:59:59 on 19 December in Stockholm: the last day is still today.
    vi.setSystemTime(new Date('2026-12-19T22:59:59Z'))
    expect((await sync(A, { accepted_at: LONG_AGO, validity: { ends: 'end_date', end_date: '2026-12-19' } })).status).toBe(200)
    expect(poas(A)).toHaveLength(1)

    // 23:00:00 UTC is midnight, 20 December in Stockholm, although the UTC date is still the 19th.
    vi.setSystemTime(new Date('2026-12-19T23:00:00Z'))
    expectElapsed(await sync(B, { accepted_at: LONG_AGO, validity: { ends: 'end_date', end_date: '2026-12-19' } }), 'power_of_attorney.validity')
    expectElapsed(await sync(B, { accepted_at: LONG_AGO, valid_to: '2026-12-19' }), 'power_of_attorney.valid_to')
    expect(database.tables.powers_of_attorney.filter(row => row.company_id === B.company)).toEqual([otherCompanyRow()])
    expect(poas(A)).toHaveLength(1)
  })

  it('a direct call without the route parser is refused before any write', async () => {
    const payload = poaBody(A, { accepted_at: LONG_AGO, valid_to: '2026-11-30' }, { profile: { first_name: 'Efter' } })
    const error = await syncTenantCustomerRecords({ client: clientOf(A), identity: identityOf(A) as never, payload: payload as never })
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(ApiInputError)
    expect(error).toMatchObject({ status: 422, code: 'POWER_OF_ATTORNEY_VALIDITY_ELAPSED', field: 'power_of_attorney.valid_to' })
    expectNothingStored()
  })
})

describe('customer sync without validity or valid_to: the default period (acceptance day and 12 months)', () => {
  const expectElapsed = (result: { status: number; body: Row }) => {
    expect(result.status).toBe(422)
    expect(result.body).toMatchObject({ error: { code: 'POWER_OF_ATTORNEY_VALIDITY_ELAPSED', field: 'power_of_attorney.accepted_at' } })
  }

  it('accepted more than 12 months ago: 422 and nothing stored, in each company', async () => {
    expectElapsed(await sync(A, { accepted_at: '2025-11-01T10:00:00+01:00' }, { profile: { first_name: 'Efter' } }))
    expectNothingStored()
    expectElapsed(await sync(B, { accepted_at: '2025-06-01T10:00:00+02:00' }))
    expect(database.tables.powers_of_attorney).toEqual([otherCompanyRow()])
  })

  it('a default period ending today is stored; one that ended yesterday is refused', async () => {
    // Accepted 20 December 2025 in Stockholm: valid through 19 December 2026.
    expect((await sync(A, { accepted_at: '2025-12-20T10:00:00+01:00' })).status).toBe(200)
    expect(poas(A)).toEqual([expect.objectContaining({ company_id: A.company, valid_from: '2025-12-20' })])
    expectElapsed(await sync(B, { accepted_at: '2025-12-19T10:00:00+01:00' }))
    expect(database.tables.powers_of_attorney.filter(row => row.company_id === B.company)).toEqual([otherCompanyRow()])
  })

  it('the acceptance day and today are Stockholm days', async () => {
    // 23:30 UTC on 19 December 2025 is 20 December in Stockholm: valid through 19 December 2026.
    vi.setSystemTime(new Date('2026-12-19T22:59:59Z'))
    expect((await sync(A, { accepted_at: '2025-12-19T23:30:00Z' })).status).toBe(200)
    vi.setSystemTime(new Date('2026-12-19T23:00:00Z'))
    expectElapsed(await sync(B, { accepted_at: '2025-12-19T23:30:00Z' }))
    expect(poas(A)).toHaveLength(1)
  })
})

describe('a sync retry with the request key of a completed request keeps its answer', () => {
  it.each<[string, Row]>([
    ['a chosen period', { accepted_at: '2026-06-01T10:00:00+02:00', validity: { ends: 'end_date', end_date: '2026-11-30' } }],
    // Accepted 1 December 2025: valid through 30 November 2026.
    ['the default period', { accepted_at: '2025-12-01T10:00:00+01:00' }],
  ])('%s that has ended since: the same key replays, a new key is refused', async (_label, poa) => {
    // Completed while the period still ran.
    vi.setSystemTime(new Date('2026-11-15T11:00:00Z'))
    const first = await sync(A, poa, {}, 'synthetic-replay-key-0001')
    expect(first.status).toBe(200)
    const stored = database.tables.powers_of_attorney.length
    const ledger = database.tables.customer_portal_write_idempotency.length

    vi.setSystemTime(new Date(NOW))
    const replay = await sync(A, poa, {}, 'synthetic-replay-key-0001')
    expect(replay.status).toBe(200)
    expect(replay.body.data).toEqual(first.body.data)
    expect(database.tables.powers_of_attorney).toHaveLength(stored)

    const fresh = await sync(A, poa, {}, 'synthetic-replay-key-0002')
    expect(fresh.status).toBe(422)
    expect(fresh.body).toMatchObject({ error: { code: 'POWER_OF_ATTORNEY_VALIDITY_ELAPSED' } })
    expect(database.tables.powers_of_attorney).toHaveLength(stored)
    // The refused request claims no key: a later retry with it is judged afresh.
    expect(database.tables.customer_portal_write_idempotency).toHaveLength(ledger)
  })

  it('a completed key of company A does not replay for company B', async () => {
    const poa = { accepted_at: '2025-12-01T10:00:00+01:00' }
    vi.setSystemTime(new Date('2026-11-15T11:00:00Z'))
    expect((await sync(A, poa, {}, 'synthetic-replay-key-0003')).status).toBe(200)
    vi.setSystemTime(new Date(NOW))
    expect((await sync(B, poa, {}, 'synthetic-replay-key-0003')).status).toBe(422)
    expect(database.tables.powers_of_attorney.filter(row => row.company_id === B.company)).toEqual([otherCompanyRow()])
  })
})
