// A fullmakt that has ended (revoked, replaced, expired or rejected) stays ended.
// When an integration client resends the same power of attorney through the
// tenant sync, the sync must not update the ended row back to signed. With a
// reference it reports a reference conflict; without one
// it records a new fullmakt and leaves the ended row untouched.
// Declared ports: in-memory Supabase tables that emulate gridex_power_of_attorney_revocation_stamp_v1, stubbed evidence,
// authorization-chain and archive writers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import type { LinkedPortalIdentity } from '@/lib/customer-portal/externalApi'
import { parseTenantCustomerSyncPayload } from '@/lib/customer-portal/customerSyncContract'
import { publicReference } from '@/lib/integrations/publicReferences'
import { syncTenantCustomerRecords, type TenantCustomerSyncPayload } from '@/lib/customer-portal/tenantSync'

type Row = Record<string, unknown>
const database = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  sideEffects: [] as string[],
  grants: [] as Row[],
  poaReads: [] as Array<{ columns: string[]; ids: unknown[] }>,
  beforePoaUpdate: null as null | (() => void),
  beforeScopeWrite: null as null | (() => void),
  beforePoaInsert: null as null | ((row: Row) => { code: string; message: string }),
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
  let offset = 0
  let maximum = Infinity
  let patch: Row | null = null
  let inserted: Row | null = null
  let insertError: { code: string; message: string } | null = null
  let columns = ['*']
  const project = (row: Row) => Object.fromEntries(columns.map(field => [field, row[field] ?? null]))
  const matching = () => {
    const rows = database.tables[table].filter((row) => filters.every((filter) => filter(row))).slice(offset, offset + maximum)
    if (table !== 'powers_of_attorney' || patch || inserted) return rows
    database.poaReads.push({ columns, ids: rows.map(row => row.id) })
    // Model the database projection so the reference check cannot accidentally
    // use signer or document data that it never requested.
    if (columns.includes('*')) return rows
    return rows.map(project)
  }
  const applyPatch = (rows: Row[]) => {
    for (const row of rows) {
      Object.assign(row, patch)
      if (table === 'powers_of_attorney') revocationStamp(row)
    }
  }
  const port = {
    select: (selection = '*') => {
      columns = selection.split(',').map(field => field.trim())
      return port
    },
    eq: (field: string, value: unknown) => {
      filters.push((row) => row[field] === value)
      return port
    },
    is: (field: string, value: unknown) => {
      filters.push((row) => (row[field] ?? null) === value)
      return port
    },
    in: (field: string, values: unknown[]) => {
      filters.push((row) => values.includes(row[field]))
      return port
    },
    match: (values: Row) => {
      for (const [field, value] of Object.entries(values)) filters.push((row) => row[field] === value)
      return port
    },
    order: () => port,
    range: (first: number, last: number) => {
      offset = first
      maximum = last - first + 1
      return port
    },
    limit: (value: number) => {
      maximum = value
      return port
    },
    update: (value: Row) => {
      patch = value
      if (table === 'powers_of_attorney' && database.beforePoaUpdate) {
        database.beforePoaUpdate()
        database.beforePoaUpdate = null
      }
      return port
    },
    insert: (value: Row) => {
      const row: Row = { id: `${table}-${database.tables[table].length + 1}`, ...value }
      if (table === 'powers_of_attorney') {
        if (database.beforePoaInsert) {
          insertError = database.beforePoaInsert(row)
          return port
        }
        revocationStamp(row)
      }
      database.tables[table].push(row)
      inserted = row
      return port
    },
    maybeSingle: async () => {
      if (insertError) return { data: null, error: insertError }
      if (inserted) return { data: project(inserted), error: null }
      const rows = matching()
      if (patch) applyPatch(rows)
      if (patch && rows[0] && table === 'powers_of_attorney') return { data: project(rows[0]), error: null }
      return { data: rows[0] ?? null, error: null }
    },
    then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => {
      const rows = matching()
      if (patch) applyPatch(rows)
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject)
    },
  }
  return port
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: query } }))
vi.mock('@/lib/events/domainEvents', () => ({
  emitDomainEvent: async () => {
    database.sideEffects.push('event')
  },
  attemptWebhookFanoutFastPath: async () => undefined,
  replayScopedDomainEvent: async () => undefined,
}))
vi.mock('@/lib/customer-portal/customerResolver', () => ({
  isMissingPortalSchemaError: (error: { code: string }) => error.code === 'PGRST204',
}))
vi.mock('@/lib/customers/poaEvidenceCompletion', () => ({
  completePoaCaptureEvidence: async (input: Row) => {
    database.sideEffects.push(`evidence:${input.powerOfAttorneyId}`)
  },
}))
vi.mock('@/lib/legal/authorizationChain', () => ({
  ensureAuthorizationDocumentFromPowerOfAttorney: async (input: Row) => {
    database.beforeScopeWrite?.()
    database.grants.push({ validFrom: input.validFrom, validTo: input.validTo })
    database.sideEffects.push(`authorization:${input.powerOfAttorneyId}`)
  },
}))
vi.mock('@/lib/customers/poaDocuments', () => ({
  ensurePoaPdfArchive: async (input: Row) => {
    database.sideEffects.push(`archive:${input.powerOfAttorneyId}`)
  },
}))

