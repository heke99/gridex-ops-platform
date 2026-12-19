// A fullmakt that has ended (revoked, replaced, expired or rejected) stays ended.
// When an integration client resends the same power of attorney through the
// tenant sync, the sync must not update the ended row back to signed. With a
// reference (unique per company) it reports a reference conflict; without one
// it records a new fullmakt and leaves the ended row untouched.
// Declared ports: in-memory Supabase tables that emulate the unique reference
// index and gridex_power_of_attorney_revocation_stamp_v1, stubbed evidence,
// authorization-chain and archive writers.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import type { LinkedPortalIdentity } from '@/lib/customer-portal/externalApi'
import { parseTenantCustomerSyncPayload } from '@/lib/customer-portal/customerSyncContract'
import { publicReference } from '@/lib/integrations/publicReferences'
import { syncTenantCustomerRecords, type TenantCustomerSyncPayload } from '@/lib/customer-portal/tenantSync'

type Row = Record<string, unknown>
const database = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  sideEffects: [] as string[],
  beforePoaUpdate: null as null | (() => void),
  archiveError: null as Error | null,
}))

// gridex_power_of_attorney_revocation_stamp_v1: revoked stamps revoked_at,
// any other status clears it.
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
      if (table === 'powers_of_attorney' && database.beforePoaUpdate) {
        database.beforePoaUpdate()
        database.beforePoaUpdate = null
  database.archiveError = null
      }
      return port
    },
    insert: (value: Row) => {
      const row: Row = { id: `${table}-${database.tables[table].length + 1}`, ...value }
      if (table === 'powers_of_attorney') {
        // uq_powers_of_attorney_company_reference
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
      if (inserted) return { data: { id: inserted.id, status: inserted.status }, error: null }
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
vi.mock('@/lib/events/domainEvents', () => ({
  emitDomainEvent: async () => { database.sideEffects.push('event') },
  attemptWebhookFanoutFastPath: async () => undefined,
  replayScopedDomainEvent: async () => undefined,
}))
vi.mock('@/lib/customer-portal/customerResolver', () => ({ isMissingPortalSchemaError: () => false }))
vi.mock('@/lib/customers/poaEvidenceCompletion', () => ({
  completePoaCaptureEvidence: async (input: Row) => { database.sideEffects.push(`evidence:${input.powerOfAttorneyId}`) },
}))
vi.mock('@/lib/legal/authorizationChain', () => ({
  ensureAuthorizationDocumentFromPowerOfAttorney: async (input: Row) => { database.sideEffects.push(`authorization:${input.powerOfAttorneyId}`) },
}))
vi.mock('@/lib/customers/poaDocuments', () => ({
  ensurePoaPdfArchive: async (input: Row) => {
    if (database.archiveError) throw database.archiveError
    database.sideEffects.push(`archive:${input.powerOfAttorneyId}`)
  },
}))

import { ApiInputError } from '@/lib/api/strictRequest'

const COMPANY = '00000000-0000-4000-8000-0000000000b1'
const CUSTOMER = '00000000-0000-4000-8000-0000000000b2'
const CONTRACT = '00000000-0000-4000-8000-0000000000b3'
const BUNDLE = '00000000-0000-4000-8000-0000000000b4'
const MODULE = '00000000-0000-4000-8000-0000000000b5'
const REFERENCE = 'poa_synthetic_reference_01'
const SCOPES = ['supplier_switch']
const client = { id: 'synthetic-client', company_id: COMPANY } as IntegrationApiClient
const identity = {
  id: null, company_id: COMPANY, customer_id: CUSTOMER, external_customer_id: 'synthetic-external', email: null,
  customer_number: 'synthetic-number', auth_user_id: null, customer_portal_user_id: null, match_strength: 'exact',
  match_method: 'external_customer_id', provider: null, customer: { id: CUSTOMER, company_id: COMPANY, status: 'active' },
} as unknown as LinkedPortalIdentity

function payload(reference: string | undefined = REFERENCE) {
  return parseTenantCustomerSyncPayload({
    external_customer_id: 'synthetic-external',
    power_of_attorney: {
      ...(reference ? { power_of_attorney_reference: reference } : {}),
      document_reference: publicReference('legal_document', COMPANY, MODULE),
      scope: SCOPES,
      accepted: true,
      accepted_at: '2026-12-18T10:00:00+01:00',
      signer_name: 'Synthetic Signer',
      signer_identity_number: '190001010000',
      method: 'bankid',
    },
  }) as TenantCustomerSyncPayload
}

function endedPoa(overrides: Row): Row {
  return {
    id: 'ended-poa', company_id: COMPANY, customer_id: CUSTOMER, contract_id: CONTRACT, scope: 'supplier_switch',
    reference: REFERENCE, signed_scope_snapshot: SCOPES, legal_text_version_id: null,
    evidence_payload: { legal_bundle_version_document_id: MODULE, scopes: SCOPES },
    signer_name: 'Synthetic Signer', signer_identity_number: '190001010000', method: 'bankid',
    metadata: {}, signed_at: '2026-01-01T00:00:00.000Z', valid_from: '2026-01-01', valid_to: null,
    revoked_at: null, created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

const powersOfAttorney = () => database.tables.powers_of_attorney

beforeEach(() => {
  database.sideEffects = []
  database.beforePoaUpdate = null
  database.tables = {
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

const ENDED: Array<[string, Row]> = [
  ['revoked', { status: 'revoked', revoked_at: '2026-06-01T08:00:00.000Z' }],
  ['expired by stored status', { status: 'expired' }],
  ['expired by its validity end', { status: 'signed', valid_to: '2026-06-30' }],
  ['rejected', { status: 'rejected', signed_at: null }],
  ['replaced', { status: 'replaced' }],
]

describe('tenant sync resend of an ended fullmakt with the same reference', () => {
  it.each(ENDED)('reports a reference conflict and leaves a %s fullmakt ended', async (_label, state) => {
    const stored = endedPoa(state)
    database.tables.powers_of_attorney = [stored]
    const before = structuredClone(stored)

    await expect(syncTenantCustomerRecords({ client, identity, payload: payload() }))
      .rejects.toThrow('POWER_OF_ATTORNEY_REFERENCE_CONFLICT')

    expect(powersOfAttorney()).toEqual([before])
    expect(database.sideEffects).toEqual([])
  })
})

describe('tenant sync resend of an ended fullmakt without a reference', () => {
  it('records a new signed fullmakt and leaves the revoked one with its revocation time', async () => {
    const stored = endedPoa({ reference: null, status: 'revoked', revoked_at: '2026-06-01T08:00:00.000Z' })
    database.tables.powers_of_attorney = [stored]
    const before = structuredClone(stored)

    const result = await syncTenantCustomerRecords({ client, identity, payload: payload(null as unknown as undefined) })

    expect(result.summary.powers_of_attorney).toEqual({ created: 1, updated: 0, skipped: 0 })
    expect(powersOfAttorney()).toHaveLength(2)
    expect(powersOfAttorney()[0]).toEqual(before)
    const created = powersOfAttorney()[1]
    expect(created).toMatchObject({ company_id: COMPANY, customer_id: CUSTOMER, status: 'signed', revoked_at: null })
    expect(database.sideEffects).toEqual(expect.arrayContaining([`evidence:${created.id}`, `authorization:${created.id}`]))
    expect(database.sideEffects.some(effect => effect.endsWith(':ended-poa'))).toBe(false)
  })
})

describe('tenant sync resend of a fullmakt that is still open', () => {
  it('completes the same draft row to signed, as before', async () => {
    database.tables.powers_of_attorney = [endedPoa({ id: 'draft-poa', status: 'draft', signed_at: null })]

    const result = await syncTenantCustomerRecords({ client, identity, payload: payload() })

    expect(result.summary.powers_of_attorney).toEqual({ created: 0, updated: 1, skipped: 0 })
    expect(powersOfAttorney()).toHaveLength(1)
    expect(powersOfAttorney()[0]).toMatchObject({ id: 'draft-poa', status: 'signed', revoked_at: null })
  })
})

describe('tenant sync resend while the fullmakt is revoked at the same time', () => {
  it('does not overwrite a revocation made after the row was read', async () => {
    const stored = endedPoa({ id: 'draft-poa', status: 'draft', signed_at: null })
    database.tables.powers_of_attorney = [stored]
    database.beforePoaUpdate = () => Object.assign(stored, { status: 'revoked', revoked_at: '2026-12-18T09:59:00.000Z' })

    await expect(syncTenantCustomerRecords({ client, identity, payload: payload() }))
      .rejects.toThrow('POWER_OF_ATTORNEY_PERSISTENCE_FAILED')

    expect(powersOfAttorney()).toHaveLength(1)
    expect(powersOfAttorney()[0]).toMatchObject({ status: 'revoked', revoked_at: '2026-12-18T09:59:00.000Z' })
    expect(database.sideEffects).toEqual([])
  })
})

describe('tenant sync when the fullmakt archive fails for a known cause (avsnitt 13 punkt 5)', () => {
  it('answers with the specific status instead of a generic error; the signed fullmakt stays', async () => {
    database.tables.powers_of_attorney = [endedPoa({ id: 'draft-poa', status: 'draft', signed_at: null })]
    database.archiveError = Object.assign(new Error('Fullmaktens kund vid godkännandet kan inte fastställas.'),
      { code: 'poa_acceptance_identity_uncertain', uncertain: ['kund'] })
    const error = await syncTenantCustomerRecords({ client, identity, payload: payload() }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ApiInputError)
    expect(error).toMatchObject({ status: 409, code: 'POA_ACCEPTANCE_IDENTITY_UNCERTAIN', field: 'power_of_attorney',
      message: 'Fullmaktens kund vid godkännandet kan inte fastställas.' })
    expect(powersOfAttorney()[0]).toMatchObject({ id: 'draft-poa', company_id: COMPANY, status: 'signed' })
  })

  it('passes any other archive failure through unchanged', async () => {
    database.tables.powers_of_attorney = [endedPoa({ id: 'draft-poa', status: 'draft', signed_at: null })]
    database.archiveError = new Error('storage down')
    await expect(syncTenantCustomerRecords({ client, identity, payload: payload() })).rejects.toThrow('storage down')
  })
})
