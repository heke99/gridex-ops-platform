// Plan 13 row 18v: the public /teckna-avtal intake decided whether the chosen
// offer is sellable "today" with the UTC date. Between 00:00 and 01:00
// (winter) or 02:00 (summer) Stockholm time that is the day before, so an
// offer whose first Stockholm day had begun was refused and an offer whose
// last Stockholm day was yesterday was still accepted. The offer window is
// a Stockholm calendar window (same calendar as migration 20261222550000).
// Two companies, each with its own offer row; synthetic ids, no personal data.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stockholmDateForInstant, stockholmLocalToUtc } from '@/lib/time/stockholm'

type Offer = Record<string, unknown> & { company_id: string; valid_from: string | null; valid_to: string | null }

const state = vi.hoisted(() => ({
  offers: [] as Array<Record<string, unknown>>,
  commands: [] as Array<Record<string, unknown>>,
  inserts: [] as Array<Record<string, unknown>>,
}))

const COMPANIES = [
  { id: 'company-a', slug: 'bolag-a', name: 'Bolag A', status: 'active', production_status: 'live', live_approved_at: '2026-01-01T00:00:00Z' },
  { id: 'company-b', slug: 'bolag-b', name: 'Bolag B', status: 'active', production_status: 'live', live_approved_at: '2026-01-01T00:00:00Z' },
]

function offer(companyId: string, validFrom: string | null, validTo: string | null): Offer {
  return {
    company_id: companyId,
    source_contract_offer_id: `${companyId}-offer`, contract_product_id: 'p-1', contract_product_version_id: 'pv-1',
    contract_publication_version_id: 'pub-1', legal_bundle_version_id: 'lb-1', canonical_offer_reference: 'OFFER-1',
    public_name: 'Rörligt', contract_type: 'variable', energy_direction: 'consumption', canonical_pricing_snapshot: {},
    valid_from: validFrom, valid_to: validTo, publication_status: 'published', is_public: true, website_enabled: true, website_cta_enabled: true,
  }
}

function table(name: string) {
  const filters: Record<string, unknown> = {}
  let op: 'select' | 'insert' | 'update' = 'select'
  const response = () => {
    if (name === 'companies') return { data: COMPANIES.find(c => c.slug === filters.slug) ?? null, error: null }
    if (name === 'canonical_public_contract_offers_v') {
      return { data: state.offers.find(o => o.company_id === filters.company_id && o.canonical_offer_reference === filters.canonical_offer_reference) ?? null, error: null }
    }
    if (name === 'external_contract_intakes' && op === 'insert') return { data: { id: `intake-${state.inserts.length}` }, error: null }
    return { data: null, error: null }
  }
  const q: Record<string, unknown> = {}
  Object.assign(q, {
    select: () => q,
    eq: (column: string, value: unknown) => { filters[column] = value; return q },
    insert: (v: Record<string, unknown>) => { op = 'insert'; state.inserts.push(v); return q },
    update: () => { op = 'update'; return q },
    maybeSingle: async () => response(),
    single: async () => response(),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve),
  })
  return q
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (name: string) => table(name), rpc: async () => ({ data: { allowed: true }, error: null }) } }))
vi.mock('@/lib/audit/actionLogger', () => ({ logUsageEvent: async () => undefined }))
vi.mock('@/lib/customers/matchingService', () => ({
  matchCustomerIdentity: async () => ({ customer: null, auditMetadata: { matcher: 'customer_matching_service_v1', matched_customer_id: null } }),
}))
vi.mock('@/lib/customers/canonicalOnboarding', () => ({
  canonicalIdempotencyKey: ({ sourceId }: { sourceId: string }) => `external_contract:${sourceId}`,
  onboardCustomerGraph: async (command: Record<string, unknown>) => {
    state.commands.push(command)
    return { ok: true, customer_id: 'customer-new', site_id: 'site-new', metering_point_id: null, contract_id: null, task_id: 'task-1', info_request_id: 'ir-1', customer_number: 'K1', correlation_id: 'corr-1' }
  },
}))