const COMPANY = '00000000-0000-4000-8000-0000000000b1'
const CUSTOMER = '00000000-0000-4000-8000-0000000000b2'
const CONTRACT = '00000000-0000-4000-8000-0000000000b3'
const BUNDLE = '00000000-0000-4000-8000-0000000000b4'
const MODULE = '00000000-0000-4000-8000-0000000000b5'
const REFERENCE = 'poa_synthetic_reference_01'
const SCOPES = ['supplier_switch']
const client = { id: 'synthetic-client', company_id: COMPANY } as IntegrationApiClient
const identity = {
  id: null,
  company_id: COMPANY,
  customer_id: CUSTOMER,
  external_customer_id: 'synthetic-external',
  email: null,
  customer_number: 'synthetic-number',
  auth_user_id: null,
  customer_portal_user_id: null,
  match_strength: 'exact',
  match_method: 'external_customer_id',
  provider: null,
  customer: { id: CUSTOMER, company_id: COMPANY, status: 'active' },
} as unknown as LinkedPortalIdentity

function payload(reference: string | null = REFERENCE) {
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
    id: 'ended-poa',
    company_id: COMPANY,
    customer_id: CUSTOMER,
    contract_id: CONTRACT,
    scope: 'supplier_switch',
    reference: REFERENCE,
    signed_scope_snapshot: SCOPES,
    legal_text_version_id: null,
    evidence_payload: { legal_bundle_version_document_id: MODULE, scopes: SCOPES },
    signer_name: 'Synthetic Signer',
    signer_identity_number: '190001010000',
    method: 'bankid',
    metadata: {},
    signed_at: '2026-01-01T00:00:00.000Z',
    valid_from: '2026-01-01',
    valid_to: null,
    revoked_at: null,
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

const powersOfAttorney = () => database.tables.powers_of_attorney

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-27T09:00:00Z'))
  database.sideEffects = []
  database.grants = []
  database.poaReads = []
  database.beforeScopeWrite = null
  database.beforePoaUpdate = null
  database.beforePoaInsert = null
  database.tables = {
    customer_contracts: [
      {
        id: CONTRACT,
        company_id: COMPANY,
        customer_id: CUSTOMER,
        customer_site_id: null,
        site_id: null,
        metering_point_id: null,
        website_application_id: null,
        legal_bundle_version_id: BUNDLE,
      },
    ],
    website_customer_applications: [],
    legal_bundle_version_documents: [
      {
        id: MODULE,
        legal_bundle_version_id: BUNDLE,
        module_key: 'power_of_attorney',
        legacy_legal_text_version_id: null,
        title: 'Fullmakt',
        rendered_body: 'Syntetisk fullmaktstext',
        content_sha256: 'a'.repeat(64),
        template_version: '1',
        created_at: '2026-01-01T00:00:00.000Z',
        origin: 'synthetic',
      },
    ],
    powers_of_attorney: [],
  }
})

