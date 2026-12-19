// Plan 2026-12-19 section 13 row 15v: a customer sync without a validity choice
// took valid_from from the UTC date part of accepted_at (acceptedAt.slice(0, 10))
// instead of the Europe/Stockholm calendar day of the acceptance, and passed no
// last day to the authorization scope. Now valid_from is the Stockholm day and
// the scope gets the default last day (the day before the same date 12 months
// later, defaultPowerOfAttorneyLastValidDay = the database rule
// gridex_power_of_attorney_default_validity_v1, which fills the fullmakt row's
// own valid_to). Proved around midnight, both summer-time changes and with an
// offset that is not Stockholm's, through the mounted POST /api/v1/customer/sync
// route and the real tenant sync, with two companies.
// Declared ports: in-memory Supabase tables and stubbed evidence,
// authorization-chain, archive and domain-event writers (as in
// customer-sync-poa-validity.test.ts).
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import { publicReference } from '@/lib/integrations/publicReferences'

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

const A = { company: '00000000-0000-4000-8000-0000000000a1', customer: '00000000-0000-4000-8000-0000000000a2',
  contract: '00000000-0000-4000-8000-0000000000a3', bundle: '00000000-0000-4000-8000-0000000000a4', module: '00000000-0000-4000-8000-0000000000a5' }
const B = { company: '00000000-0000-4000-8000-0000000000b1', customer: '00000000-0000-4000-8000-0000000000b2',
  contract: '00000000-0000-4000-8000-0000000000b3', bundle: '00000000-0000-4000-8000-0000000000b4', module: '00000000-0000-4000-8000-0000000000b5' }
type Tenant = typeof A
const ACCEPTED_AT = '2026-12-18T10:00:00+01:00'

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
async function sync(tenant: Tenant, poa: Row, extra: Row = {}) {
  database.authorize = async () => ({ ok: true, startedAt: Date.now(), client: clientOf(tenant), identity: identityOf(tenant) })
  keyCounter += 1
  const response = await POST(new NextRequest('https://gridex.test/api/v1/customer/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': `synthetic-poa-validity-key-${String(keyCounter).padStart(4, '0')}` },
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

const authorizations = (tenant: Tenant) => database.sideEffects.filter(effect => effect.kind === 'authorization' && effect.companyId === tenant.company)

describe('customer sync without a validity choice: the Stockholm acceptance day', () => {
  it.each<[string, string, string, string]>([
    ['23:30 UTC in winter is the next Stockholm day', '2026-12-18T23:30:00Z', '2026-12-19', '2027-12-18'],
    ['22:59:59 UTC in winter is still the same Stockholm day', '2026-12-18T22:59:59Z', '2026-12-18', '2027-12-17'],
    ['the first summer-time evening: 22:30 UTC is 00:30 the next day', '2026-03-29T22:30:00Z', '2026-03-30', '2027-03-29'],
    ['the night summer time starts: 23:30 UTC is 00:30 winter time', '2026-03-28T23:30:00Z', '2026-03-29', '2027-03-28'],
    ['the last summer-time evening: 22:30 UTC is 00:30 the next day', '2026-10-24T22:30:00Z', '2026-10-25', '2027-10-24'],
    ['after summer time ends: 22:30 UTC is 23:30 the same day', '2026-10-25T22:30:00Z', '2026-10-25', '2027-10-24'],
    ['another offset: 01:30+05:00 is the evening before in Stockholm', '2026-12-19T01:30:00+05:00', '2026-12-18', '2027-12-17'],
  ])('%s', async (_label, acceptedAt, day, lastDay) => {
    const result = await sync(A, { accepted_at: acceptedAt })

    expect(result.status).toBe(200)
    const [stored] = poas(A)
    expect(stored).toMatchObject({ company_id: A.company, customer_id: A.customer, accepted_at: acceptedAt, valid_from: day })
    // The row's own last day is left to the database default rule, which records its marker.
    expect(stored.valid_to ?? null).toBeNull()
    expect(authorizations(A)).toEqual([expect.objectContaining({ companyId: A.company, customerId: A.customer, validFrom: day, validTo: lastDay })])
    expect(database.tables.powers_of_attorney.find(row => row.id === 'b-poa')).toEqual(otherCompanyRow())
    expect(authorizations(B)).toEqual([])
  })

  it('company B gets its own Stockholm day and company A nothing', async () => {
    const result = await sync(B, { accepted_at: '2026-12-18T23:30:00Z' })

    expect(result.status).toBe(200)
    expect(poas(A)).toEqual([])
    expect(poas(B).find(row => row.id !== 'b-poa')).toMatchObject({ company_id: B.company, customer_id: B.customer, valid_from: '2026-12-19' })
    expect(poas(B).find(row => row.id === 'b-poa')).toEqual(otherCompanyRow())
    expect(authorizations(B)).toEqual([expect.objectContaining({ validFrom: '2026-12-19', validTo: '2027-12-18' })])
    expect(authorizations(A)).toEqual([])
  })

  it('a sent valid_from without a last day keeps the sent day; the scope still gets the default last day', async () => {
    const result = await sync(A, { accepted_at: '2026-12-18T23:30:00Z', valid_from: '2026-12-21' })

    expect(result.status).toBe(200)
    expect(poas(A)[0]).toMatchObject({ valid_from: '2026-12-21' })
    expect(authorizations(A)).toEqual([expect.objectContaining({ validFrom: '2026-12-21', validTo: '2027-12-18' })])
  })

  it('sent dates are stored and passed on as sent', async () => {
    const result = await sync(A, { accepted_at: '2026-12-18T23:30:00Z', valid_from: '2026-12-19', valid_to: '2027-02-28' })

    expect(result.status).toBe(200)
    expect(poas(A)[0]).toMatchObject({ valid_from: '2026-12-19', valid_to: '2027-02-28' })
    expect(authorizations(A)).toEqual([expect.objectContaining({ validFrom: '2026-12-19', validTo: '2027-02-28' })])
  })
})
