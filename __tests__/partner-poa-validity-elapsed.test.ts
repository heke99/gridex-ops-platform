// Owner decision 2026-12-19 (combined plan section 8.1); not an Ediel masterplan ID.
// The partner API refuses a fullmakt whose period has already ended: the
// chosen last valid day, or without a choice the default last day (acceptance
// day and 12 months from the Stockholm acceptance day), is before today in
// Stockholm. 422 power_of_attorney_validity_elapsed, nothing stored, no PDF
// uploaded, no contract registered, and no idempotency key claimed. A retry
// with the key of a completed request replays its stored answer even after the
// period has ended. A period ending today is accepted. Proved through
// handlePartnerApi (POST /powers-of-attorney and POST /contracts) and
// handleSimplePartnerApi with two companies, and around Stockholm midnight.
// Declared ports: API-key auth (company from a test header), an in-memory
// PostgREST port and storage. The database repeats the check (20261231560000,
// proved in poa-api-validity-elapsed-sql).
/* eslint-disable @typescript-eslint/no-explicit-any -- stateful PostgREST test port */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { minimalPdf } from './helpers/minimalPdf'

const A = 'company_a_synthetic'
const B = 'company_b_synthetic'
const state = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  ledgers: [] as Record<string, unknown>[],
  rpcs: [] as string[],
  uploads: 0,
}))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: vi.fn(async (request: Request) => {
    const company = request.headers.get('x-test-company') ?? 'company_a_synthetic'
    return { ok: true, client: { id: `client_${company}`, company_id: company, metadata: { partner_default_offer_reference: 'offer-synthetic' } } }
  }),
  logIntegrationApiRequest: vi.fn(async () => {}),
}))
vi.mock('@/lib/integrations/publicWebhookTransport', () => ({ assertPublicWebhookTarget: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from(table: string) {
    const filters: Array<[string, unknown]> = []
    let inserted: Record<string, unknown> | null = null
    let patch: Record<string, unknown> | null = null
    const company = () => filters.find(([key]) => key === 'company_id')?.[1] as string | undefined
    const q: any = {
      select: () => q,
      eq: (key: string, value: unknown) => { filters.push([key, value]); return q },
      is: (key: string, value: unknown) => { filters.push([key, value]); return q },
      insert: (value: Record<string, unknown>) => { inserted = value; return q },
      update: (value: Record<string, unknown>) => { patch = value; return q },
      single: () => q.maybeSingle(),
      async maybeSingle() {
        // Each company owns its own customer and site under the same public references.
        if (table === 'customers') return { data: { id: `customer_of_${company()}`, customer_reference: 'customer_public', customer_type: 'private',
          first_name: 'Synthetic', last_name: 'Person', identity_number: '199001011234' }, error: null }
        if (table === 'customer_sites') return { data: { id: `site_of_${company()}`, customer_id: `customer_of_${company()}`,
          facility_reference: filters.find(([key]) => key === 'facility_reference')?.[1] }, error: null }
        if (table === 'powers_of_attorney' && inserted) {
          const row: Record<string, unknown> = { ...inserted, power_of_attorney_reference: `poa_public_${state.rows.length + 1}` }
          state.rows.push(row)
          return { data: { ...row, valid_from: row.valid_from ?? null, valid_to: row.valid_to ?? null, valid_until: row.valid_until ?? null }, error: null }
        }
        if (table === 'customer_portal_write_idempotency') {
          // Unique per company, API client, route and key, as in the database.
          const sameKey = (row: Record<string, unknown>, other: Record<string, unknown>) => ['company_id', 'api_client_id', 'route', 'idempotency_key']
            .every(key => row[key] === other[key])
          if (inserted) {
            if (state.ledgers.some(row => sameKey(row, inserted!))) return { data: null, error: { code: '23505', message: 'duplicate key' } }
            const ledger = { ...inserted, id: `ledger_${state.ledgers.length + 1}` }
            state.ledgers.push(ledger)
            return { data: ledger, error: null }
          }
          const ledger = state.ledgers.find(row => filters.every(([key, value]) => row[key] === value))
          if (patch && ledger) Object.assign(ledger, patch)
          return { data: ledger ?? null, error: null }
        }
        throw new Error(`Unexpected table: ${table}`)
      },
      then: (resolve: (result: unknown) => unknown) => resolve({ data: null, error: null }),
    }
    return q
  },
  rpc: async (name: string) => { state.rpcs.push(name); return { data: null, error: { code: 'XX000', message: 'not expected in this test' } } },
  storage: { from: () => ({
    upload: async () => { state.uploads += 1; return { error: null } },
    remove: async () => ({ error: null }),
  }) },
} }))
import { handlePartnerApi } from '@/lib/partner-api/core'
import { handleSimplePartnerApi } from '@/lib/partner-api/simple'