afterEach(() => {
  vi.useRealTimers()
})

const ENDED: Array<[string, Row]> = [
  ['revoked', { status: 'revoked', revoked_at: '2026-06-01T08:00:00.000Z' }],
  ['expired by stored status', { status: 'expired' }],
  ['expired by its validity end', { status: 'signed', valid_to: '2001-06-30' }],
  ['rejected', { status: 'rejected', signed_at: null }],
  ['replaced', { status: 'replaced' }],
  ['revocation stamp', { status: 'signed', revoked_at: '2025-01-01T00:00:00Z' }],
  ['past valid_until', { status: 'draft', valid_until: '2001-06-30' }],
  ['past expires_at', { status: 'draft', expires_at: '2001-06-30T12:00:00Z' }],
]

describe('tenant sync resend of an ended fullmakt with the same reference', () => {
  it.each(ENDED)('reports a reference conflict and leaves a %s fullmakt ended', async (_label, state) => {
    const stored = endedPoa(state)
    database.tables.powers_of_attorney = [stored]
    const before = structuredClone(stored)

    await expect(syncTenantCustomerRecords({ client, identity, payload: payload() })).rejects.toMatchObject({
      status: 409,
      code: 'POWER_OF_ATTORNEY_REFERENCE_CONFLICT',
    })

    expect(powersOfAttorney()).toEqual([before])
    expect(database.sideEffects).toEqual([])
  })
})

