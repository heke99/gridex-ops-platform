// An integration client that resends the reference of an ended fullmakt gets
// 409 POWER_OF_ATTORNEY_REFERENCE_CONFLICT with a plain Swedish message, not a
// generic 500. Proved through the mounted POST /api/v1/customer/sync route, the
// real tenant sync and the real portal error mapper.
// Declared ports: in-memory Supabase tables (unique reference index and the
// revocation stamp trigger), a stubbed portal identity resolver, and stubbed
// evidence, authorization-chain, archive and domain-event writers.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import { publicReference } from '@/lib/integrations/publicReferences'

type Row = Record<string, unknown>
const database = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  sideEffects: [] as string[],
  authorize: null as null | ((...args: unknown[]) => Promise<unknown>),
  log: [] as Row[],
  evidenceGuard: false,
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
    update: (value: Row) => {
      patch = value
      // gridex_power_of_attorney_terminal_guard_v1 (20261219110000): the signer
      // of a signed fullmakt is never replaced.
      if (table === 'powers_of_attorney' && database.evidenceGuard) {
        const replacesSigner = (row: Row) => row.status === 'signed' && Boolean(row.signer_name) &&
          'signer_name' in value && value.signer_name !== row.signer_name
        const guarded = port
        const original = guarded.maybeSingle
        guarded.maybeSingle = async () => matching().some(replacesSigner)
          ? { data: null, error: { code: '55000', message: 'power_of_attorney_signed_evidence_immutable' } }
          : original()
      }
      return port
    },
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
  emitDomainEvent: async () => { database.sideEffects.push('event') },
  attemptWebhookFanoutFastPath: async () => undefined,
  replayScopedDomainEvent: async () => undefined,
}))
vi.mock('@/lib/customers/poaEvidenceCompletion', () => ({
  completePoaCaptureEvidence: async (input: Row) => { database.sideEffects.push(`evidence:${input.powerOfAttorneyId}`) },
}))
vi.mock('@/lib/legal/authorizationChain', () => ({
  ensureAuthorizationDocumentFromPowerOfAttorney: async (input: Row) => { database.sideEffects.push(`authorization:${input.powerOfAttorneyId}`) },
}))
vi.mock('@/lib/customers/poaDocuments', () => ({
  ensurePoaPdfArchive: async (input: Row) => { database.sideEffects.push(`archive:${input.powerOfAttorneyId}`) },
}))

const { POST } = await import('@/app/api/v1/customer/sync/route')
const { handleCustomerPortalRouteError } = await import('@/lib/customer-portal/externalApi')

const COMPANY = '00000000-0000-4000-8000-0000000000c1'
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000000d1'
const CUSTOMER = '00000000-0000-4000-8000-0000000000c2'
const OTHER_CUSTOMER = '00000000-0000-4000-8000-0000000000d2'
const CONTRACT = '00000000-0000-4000-8000-0000000000c3'
const BUNDLE = '00000000-0000-4000-8000-0000000000c4'
const MODULE = '00000000-0000-4000-8000-0000000000c5'
const REFERENCE = 'poa_synthetic_reference_conflict'
const SCOPES = ['supplier_switch']
const CONFLICT_MESSAGE =
  'Fullmakten med denna referens är avslutad eller gäller ett annat dokument eller en annan omfattning. En ny fullmakt kräver en ny referens.'

const IMMUTABLE_MESSAGE =
  'Fullmakten är avslutad eller redan signerad, och dess signeringsuppgifter kan inte ändras. Skicka en ny fullmakt med en ny referens.'

const client = {
  id: 'synthetic-client', company_id: COMPANY, name: 'Synthetic client', status: 'active',
  key_prefix: 'synthetic', secret_hash: 'synthetic-hash', scopes: ['customer_sync.write'], allowed_ips: [],
  rate_limit_per_minute: 60, expires_at: null,
} as IntegrationApiClient
const identity = {
  id: null, company_id: COMPANY, customer_id: CUSTOMER, external_customer_id: 'synthetic-external', email: null,
  customer_number: 'synthetic-number', auth_user_id: null, customer_portal_user_id: null, match_strength: 'exact',
  match_method: 'external_customer_id', provider: null, customer: { id: CUSTOMER, company_id: COMPANY, status: 'active' },
}

