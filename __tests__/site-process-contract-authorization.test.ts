// AVT-097 / AVT-098: the operational fullmakt check is contract-bound and picks
// the governing version only after filtering on company, customer, contract,
// site, purpose and metering point. It must agree with the Z03 SQL gate
// (gridex_supplier_switch_power_of_attorney_v1): no link, contradictory links,
// another contract's fullmakt or a newer revoked/replaced/expired version never
// authorize a contract-bound action.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from './helpers/siteProcessContractDb'

const db = vi.hoisted(() => ({ current: null as ReturnType<typeof createFakeDb> | null }))

vi.mock('@/lib/supabase/service', async () => {
  const { fakeSupabaseService } = await import('./helpers/siteProcessContractDb')
  return {
    supabaseService: new Proxy({}, {
      get: (_target, property) => (fakeSupabaseService(db.current!) as Record<string | symbol, unknown>)[property],
    }),
  }
})

import { resolveAuthorizationForOperation } from '@/lib/customer-operations/customerSiteProcessContext'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const OTHER_COMPANY = '99999999-9999-4999-8999-999999999999'
const CUSTOMER = '22222222-2222-4222-8222-222222222222'
const SITE = '33333333-3333-4333-8333-333333333333'
const OTHER_SITE = '33333333-3333-4333-8333-333333333399'
const CONTRACT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CONTRACT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const MP_A = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'
const MP_B = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1'

function poaId(n: number) {
  return `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`
}
function docId(n: number) {
  return `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`
}

function poa(n: number, extra: Record<string, unknown> = {}) {
  return {
    id: poaId(n),
    company_id: COMPANY,
    customer_id: CUSTOMER,
    site_id: SITE,
    customer_site_id: SITE,
    contract_id: null,
    customer_contract_id: null,
    metering_point_id: null,
    scope: 'supplier_switch',
    status: 'signed',
    signed_at: '2026-01-01T10:00:00Z',
    accepted_at: '2026-01-01T10:00:00Z',
    valid_from: '2026-01-01',
    valid_to: '2027-12-31',
    valid_until: null,
    expires_at: null,
    revoked_at: null,
    signed_scope_snapshot: ['supplier_switch'],
    scope_summary: { scopes: ['supplier_switch'] },
    fullmakt_snapshot: {},
    created_at: `2026-01-01T10:00:${String(n % 60).padStart(2, '0')}Z`,
    ...extra,
  }
}

function doc(n: number, poaNumber: number, extra: Record<string, unknown> = {}) {
  return {
    id: docId(n),
    company_id: COMPANY,
    customer_id: CUSTOMER,
    site_id: SITE,
    power_of_attorney_id: poaId(poaNumber),
    customer_contract_id: null,
    status: 'active',
    ...extra,
  }
}

function scope(docNumber: number) {
  return {
    id: `66666666-6666-4666-8666-${String(docNumber).padStart(12, '0')}`,
    company_id: COMPANY,
    customer_id: CUSTOMER,
    authorization_document_id: docId(docNumber),
    status: 'active',
    revoked_at: null,
    valid_from: '2026-01-01',
    valid_to: '2027-12-31',
    covers_current_supplier_contract: true,
    covers_grid_owner_data: true,
    covers_metering_data: true,
  }
}

function contract(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    company_id: COMPANY,
    customer_id: CUSTOMER,
    customer_site_id: SITE,
    site_id: SITE,
    metering_point_id: id === CONTRACT_A ? MP_A : MP_B,
    status: 'signed',
    ...extra,
  }
}

function meter(id: string) {
  return { id, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE, status: 'active' }
}

function seed(input: { poas: Array<Record<string, unknown>>; docs?: Array<Record<string, unknown>>; scopes?: Array<Record<string, unknown>> }) {
  db.current!.rows = {
    customer_contracts: [contract(CONTRACT_A), contract(CONTRACT_B)],
    metering_points: [meter(MP_A), meter(MP_B)],
    powers_of_attorney: input.poas,
    customer_authorization_documents: input.docs ?? [],
    authorization_scopes: input.scopes ?? [],
  }
}