describe('tenant sync resend of an ended fullmakt without a reference', () => {
  it('records a new signed fullmakt and leaves the revoked one with its revocation time', async () => {
    const stored = endedPoa({ reference: null, status: 'revoked', revoked_at: '2026-06-01T08:00:00.000Z' })
    database.tables.powers_of_attorney = [stored]
    const before = structuredClone(stored)

    const result = await syncTenantCustomerRecords({ client, identity, payload: payload(null) })

    expect(result.summary.powers_of_attorney).toEqual({ created: 1, updated: 0, skipped: 0 })
    expect(powersOfAttorney()).toHaveLength(2)
    expect(powersOfAttorney()[0]).toEqual(before)
    const created = powersOfAttorney()[1]
    expect(created).toMatchObject({
      company_id: COMPANY,
      customer_id: CUSTOMER,
      status: 'signed',
      revoked_at: null,
    })
    expect(database.sideEffects).toEqual(
      expect.arrayContaining([`evidence:${created.id}`, `authorization:${created.id}`]),
    )
    expect(database.sideEffects.some((effect) => effect.endsWith(':ended-poa'))).toBe(false)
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
  // The SQL and native tests check the trigger and its wait for the other
  // transaction. Here the port returns that conflict after the paged read.
  it.each([null, '23514', 'PGRST204'])(
    'reports a concurrent revocation without completing a new reference (first error %s)',
    async (firstError) => {
      const prior = endedPoa({ status: 'signed' })
      database.tables.powers_of_attorney = [prior]
      const attempts: Row[] = []
      database.beforePoaInsert = (row) => {
        attempts.push(row)
        if (attempts.length === 1 && firstError) return { code: firstError, message: 'synthetic' }
        Object.assign(prior, { status: 'revoked', revoked_at: '2026-12-19T08:00:00Z' })
        return { code: '55000', message: 'power_of_attorney_reference_conflict' }
      }

      const request = payload('new-reference')
      await expect(syncTenantCustomerRecords({ client, identity, payload: request })).rejects.toMatchObject({
        status: 409,
        code: 'POWER_OF_ATTORNEY_REFERENCE_CONFLICT',
      })
      expect(database.poaReads.map(read => read.ids)).toEqual([[], [prior.id]])
      expect(attempts.map(row => row.status)).toEqual(firstError ? ['signed', 'draft'] : ['signed'])
      for (const attempt of attempts) {
        expect(attempt).toMatchObject({
          company_id: COMPANY, customer_id: CUSTOMER, contract_id: CONTRACT, scope: 'supplier_switch',
          reference: 'new-reference', accepted_source: 'customer_portal',
          accepted_at: request.power_of_attorney!.accepted_at,
          fullmakt_snapshot: { scopes: SCOPES, legal_bundle_version_document_id: MODULE },
        })
      }
      expect(powersOfAttorney()).toHaveLength(1)
      expect(prior).toMatchObject({ status: 'revoked', revoked_at: '2026-12-19T08:00:00Z' })
      expect(database.sideEffects).toEqual([])
    },
  )

  it('reports the scope conflict after reusing a signed row and does not continue to PDF or events', async () => {
    const stored = endedPoa({ status: 'signed', metadata: { externally_sendable: true } })
    database.tables.powers_of_attorney = [stored]
    database.beforePoaUpdate = () => { throw new Error('a signed row must not be rewritten') }
    database.beforeScopeWrite = () => {
      Object.assign(stored, { status: 'revoked', revoked_at: '2026-12-19T08:00:00Z' })
      throw { code: '55000', message: 'power_of_attorney_reference_conflict' }
    }

    await expect(syncTenantCustomerRecords({ client, identity, payload: payload() })).rejects.toMatchObject({
      status: 409, code: 'POWER_OF_ATTORNEY_REFERENCE_CONFLICT',
    })
    expect(stored.status).toBe('revoked')
    expect(database.sideEffects).toEqual(['evidence:ended-poa'])
  })

  it('does not mask unrelated scope failures as revocations', async () => {
    database.tables.powers_of_attorney = [endedPoa({ status: 'signed', metadata: { externally_sendable: true } })]
    const failure = { code: '55000', message: 'unexpected_scope_failure' }
    database.beforeScopeWrite = () => { throw failure }
    await expect(syncTenantCustomerRecords({ client, identity, payload: payload() })).rejects.toBe(failure)
    expect(database.sideEffects).toEqual(['evidence:ended-poa'])
  })

  it('does not overwrite a revocation made after the row was read', async () => {
    const stored = endedPoa({ id: 'draft-poa', status: 'draft', signed_at: null })
    database.tables.powers_of_attorney = [stored]
    database.beforePoaUpdate = () =>
      Object.assign(stored, { status: 'revoked', revoked_at: '2026-12-18T09:59:00.000Z' })

    await expect(syncTenantCustomerRecords({ client, identity, payload: payload() })).rejects.toThrow(
      'POWER_OF_ATTORNEY_PERSISTENCE_FAILED',
    )

    expect(powersOfAttorney()).toHaveLength(1)
    expect(powersOfAttorney()[0]).toMatchObject({ status: 'revoked', revoked_at: '2026-12-18T09:59:00.000Z' })
    expect(database.sideEffects).toEqual([])
  })
})

it('preserves a revoked row from a different company when the same reference is completed here', async () => {
  const foreign = endedPoa({
    company_id: '00000000-0000-4000-8000-0000000000cc',
    status: 'revoked',
    revoked_at: '2026-03-01T10:00:00Z',
  })
  const saved = structuredClone(foreign)
  database.tables.powers_of_attorney = [foreign, endedPoa({ id: 'mine', status: 'draft', signed_at: null })]
  await syncTenantCustomerRecords({ client, identity, payload: payload() })
  expect(powersOfAttorney()[0]).toEqual(saved)
  expect(powersOfAttorney()[1]).toMatchObject({ id: 'mine', status: 'signed' })
})

describe('tenant sync reads of power of attorney references', () => {
  it('only reads identifiers for a conflicting reference and stops before document history', async () => {
    const other = endedPoa({ id: 'other-contract', contract_id: 'other', status: 'draft' })
    database.tables.powers_of_attorney = [other]
    const before = structuredClone(other)

    await expect(syncTenantCustomerRecords({ client, identity, payload: payload() })).rejects.toMatchObject({
      status: 409,
      code: 'POWER_OF_ATTORNEY_REFERENCE_CONFLICT',
    })
    expect(database.poaReads).toEqual([{ columns: ['id', 'contract_id', 'scope'], ids: [other.id] }])
    expect(powersOfAttorney()).toEqual([before])
    expect(database.sideEffects).toEqual([])
  })

  it('keeps company, customer, contract and scope on every history page', async () => {
    const unrelated = [
      endedPoa({ id: 'foreign', company_id: 'other-company', status: 'signed' }),
      endedPoa({ id: 'other-customer', customer_id: 'other-customer', status: 'signed' }),
      endedPoa({ id: 'other-contract', reference: 'other-contract', contract_id: 'other', status: 'signed' }),
      endedPoa({ id: 'other-scope', reference: 'other-scope', scope: 'facility_information_lookup', status: 'signed' }),
    ]
    const later = unrelated.map(row => ({ ...row, id: `later-${row.id}`, reference: `later-${row.id}` }))
    const saved = structuredClone([...unrelated, ...later])
    const page = Array.from({ length: 50 }, (_, n) =>
      endedPoa({ id: 'past-' + n, reference: 'other-' + n, status: 'signed' }),
    )
    const mine = endedPoa({ id: 'mine', status: 'draft', signed_at: null })
    database.tables.powers_of_attorney = [...unrelated, ...page, ...later, mine]

    const result = await syncTenantCustomerRecords({ client, identity, payload: payload() })

    expect(database.poaReads[0]).toEqual({ columns: ['id', 'contract_id', 'scope'], ids: [mine.id] })
    expect(database.poaReads.slice(1).map(read => read.ids)).toEqual([page.map(row => row.id), [mine.id]])
    expect([...unrelated, ...later]).toEqual(saved)
    expect(mine.status).toBe('signed')
    expect(result.summary.powers_of_attorney).toEqual({ created: 0, updated: 1, skipped: 0 })
  })
})

it('will not create a replacement from an old acceptance without a reference', async () => {
  const prior = endedPoa({ reference: null, status: 'revoked', revoked_at: '2026-12-19T08:00:00Z' })
  database.tables.powers_of_attorney = [prior]
  await expect(syncTenantCustomerRecords({ client, identity, payload: payload(null) })).rejects.toMatchObject({
    status: 409,
    code: 'POWER_OF_ATTORNEY_REFERENCE_CONFLICT',
  })
  expect(powersOfAttorney()).toHaveLength(1)
  expect(database.sideEffects).toEqual([])
})

it.each([null, 'new-reference'])(
  'finds an earlier revocation after 55 other documents, reference %s',
  async (ref) => {
    const prior = endedPoa({ status: 'revoked', revoked_at: '2026-12-19T08:00:00Z' })
    database.tables.powers_of_attorney = [
      ...Array.from({ length: 55 }, (_, n) =>
        endedPoa({
          id: String(n),
          reference: 'other-' + n,
          status: 'signed',
          evidence_payload: { legal_bundle_version_document_id: 'other' },
        }),
      ),
      prior,
    ]
    await expect(syncTenantCustomerRecords({ client, identity, payload: payload(ref) })).rejects.toMatchObject({
      status: 409,
      code: 'POWER_OF_ATTORNEY_REFERENCE_CONFLICT',
    })
    expect(powersOfAttorney()).toHaveLength(56)
    expect(database.sideEffects).toEqual([])
  },
)
it('does not replace a revoked mandate with a future acceptance', async () => {
  database.tables.powers_of_attorney = [endedPoa({ status: 'revoked', revoked_at: '2026-12-19T08:00:00Z' })]
  const request = payload(null)
  request.power_of_attorney!.accepted_at = '2030-01-01T10:00:00Z'
  await expect(syncTenantCustomerRecords({ client, identity, payload: request })).rejects.toMatchObject({
    status: 409,
    code: 'POWER_OF_ATTORNEY_REFERENCE_CONFLICT',
  })
})

it.each([null, 'new-reference'])(
  'recognises archived scope and document evidence even without a signed scope list, reference %s',
  async (ref) => {
    database.tables.powers_of_attorney = [
      endedPoa({
        status: 'revoked',
        revoked_at: '2026-12-19T08:00:00Z',
        signed_scope_snapshot: [],
        legal_bundle_version_document_id: MODULE,
        evidence_payload: { scopes: SCOPES },
      }),
    ]
    await expect(syncTenantCustomerRecords({ client, identity, payload: payload(ref) })).rejects.toMatchObject({
      status: 409,
      code: 'POWER_OF_ATTORNEY_REFERENCE_CONFLICT',
    })
    expect(powersOfAttorney()).toHaveLength(1)
    expect(database.sideEffects).toEqual([])
  },
)

it.each([null, 'new-reference'])(
  'matches a legacy legal text to its current module, reference %s',
  async (ref) => {
    const legacy = '00000000-0000-4000-8000-0000000000cc'
    database.tables.legal_bundle_version_documents[0].legacy_legal_text_version_id = legacy
    database.tables.powers_of_attorney = [
      endedPoa({
        status: 'revoked',
        revoked_at: '2026-12-19T08:00:00Z',
        signed_scope_snapshot: [],
        legal_text_version_id: legacy,
        evidence_payload: {},
      }),
    ]
    await expect(syncTenantCustomerRecords({ client, identity, payload: payload(ref) })).rejects.toMatchObject({
      status: 409,
      code: 'POWER_OF_ATTORNEY_REFERENCE_CONFLICT',
    })
    expect(powersOfAttorney()).toHaveLength(1)
    expect(database.sideEffects).toEqual([])
  },
)

describe('portal mandate calendar days in date and timestamptz storage', () => {
  it.each([
    ['2027-03-28', '+01:00', '22:00:00.000Z'],
    ['2027-10-31', '+02:00', '23:00:00.000Z'],
    ['2028-02-29', '+01:00', '23:00:00.000Z'],
  ])('keeps the input dates for a signed mandate and its retry on %s', async (day, offset, end) => {
    const input = payload()
    Object.assign(input.power_of_attorney!, { valid_from: day, valid_to: day })
    const before = structuredClone(input)
    await syncTenantCustomerRecords({ client, identity, payload: input })
    await syncTenantCustomerRecords({ client, identity, payload: input })
    expect(input).toEqual(before)
    expect(powersOfAttorney()).toHaveLength(1)
    expect(powersOfAttorney()[0]).toMatchObject({
      valid_from: day + 'T00:00:00' + offset, valid_to: day + 'T' + end, status: 'signed',
    })
  })

  it('uses the Swedish acceptance day for a draft update without end', async () => {
    database.tables.powers_of_attorney = [endedPoa({ id: 'draft-poa', status: 'draft', signed_at: null })]
    const input = payload()
    input.power_of_attorney!.accepted_at = '2026-12-17T23:10:00Z'
    await syncTenantCustomerRecords({ client, identity, payload: input })
    expect(powersOfAttorney()).toHaveLength(1)
    expect(powersOfAttorney()[0]).toMatchObject({ valid_from: '2026-12-18T00:00:00+01:00', valid_to: null })
  })

  it.each(['PGRST204', '23514'])('keeps both boundaries on draft fallback %s', async code => {
    const input = payload()
    Object.assign(input.power_of_attorney!, { valid_from: '2027-03-28', valid_to: '2027-10-31' })
    database.beforePoaInsert = () => {
      database.beforePoaInsert = null
      return { code, message: 'synthetic' }
    }
    await syncTenantCustomerRecords({ client, identity, payload: input })
    expect(powersOfAttorney()[0]).toMatchObject({
      valid_from: '2027-03-28T00:00:00+01:00', valid_to: '2027-10-31T23:00:00.000Z', status: 'draft',
    })
  })

  it.each(['2027-02-29', '2027-04-31', '2027-01-03'])('rejects invalid or reversed last day %s', async valid_to => {
    const input = payload()
    Object.assign(input.power_of_attorney!, { valid_from: '2027-02-01', valid_to })
    await expect(syncTenantCustomerRecords({ client, identity, payload: input })).rejects.toMatchObject({ status: 422 })
    expect(powersOfAttorney()).toEqual([])
    expect(database.sideEffects).toEqual([])
  })
})

describe('portal mandate scope boundaries on a replay', () => {
  const start = '2027-03-28'
  const end = '2027-10-31'
  const midnight = '2027-03-27T23:00:00+00:00'
  const limit = '2027-10-31T23:00:00+00:00'
  const seeded = (extra: Row = {}) => {
    database.tables.powers_of_attorney = [endedPoa({
      status: 'signed', metadata: { externally_sendable: true }, valid_from: start, valid_to: end, ...extra,
    })]
  }
  const resend = (from?: string, to?: string, reference: string | null = REFERENCE) => {
    const input = payload(reference)
    Object.assign(input.power_of_attorney!, { valid_from: from, valid_to: to })
    return syncTenantCustomerRecords({ client, identity, payload: input })
  }
  async function conflict(from?: string, to?: string, reference: string | null = REFERENCE) {
    const prior = structuredClone(powersOfAttorney())
    await expect(resend(from, to, reference)).rejects.toMatchObject({ status: 409, code: 'POWER_OF_ATTORNEY_REFERENCE_CONFLICT' })
    expect(powersOfAttorney()).toEqual(prior)
    expect(database.sideEffects).toEqual([])
    expect(database.grants).toEqual([])
  }

  it.each([
    ['2027-03-27', '2027-11-01'], ['2027-03-27', end], ['2027-03-29', end],
    [start, '2027-11-01'], [start, '2027-10-30'], [start, undefined],
  ])('refuses changed signed dates %s through %s before evidence or scope', async (from, to) => {
    seeded()
    await conflict(from, to)
  })
  it('refuses changes without a reference too', async () => {
    seeded({ reference: null })
    await conflict('2027-03-27', end, null)
  })
  it('refuses changing dates on an incomplete signed record before updating it', async () => {
    seeded({ metadata: {} })
    await conflict(start, '2027-11-01')
  })
  it('does not introduce an end on a signed open mandate', async () => {
    seeded({ valid_to: null })
    await conflict(start, end)
  })
  it.each([
    { valid_from: midnight, valid_to: limit },
    { valid_from: start, valid_to: end },
  ])('keeps verified Swedish dates for unchanged and implicit start with %j', async row => {
    seeded(row)
    await resend(start, end)
    await resend(undefined, end)
    expect(database.grants).toEqual(Array(2).fill({ validFrom: start, validTo: end }))
  })
  it('allows the same open end and preserves start', async () => {
    seeded({ valid_to: null })
    await resend()
    expect(database.grants).toEqual([{ validFrom: start, validTo: null }])
  })
  it.each([
    { valid_until: '2027-09-10' },
    { expires_at: '2027-09-10T22:00:00.000Z' },
    { valid_until: '2027-09-12', expires_at: '2027-09-10T22:00:00Z' },
  ])('bounds scope to an earlier stored midnight for %j', async earlier => {
    seeded({ valid_from: midnight, valid_to: limit, ...earlier })
    await resend(start, end)
    expect(database.grants).toEqual([{ validFrom: start, validTo: '2027-09-10' }])
  })
  it('bounds an open valid_to by a stored valid_until', async () => {
    seeded({ valid_to: null, valid_until: '2027-09-10' })
    await resend(start)
    expect(database.grants).toEqual([{ validFrom: start, validTo: '2027-09-10' }])
  })
  it.each([
    { valid_from: null }, { valid_from: 'not-a-date' },
    { valid_from: '2027-03-27T23:00:00.000001Z' },
    { valid_from: '2027-03-28T15:00:00Z' }, { valid_to: '2027-10-31T15:00:00Z' },
    { expires_at: '2027-09-10T15:00:00Z' }, { valid_until: '2027-03-27' },
  ])('stops ambiguous or non-calendar boundaries %j', async row => {
    seeded(row)
    await conflict(start, end)
  })
  it('allows completing an edited draft with stored shorter calendar end', async () => {
    seeded({ status: 'draft', signed_at: null, valid_until: '2027-07-01' })
    await resend('2027-04-04', '2027-11-01')
    expect(powersOfAttorney()[0].status).toBe('signed')
    expect(database.grants).toEqual([{ validFrom: '2027-04-04', validTo: '2027-07-01' }])
  })
})