function syncRequest(idempotencyKey = 'synthetic-poa-conflict-key-0001') {
  return new NextRequest('https://gridex.test/api/v1/customer/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
    body: JSON.stringify({
      external_customer_id: 'synthetic-external',
      power_of_attorney: {
        power_of_attorney_reference: REFERENCE,
        document_reference: publicReference('legal_document', COMPANY, MODULE),
        scope: SCOPES,
        accepted: true,
        accepted_at: '2026-12-18T10:00:00+01:00',
        signer_name: 'Synthetic Signer',
        signer_identity_number: '190001010000',
        method: 'bankid',
      },
    }),
  })
}

function storedPoa(overrides: Row): Row {
  return {
    id: 'stored-poa', company_id: COMPANY, customer_id: CUSTOMER, contract_id: CONTRACT, scope: 'supplier_switch',
    reference: REFERENCE, signed_scope_snapshot: SCOPES, legal_text_version_id: null,
    evidence_payload: { legal_bundle_version_document_id: MODULE, scopes: SCOPES },
    signer_name: 'Synthetic Signer', signer_identity_number: '190001010000', method: 'bankid',
    metadata: {}, signed_at: '2026-01-01T00:00:00.000Z', valid_from: '2026-01-01', valid_to: null,
    revoked_at: null, created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

beforeEach(() => {
  database.evidenceGuard = false
  database.sideEffects = []
  database.log = []
  database.authorize = async () => ({ ok: true, startedAt: Date.now(), client, identity })
  database.tables = {
    customer_portal_write_idempotency: [],
    customer_contracts: [{
      id: CONTRACT, company_id: COMPANY, customer_id: CUSTOMER, customer_site_id: null, site_id: null,
      metering_point_id: null, website_application_id: null, legal_bundle_version_id: BUNDLE,
    }],
    website_customer_applications: [],
    legal_bundle_version_documents: [{
      id: MODULE, legal_bundle_version_id: BUNDLE, module_key: 'power_of_attorney', legacy_legal_text_version_id: null,
      title: 'Fullmakt', rendered_body: 'Syntetisk fullmaktstext', content_sha256: 'a'.repeat(64), template_version: '1',
      created_at: '2026-01-01T00:00:00.000Z', origin: 'synthetic',
    }],
    powers_of_attorney: [],
  }
})

describe('customer sync answers 409 for the reference of an ended fullmakt', () => {
  it.each([
    ['revoked', { status: 'revoked', revoked_at: '2026-06-01T08:00:00.000Z' }],
    ['replaced', { status: 'replaced' }],
    ['expired', { status: 'signed', valid_to: '2026-06-30' }],
    ['rejected', { status: 'rejected', signed_at: null }],
  ])('%s fullmakt: 409 with a plain Swedish message, and the row stays as it was', async (_label, state) => {
    const stored = storedPoa(state)
    database.tables.powers_of_attorney = [stored]
    const before = structuredClone(stored)

    const response = await POST(syncRequest())

    expect(response.status).toBe(409)
    const body = await response.json()
    expect(body).toMatchObject({
      error: { code: 'POWER_OF_ATTORNEY_REFERENCE_CONFLICT', message: CONFLICT_MESSAGE },
      request_id: response.headers.get('x-request-id'),
    })
    expect(JSON.stringify(body)).not.toContain('stored-poa')
    expect(database.tables.powers_of_attorney).toEqual([before])
    expect(database.sideEffects).toEqual([])
    expect(database.log).toContainEqual(expect.objectContaining({
      statusCode: 409, errorCode: 'POWER_OF_ATTORNEY_REFERENCE_CONFLICT',
    }))
    expect(database.tables.customer_portal_write_idempotency).toEqual([
      expect.objectContaining({ company_id: COMPANY, status: 'failed' }),
    ])
  })

  it('an ended fullmakt with the same reference in another company does not block this company', async () => {
    const foreign = storedPoa({
      id: 'foreign-poa', company_id: OTHER_COMPANY, customer_id: OTHER_CUSTOMER,
      status: 'revoked', revoked_at: '2026-06-01T08:00:00.000Z',
    })
    database.tables.powers_of_attorney = [foreign]
    const before = structuredClone(foreign)

    const response = await POST(syncRequest('synthetic-poa-conflict-key-0002'))

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      data: { summary: { powers_of_attorney: { created: 1, updated: 0, skipped: 0 } } },
    })
    expect(database.tables.powers_of_attorney[0]).toEqual(before)
    expect(database.tables.powers_of_attorney[1]).toMatchObject({
      company_id: COMPANY, customer_id: CUSTOMER, reference: REFERENCE, status: 'signed', revoked_at: null,
    })
  })
})