const resolveFor = (contractId: string | null, extra: Record<string, unknown> = {}) =>
  resolveAuthorizationForOperation({
    companyId: COMPANY,
    customerId: CUSTOMER,
    siteId: SITE,
    contractId,
    requiredScope: 'supplier_switch',
    ...extra,
  })

beforeEach(() => {
  db.current = createFakeDb()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-19T12:00:00Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('AVT-097: kontraktsbunden fullmakt kräver bevisad och samstämmig avtalslänk', () => {
  it('fullmakt och dokument utan avtalslänk godkänns inte för avtal A', async () => {
    seed({ poas: [poa(1)], docs: [doc(1, 1)], scopes: [scope(1)] })
    const result = await resolveFor(CONTRACT_A)
    expect(result.allowed).toBe(false)
    expect(result.powerOfAttorneyId).toBeNull()
  })

  it('en fristående förhandsfullmakt används fortfarande utan avtal (pre-contract)', async () => {
    seed({ poas: [poa(1)], docs: [doc(1, 1)], scopes: [scope(1)] })
    const result = await resolveFor(null)
    expect(result.allowed).toBe(true)
    expect(result.powerOfAttorneyId).toBe(poaId(1))
  })

  it('motstridiga avtalsfält på fullmakten (A och B) stoppar allt kontraktsbundet', async () => {
    seed({ poas: [poa(1, { customer_contract_id: CONTRACT_A, contract_id: CONTRACT_B })], docs: [doc(1, 1, { customer_contract_id: CONTRACT_A })], scopes: [scope(1)] })
    for (const target of [CONTRACT_A, CONTRACT_B]) {
      const result = await resolveFor(target)
      expect(result.allowed).toBe(false)
      expect(result.blockers.map((b) => b.code)).toContain('authorization_contract_link_conflict')
    }
  })

  it('motstridig länk mellan fullmakt (A) och dokument (B) stoppar', async () => {
    seed({ poas: [poa(1, { customer_contract_id: CONTRACT_A })], docs: [doc(1, 1, { customer_contract_id: CONTRACT_B })], scopes: [scope(1)] })
    const result = await resolveFor(CONTRACT_A)
    expect(result.allowed).toBe(false)
    expect(result.authorizationId).toBeNull()
    expect(result.blockers.map((b) => b.code)).toContain('authorization_contract_link_conflict')
  })

  it('korrekt länk godkänns och redovisar vilken källa som bär länken', async () => {
    seed({ poas: [poa(1, { customer_contract_id: CONTRACT_A, contract_id: CONTRACT_A })], docs: [doc(1, 1, { customer_contract_id: CONTRACT_A })], scopes: [scope(1)] })
    const result = await resolveFor(CONTRACT_A)
    expect(result.blockers).toEqual([])
    expect(result.allowed).toBe(true)
    expect(result.powerOfAttorneyId).toBe(poaId(1))
    expect(result.authorizationId).toBe(docId(1))
    expect(result.evidence.contract_link).toEqual({
      contract_id: CONTRACT_A,
      power_of_attorney_fields: ['customer_contract_id', 'contract_id'],
      authorization_document_field: 'customer_contract_id',
    })
  })

  it('länk endast på fullmakten (contract_id) godkänns med olänkat dokument', async () => {
    seed({ poas: [poa(1, { contract_id: CONTRACT_A })], docs: [doc(1, 1)], scopes: [scope(1)] })
    const result = await resolveFor(CONTRACT_A)
    expect(result.allowed).toBe(true)
    expect(result.evidence.contract_link).toEqual({
      contract_id: CONTRACT_A,
      power_of_attorney_fields: ['contract_id'],
      authorization_document_field: null,
    })
  })

  it('länk endast på dokumentet räcker inte (Z03-grinden kräver länk på fullmakten)', async () => {
    seed({ poas: [poa(1)], docs: [doc(1, 1, { customer_contract_id: CONTRACT_A })], scopes: [scope(1)] })
    const result = await resolveFor(CONTRACT_A)
    expect(result.allowed).toBe(false)
  })

  it('fullmakt för avtal B används inte för avtal A men för B', async () => {
    seed({ poas: [poa(1, { customer_contract_id: CONTRACT_B })], docs: [doc(1, 1, { customer_contract_id: CONTRACT_B })], scopes: [scope(1)] })
    expect((await resolveFor(CONTRACT_A)).allowed).toBe(false)
    expect((await resolveFor(CONTRACT_B)).allowed).toBe(true)
  })

  it('motstridiga sitefält på fullmakten godkänns inte', async () => {
    seed({ poas: [poa(1, { customer_contract_id: CONTRACT_A, customer_site_id: SITE, site_id: OTHER_SITE })], docs: [doc(1, 1)], scopes: [scope(1)] })
    expect((await resolveFor(CONTRACT_A)).allowed).toBe(false)
  })

  it('fullmakt med annan mätpunkt än avtalets används inte', async () => {
    seed({ poas: [poa(1, { customer_contract_id: CONTRACT_A, metering_point_id: MP_B })], docs: [doc(1, 1)], scopes: [scope(1)] })
    expect((await resolveFor(CONTRACT_A)).allowed).toBe(false)
    seed({ poas: [poa(1, { customer_contract_id: CONTRACT_A, metering_point_id: MP_A })], docs: [doc(1, 1)], scopes: [scope(1)] })
    expect((await resolveFor(CONTRACT_A)).allowed).toBe(true)
  })

  it('fullmakt som inte accepterats än (accepted_at i framtiden) godkänns inte', async () => {
    seed({ poas: [poa(1, { customer_contract_id: CONTRACT_A, accepted_at: '2026-12-20T10:00:00Z' })], docs: [doc(1, 1)], scopes: [scope(1)] })
    expect((await resolveFor(CONTRACT_A)).allowed).toBe(false)
  })

  it('annat bolag: fullmakt och avtal från annat bolag nekas', async () => {
    seed({ poas: [poa(1, { company_id: OTHER_COMPANY, customer_contract_id: CONTRACT_A })], docs: [doc(1, 1, { company_id: OTHER_COMPANY })], scopes: [scope(1)] })
    expect((await resolveFor(CONTRACT_A)).allowed).toBe(false)

    seed({ poas: [poa(1, { customer_contract_id: CONTRACT_A })], docs: [doc(1, 1)], scopes: [scope(1)] })
    db.current!.rows.customer_contracts = [contract(CONTRACT_A, { company_id: OTHER_COMPANY })]
    const result = await resolveFor(CONTRACT_A)
    expect(result.allowed).toBe(false)
    expect(result.blockers.map((b) => b.code)).toContain('authorization_contract_not_found_for_site')
  })
})

describe('AVT-098: styrande version väljs efter filtrering, utan gräns före avtalskontrollen', () => {
  it.each([
    [19, 'other_contract'], [20, 'other_contract'], [21, 'other_contract'], [100, 'other_contract'],
    [19, 'other_purpose'], [20, 'other_purpose'], [21, 'other_purpose'], [100, 'other_purpose'],
  ] as const)('relevant äldre fullmakt hittas bakom %i nyare (%s)', async (count, kind) => {
    const relevant = poa(1, { customer_contract_id: CONTRACT_A, created_at: '2025-06-01T00:00:00Z' })
    const newer = Array.from({ length: count }, (_, index) =>
      poa(1000 + index, kind === 'other_contract'
        ? { customer_contract_id: CONTRACT_B, created_at: `2026-0${1 + (index % 9)}-15T10:00:00Z` }
        : { customer_contract_id: CONTRACT_A, scope: 'facility_information_lookup', signed_scope_snapshot: ['facility_information_lookup'], scope_summary: {}, created_at: `2026-0${1 + (index % 9)}-15T10:00:00Z` }))
    seed({ poas: [...newer, relevant], docs: [doc(1, 1, { customer_contract_id: CONTRACT_A })], scopes: [scope(1)] })
    const result = await resolveFor(CONTRACT_A)
    expect(result.powerOfAttorneyId).toBe(poaId(1))
    expect(result.allowed).toBe(true)
  })

  it.each(['revoked', 'replaced', 'superseded'])('nyare %s version återupplivar inte en äldre giltig fullmakt', async (status) => {
    seed({
      poas: [
        poa(2, { customer_contract_id: CONTRACT_A, status, revoked_at: status === 'revoked' ? '2026-06-01T00:00:00Z' : null, created_at: '2026-06-01T00:00:00Z' }),
        poa(1, { customer_contract_id: CONTRACT_A, created_at: '2026-01-01T00:00:00Z' }),
      ],
      docs: [doc(1, 1, { customer_contract_id: CONTRACT_A }), doc(2, 2, { customer_contract_id: CONTRACT_A })],
      scopes: [scope(1), scope(2)],
    })
    const result = await resolveFor(CONTRACT_A)
    expect(result.allowed).toBe(false)
    expect(result.powerOfAttorneyId).toBeNull()
    expect(result.evidence.governing_power_of_attorney_id).toBe(poaId(2))
  })

  it('nyare utgången version styr (som Z03-grinden)', async () => {
    seed({
      poas: [
        poa(2, { customer_contract_id: CONTRACT_A, valid_to: '2026-11-30', created_at: '2026-06-01T00:00:00Z' }),
        poa(1, { customer_contract_id: CONTRACT_A, created_at: '2026-01-01T00:00:00Z' }),
      ],
      docs: [doc(1, 1, { customer_contract_id: CONTRACT_A })],
      scopes: [scope(1)],
    })
    expect((await resolveFor(CONTRACT_A)).allowed).toBe(false)
  })

  it('återkallad nyare fullmakt för avtal B påverkar inte avtal A', async () => {
    seed({
      poas: [
        poa(2, { customer_contract_id: CONTRACT_B, status: 'revoked', revoked_at: '2026-06-01T00:00:00Z', created_at: '2026-06-01T00:00:00Z' }),
        poa(1, { customer_contract_id: CONTRACT_A, created_at: '2026-01-01T00:00:00Z' }),
      ],
      docs: [doc(1, 1, { customer_contract_id: CONTRACT_A })],
      scopes: [scope(1)],
    })
    expect((await resolveFor(CONTRACT_A)).allowed).toBe(true)
  })

  it.each([false, true])('lika tidsstämplar: högsta id styr oberoende av radordning (omvänd=%s)', async (reversed) => {
    const same = '2026-05-05T05:05:05Z'
    const rows = [
      poa(1, { customer_contract_id: CONTRACT_A, created_at: same }),
      poa(2, { customer_contract_id: CONTRACT_A, created_at: same, status: 'revoked', revoked_at: '2026-05-06T00:00:00Z' }),
    ]
    seed({ poas: reversed ? rows.reverse() : rows, docs: [doc(1, 1, { customer_contract_id: CONTRACT_A })], scopes: [scope(1)] })
    const result = await resolveFor(CONTRACT_A)
    expect(result.allowed).toBe(false)
    expect(result.evidence.governing_power_of_attorney_id).toBe(poaId(2))

    const valid = [
      poa(1, { customer_contract_id: CONTRACT_A, created_at: same, status: 'revoked', revoked_at: '2026-05-06T00:00:00Z' }),
      poa(2, { customer_contract_id: CONTRACT_A, created_at: same }),
    ]
    seed({ poas: reversed ? valid.reverse() : valid, docs: [doc(2, 2, { customer_contract_id: CONTRACT_A })], scopes: [scope(2)] })
    const second = await resolveFor(CONTRACT_A)
    expect(second.allowed).toBe(true)
    expect(second.powerOfAttorneyId).toBe(poaId(2))
  })
})