import { createExternalContractIntake } from '@/lib/external-contracts/intake'
import { EXTERNAL_CONTRACT_OFFER_UNAVAILABLE_MESSAGE } from '@/lib/external-contracts/publicIntakeFlash'

const input = (companySlug: string) => ({
  companySlug, offerReference: 'OFFER-1', customerType: 'private' as const,
  firstName: 'Test', lastName: 'Person', companyName: null, email: 'test@example.test', phone: '0700000000',
  personalNumber: '19121212-1212', orgNumber: null, facilityId: '735999000000000006', meterPointId: null,
  street: 'Gata 1', postalCode: '11111', city: 'Stad', moveInDate: null, priceAreaCode: 'SE3', startType: null, requestedStartDate: null,
})

async function submitAt(instant: string, companySlug: string): Promise<string> {
  vi.setSystemTime(new Date(instant))
  return createExternalContractIntake(input(companySlug)).then(() => 'accepted', (error: Error) => error.message)
}

const midnight = (day: string) => {
  const [year, month, dayOfMonth] = day.split('-').map(Number)
  return stockholmLocalToUtc({ year, month, day: dayOfMonth })
}
const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

// 00:30 Stockholm time: the UTC date is still the previous day.
const firstHour: Array<[string, string]> = [
  ['a winter night', '2026-12-18T23:30:00Z'],
  ['the night summer time starts (00:30 CET)', '2026-03-28T23:30:00Z'],
  ['the first summer-time night (00:30 CEST)', '2026-03-29T22:30:00Z'],
  ['the night summer time ends (00:30 CEST)', '2026-10-24T22:30:00Z'],
  ['the first winter-time night (00:30 CET)', '2026-10-25T23:30:00Z'],
]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  state.offers = []
  state.commands = []
  state.inserts = []
})
afterEach(() => { vi.useRealTimers() })

describe('public intake decides the offer window on the Stockholm day', () => {
  it.each(firstHour)('%s: an offer whose first Stockholm day has begun is accepted', async (_label, instant) => {
    const day = stockholmDateForInstant(instant)
    state.offers = [offer('company-a', day, null)]

    expect(await submitAt(instant, 'bolag-a')).toBe('accepted')
    expect(state.commands).toHaveLength(1)
  })

  it.each(firstHour)('%s: one second before Stockholm midnight the offer is not yet available', async (_label, instant) => {
    const day = stockholmDateForInstant(instant)
    state.offers = [offer('company-a', day, null)]

    expect(await submitAt(new Date(midnight(day).getTime() - 1000).toISOString(), 'bolag-a')).toBe(EXTERNAL_CONTRACT_OFFER_UNAVAILABLE_MESSAGE)
    expect(state.commands).toHaveLength(0)
  })

  it.each(firstHour)('%s: the last Stockholm day is sellable to its last second and not after', async (_label, instant) => {
    const day = stockholmDateForInstant(instant)
    const lastDay = addDays(day, -1)
    state.offers = [offer('company-a', addDays(day, -30), lastDay)]

    expect(await submitAt(new Date(midnight(day).getTime() - 1000).toISOString(), 'bolag-a')).toBe('accepted')
    expect(await submitAt(instant, 'bolag-a')).toBe(EXTERNAL_CONTRACT_OFFER_UNAVAILABLE_MESSAGE)
    expect(state.commands).toHaveLength(1)
  })

  it('each company is decided on its own offer window', async () => {
    const instant = '2026-03-29T22:30:00Z' // 00:30 CEST on 2026-03-30
    state.offers = [offer('company-a', '2026-03-30', null), offer('company-b', '2026-03-31', null)]

    expect(await submitAt(instant, 'bolag-b')).toBe(EXTERNAL_CONTRACT_OFFER_UNAVAILABLE_MESSAGE)
    expect(await submitAt(instant, 'bolag-a')).toBe('accepted')
    expect(state.commands).toHaveLength(1)
    expect(state.inserts.map(row => row.company_id)).toEqual(['company-a'])
  })
})