// Noon in Stockholm on 19 December 2026.
const NOW = '2026-12-19T11:00:00Z'
const ACCEPTED_LONG_AGO = '2026-06-01T10:00:00Z'

beforeEach(() => {
  state.rows = []; state.ledgers = []; state.rpcs = []; state.uploads = 0
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

let keyCounter = 0
function post(path: string, body: Record<string, unknown>, company = A, key?: string) {
  keyCounter += 1
  return new NextRequest(`https://example.invalid/api/partner/v1/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': key ?? `synthetic-elapsed-${String(keyCounter).padStart(4, '0')}`, 'x-test-company': company },
    body: JSON.stringify(body),
  })
}
const poaBody = (validity: unknown, acceptedAt = ACCEPTED_LONG_AGO) => ({
  customer_reference: 'customer_public', site_reference: 'site_public', accepted: true, accepted_at: acceptedAt,
  signer_name: 'Synthetic Person', evidence_reference: 'evidence_synthetic', ...(validity === undefined ? {} : { validity }),
})
const createPoa = (validity: unknown, company = A, acceptedAt?: string, key?: string) =>
  handlePartnerApi(post('powers-of-attorney', poaBody(validity, acceptedAt), company, key), 'POST', ['powers-of-attorney'])
const rowsOf = (company: string) => state.rows.filter(row => row.company_id === company)

async function expectElapsed(response: Response | null | undefined, field: string) {
  expect(response!.status).toBe(422)
  expect((await response!.json()).error).toMatchObject({ code: 'power_of_attorney_validity_elapsed', field })
}

describe('partner POST /powers-of-attorney with a validity period that has ended', () => {
  it('a chosen end date before today is refused with 422 and nothing is stored in either company', async () => {
    // Accepted on 1 June, valid through 30 November: ended before 19 December.
    await expectElapsed(await createPoa({ starts: 'on_signing', ends: 'end_date', end_date: '2026-11-30' }), 'validity')
    await expectElapsed(await createPoa({ starts: 'on_signing', ends: 'months', months: 3 }, B), 'validity')
    expect(state.rows).toEqual([])
    expect(state.ledgers).toEqual([])
  })

  it('a period ending yesterday is refused, one ending today is stored for the calling company only', async () => {
    await expectElapsed(await createPoa({ ends: 'end_date', end_date: '2026-12-18' }), 'validity')
    expect(state.rows).toEqual([])

    const response = await createPoa({ ends: 'end_date', end_date: '2026-12-19' }, B)
    expect(response!.status).toBe(201)
    expect((await response!.json()).data).toMatchObject({ valid_from: '2026-06-01', valid_until: '2026-12-19' })
    expect(rowsOf(A)).toEqual([])
    expect(rowsOf(B)).toEqual([expect.objectContaining({ customer_id: `customer_of_${B}`, valid_to: '2026-12-19', source: 'partner_api' })])
  })

  it('months counted from an old acceptance: twelve months still running are accepted', async () => {
    const response = await createPoa({ ends: 'months', months: 12 })
    expect(response!.status).toBe(201)
    expect(rowsOf(A)).toEqual([expect.objectContaining({ valid_from: '2026-06-01', valid_to: '2027-05-31' })])
  })

  it('the Stockholm day decides: 23:59:59 still accepts the last day, 00:00:00 refuses it', async () => {
    // 22:59:59 UTC is 23:59:59 on 19 December in Stockholm (winter time).
    vi.setSystemTime(new Date('2026-12-19T22:59:59Z'))
    expect((await createPoa({ ends: 'end_date', end_date: '2026-12-19' }))!.status).toBe(201)
    // 23:00:00 UTC is midnight, 20 December in Stockholm, although the UTC date is still the 19th.
    vi.setSystemTime(new Date('2026-12-19T23:00:00Z'))
    await expectElapsed(await createPoa({ ends: 'end_date', end_date: '2026-12-19' }, B), 'validity')
    expect(rowsOf(A)).toHaveLength(1)
    expect(rowsOf(B)).toEqual([])
  })
})

describe('partner POST /contracts with an ended fullmakt period', () => {
  const contract = (poa: Record<string, unknown>) => post('contracts', {
    offer_reference: 'offer-synthetic',
    external_customer_id: 'external_synthetic',
    customer: { customer_type: 'private', first_name: 'Synthetic', last_name: 'Person', email: 'synthetic@example.invalid', identity_number: '199001011234' },
    site: { address: { street: 'Synthetic street 1', postal_code: '12345', city: 'Synthetic city' } },
    power_of_attorney: { accepted: true, signer_name: 'Synthetic Person', evidence_reference: 'evidence_synthetic',
      file_base64: minimalPdf().toString('base64'), file_extension: 'pdf', ...poa },
  })

  it('the default period of an acceptance more than 12 months ago is refused on power_of_attorney.accepted_at', async () => {
    await expectElapsed(await handlePartnerApi(contract({ accepted_at: '2025-11-01T10:00:00Z' }), 'POST', ['contracts']), 'power_of_attorney.accepted_at')
    expect(state.rpcs).toEqual([])
    expect(state.ledgers).toEqual([])
  })

  it('is refused with 422 before any upload or contract registration', async () => {
    const response = await handlePartnerApi(post('contracts', {
      offer_reference: 'offer-synthetic',
      external_customer_id: 'external_synthetic', sales_channel: { channel: 'web' },
      customer: { customer_type: 'private', first_name: 'Synthetic', last_name: 'Person', email: 'synthetic@example.invalid', identity_number: '199001011234' },
      site: { address: { street: 'Synthetic street 1', postal_code: '12345', city: 'Synthetic city' } },
      agreement: { accepted: true, accepted_at: ACCEPTED_LONG_AGO, signer_name: 'Synthetic Person', evidence_reference: 'agreement_evidence' },
      power_of_attorney: { accepted: true, accepted_at: ACCEPTED_LONG_AGO, signer_name: 'Synthetic Person', evidence_reference: 'evidence_synthetic',
        file_base64: minimalPdf().toString('base64'), file_extension: 'pdf', validity: { ends: 'end_date', end_date: '2026-11-30' } },
    }), 'POST', ['contracts'])
    await expectElapsed(response, 'power_of_attorney.validity')
    expect(state.rpcs).toEqual([])
    expect(state.uploads).toBe(0)
    expect(state.rows).toEqual([])
  })
})

describe('partner POST /powers-of-attorney without a choice: the default period (acceptance day and 12 months)', () => {
  it('accepted more than 12 months ago: 422 on accepted_at and nothing stored, in each company', async () => {
    await expectElapsed(await createPoa(undefined, A, '2025-11-01T10:00:00Z'), 'accepted_at')
    await expectElapsed(await createPoa(undefined, B, '2025-06-01T10:00:00Z'), 'accepted_at')
    expect(state.rows).toEqual([])
    expect(state.ledgers).toEqual([])
  })

  it('a default period ending today is stored; one that ended yesterday is refused', async () => {
    // Accepted 20 December 2025 in Stockholm: valid through 19 December 2026.
    expect((await createPoa(undefined, A, '2025-12-20T10:00:00Z'))!.status).toBe(201)
    await expectElapsed(await createPoa(undefined, B, '2025-12-19T10:00:00Z'), 'accepted_at')
    expect(rowsOf(A)).toHaveLength(1)
    expect(rowsOf(B)).toEqual([])
  })

  it('the acceptance day and today are Stockholm days', async () => {
    // 23:30 UTC on 19 December 2025 is 20 December in Stockholm: valid through 19 December 2026.
    vi.setSystemTime(new Date('2026-12-19T22:59:59Z'))
    expect((await createPoa(undefined, A, '2025-12-19T23:30:00Z'))!.status).toBe(201)
    vi.setSystemTime(new Date('2026-12-19T23:00:00Z'))
    await expectElapsed(await createPoa(undefined, B, '2025-12-19T23:30:00Z'), 'accepted_at')
    expect(rowsOf(B)).toEqual([])
  })
})

describe('a partner retry with the request key of a completed request keeps its answer', () => {
  it.each<[string, unknown, string]>([
    ['a chosen period', { ends: 'end_date', end_date: '2026-11-30' }, ACCEPTED_LONG_AGO],
    // Accepted 1 December 2025: valid through 30 November 2026.
    ['the default period', undefined, '2025-12-01T10:00:00Z'],
  ])('%s that has ended since: the same key replays, a new key is refused', async (_label, validity, acceptedAt) => {
    vi.setSystemTime(new Date('2026-11-15T11:00:00Z'))
    const first = (await createPoa(validity, A, acceptedAt, 'synthetic-replay-0001'))!
    expect(first.status).toBe(201)
    const firstBody = await first.json()

    vi.setSystemTime(new Date(NOW))
    const replay = (await createPoa(validity, A, acceptedAt, 'synthetic-replay-0001'))!
    expect(replay.status).toBe(201)
    expect((await replay.json()).data).toEqual(firstBody.data)
    expect(state.rows).toHaveLength(1)

    await expectElapsed(await createPoa(validity, A, acceptedAt, 'synthetic-replay-0002'), validity === undefined ? 'accepted_at' : 'validity')
    expect(state.rows).toHaveLength(1)
    // The refused request claims no key.
    expect(state.ledgers).toHaveLength(1)
  })

  it('a completed key of company A does not replay for company B', async () => {
    vi.setSystemTime(new Date('2026-11-15T11:00:00Z'))
    expect((await createPoa(undefined, A, '2025-12-01T10:00:00Z', 'synthetic-replay-0003'))!.status).toBe(201)
    vi.setSystemTime(new Date(NOW))
    await expectElapsed(await createPoa(undefined, B, '2025-12-01T10:00:00Z', 'synthetic-replay-0003'), 'accepted_at')
    expect(rowsOf(B)).toEqual([])
  })
})

describe('simple partner API', () => {
  it('accepts at the time of the request, so a chosen period cannot have ended; the row is the calling company\'s', async () => {
    const path = ['customer', 'customer_public', 'site', 'site_public', 'powerofattorney']
    const response = await handleSimplePartnerApi(post(path.join('/'), { poa_type: 'WEB', transaction_type: 'SWITCH',
      file_base64: minimalPdf().toString('base64'), file_extension: 'pdf', validity: { ends: 'end_date', end_date: '2026-12-20' } }, B), 'POST', path)
    expect(response!.status).toBe(201)
    expect(rowsOf(B)).toEqual([expect.objectContaining({ valid_from: '2026-12-19', valid_to: '2026-12-20' })])
    expect(rowsOf(A)).toEqual([])
  })
})