describe('customer sync answers 409 when the database guard keeps a signed fullmakt', () => {
  it('a signed fullmakt that is not yet sendable keeps its signer: 409 and the row stays as it was', async () => {
    database.evidenceGuard = true
    const stored = storedPoa({ status: 'signed', method: null, signer_name: 'Original Signer' })
    database.tables.powers_of_attorney = [stored]
    const before = structuredClone(stored)

    const response = await POST(syncRequest('synthetic-poa-conflict-key-0003'))

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      error: { code: 'POWER_OF_ATTORNEY_IMMUTABLE', message: IMMUTABLE_MESSAGE },
    })
    expect(database.tables.powers_of_attorney).toEqual([before])
    expect(database.sideEffects).toEqual([])
    expect(database.log).toContainEqual(expect.objectContaining({ statusCode: 409, errorCode: 'POWER_OF_ATTORNEY_IMMUTABLE' }))
  })
})

describe('portal error mapper', () => {
  it('maps the reference conflict to 409 and logs it', async () => {
    const response = handleCustomerPortalRouteError({
      request: new NextRequest('https://gridex.test/api/v1/customer/sync', { method: 'POST' }),
      client,
      startedAt: Date.now(),
      error: new Error('POWER_OF_ATTORNEY_REFERENCE_CONFLICT'),
    })

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      error: { code: 'POWER_OF_ATTORNEY_REFERENCE_CONFLICT', message: CONFLICT_MESSAGE },
    })
    expect(database.log).toContainEqual(expect.objectContaining({
      client, statusCode: 409, errorCode: 'POWER_OF_ATTORNEY_REFERENCE_CONFLICT',
    }))
  })

  it.each(['power_of_attorney_ended', 'power_of_attorney_revocation_immutable', 'power_of_attorney_signed_evidence_immutable'])(
    'maps the database guard error %s to 409', async (message) => {
      const response = handleCustomerPortalRouteError({
        request: new NextRequest('https://gridex.test/api/v1/customer/sync', { method: 'POST' }),
        client,
        startedAt: Date.now(),
        error: { code: '55000', message, details: 'internal detail' },
      })

      expect(response.status).toBe(409)
      const body = await response.json()
      expect(body).toMatchObject({ error: { code: 'POWER_OF_ATTORNEY_IMMUTABLE', message: IMMUTABLE_MESSAGE } })
      expect(JSON.stringify(body)).not.toContain('internal detail')
    })

  it('keeps an unrelated failure that only mentions the code as a generic 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const response = handleCustomerPortalRouteError({
      request: new NextRequest('https://gridex.test/api/v1/customer/sync', { method: 'POST' }),
      client,
      startedAt: Date.now(),
      error: new Error('upstream failed after POWER_OF_ATTORNEY_REFERENCE_CONFLICT'),
    })

    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ error: { code: 'customer_portal_internal_error' } })
  })
})
