import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Offer = {
  company_id: string
  channel: string
  visible: boolean
  customer_type: string
  offer_reference: string | null
}

const COMPANY = 'a0000000-0000-4000-8000-000000000001'
const CLIENT = 'c0000000-0000-4000-8000-000000000001'
const m = vi.hoisted(() => ({
  rows: [] as Offer[],
  metadata: {} as Record<string, unknown>,
  reads: [] as Array<{ limit: number; filters: string[] }>,
  quote: vi.fn(),
  rpc: vi.fn(),
  claim: vi.fn(),
  readFailureAt: 0,
  repeatRows: false,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: vi.fn(async () => ({
    ok: true, client: { id: CLIENT, company_id: COMPANY, metadata: m.metadata },
  })),
  logIntegrationApiRequest: vi.fn(async () => undefined),
  currentIntegrationApiResponseContext: () => null,
  integrationCredential: () => ({ ok: false }),
}))
vi.mock('@/lib/api/strictRequest', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/strictRequest')>()
  return { ...actual, executeIdempotentPortalWrite: m.claim }
})
vi.mock('@/lib/energy/resolver', () => ({
  resolveEnergyContext: vi.fn(async () => ({
    resolutionId: COMPANY, priceArea: 'SE3', gridAreaCode: 'SYN', gridAreaName: 'Synthetic',
    gridOwnerId: 'synthetic-owner', gridOwnerName: 'Synthetic Owner', resolutionStatus: 'grid_area_master_validated',
    priceAreaAssurance: { status: 'verified', confidence: 1 }, warnings: [], sourceChain: [], confidence: 1,
  })),
  resolveReusablePartnerPostalEnergyContext: vi.fn(),
}))
vi.mock('@/lib/pricing/offerQuote', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/pricing/offerQuote')>(),
  calculateOfferQuote: m.quote,
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: m.rpc,
    from(table: string) {
      expect(table).toBe('canonical_public_contract_diagnostics_v')
      const filters: string[] = []
      const predicates: Array<(row: Offer) => boolean> = []
      let limit = Infinity
      let ordered = false
      const query = {
        select: () => query,
        eq(column: keyof Offer, value: unknown) {
          filters.push(`${column}=eq.${value}`)
          predicates.push((row) => row[column] === value)
          return query
        },
        in(column: keyof Offer, values: unknown[]) {
          filters.push(`${column}=in.${values.join(',')}`)
          predicates.push((row) => values.includes(row[column]))
          return query
        },
        not(column: keyof Offer, operator: string, value: unknown) {
          expect(operator).toBe('is')
          expect(value).toBeNull()
          predicates.push((row) => row[column] !== null)
          return query
        },
        neq(column: keyof Offer, value: unknown) {
          filters.push(`${column}=neq.${value}`)
          if (!m.repeatRows) predicates.push((row) => row[column] !== value)
          return query
        },
        order(column: keyof Offer) {
          expect(column).toBe('offer_reference')
          ordered = true
          return query
        },
        limit(value: number) { limit = value; return query },
        then(resolve: (result: { data: Offer[] | null; error: unknown }) => void) {
          m.reads.push({ limit, filters })
          if (m.readFailureAt === m.reads.length) {
            return resolve({ data: null, error: { code: '57014', message: 'synthetic catalogue timeout' } })
          }
          const rows = m.rows.filter((row) => predicates.every((predicate) => predicate(row)))
          if (ordered) rows.sort((left, right) => String(left.offer_reference).localeCompare(String(right.offer_reference)))
          return resolve({ data: rows.slice(0, limit), error: null })
        },
      }
      return query
    },
  },
}))

import { POST } from '@/app/api/partner/v1/[[...path]]/route'

function offer(reference: string | null, other: Partial<Offer> = {}): Offer {
  return { company_id: COMPANY, channel: 'api', visible: true, customer_type: 'private', offer_reference: reference, ...other }
}

function post(operation: 'price' | 'contract') {
  const payload = operation === 'price'
    ? { postal_code: '12345', annual_consumption_kwh: 12000, customer_type: 'private' }
    : {
        customer: { customer_type: 'PRIVATE', soc_id: '199001011234', first_name: 'Synthetic', last_name: 'Customer', email: 'synthetic@example.invalid' },
        site: { address: 'Synthetic address', zip_code: '12345', city: 'Synthetic city' },
      }
  return POST(new NextRequest('https://partner-fixture.invalid/api/partner/v1/' + operation, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'synthetic-offer-0001' },
    body: JSON.stringify(payload),
  }), { params: Promise.resolve({ path: [operation] }) })
}

const operations = ['price', 'contract'] as const
const businessOffers = (count: number) => Array.from({ length: count }, (_, index) =>
  offer('company_' + index, { customer_type: 'business' }),
)

function expectSelected(operation: typeof operations[number], reference: string) {
  if (operation === 'price') {
    expect(m.quote).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      offerReference: reference, channel: 'api', customerType: 'private', client: expect.objectContaining({ company_id: COMPANY }),
    }))
  } else {
    expect(m.claim).toHaveBeenCalledTimes(1)
    expect(m.rpc).toHaveBeenNthCalledWith(1, 'gridex_resolve_partner_api_offer_v1', {
      p_company_id: COMPANY, p_offer_reference: reference, p_customer_type: 'private',
    })
    expect(m.rpc).toHaveBeenNthCalledWith(2, 'gridex_create_partner_contract_v1', expect.objectContaining({
      p_company_id: COMPANY, p_api_client_id: CLIENT, p_payload: expect.objectContaining({ offer_reference: reference }),
    }))
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  m.rows = []
  m.metadata = {}
  m.reads = []
  m.readFailureAt = 0
  m.repeatRows = false
  m.quote.mockResolvedValue({ quote_reference: 'quote_synthetic', estimate: {}, lines: [], offer: { public_name: 'Synthetic' } })
  m.claim.mockImplementation(async (input: { execute(): Promise<{ statusCode: number; body: unknown }> }) => input.execute())
  m.rpc.mockImplementation(async (name: string) => ({
    data: name === 'gridex_resolve_partner_api_offer_v1'
      ? { energy_direction: 'consumption' }
      : { contract_reference: 'contract_synthetic', customer: { customer_reference: 'customer_synthetic' }, site: { site_reference: 'site_synthetic' } },
    error: null,
  }))
})

describe.each(operations)('Partner POST /%s automatic offer selection', (operation) => {
  it('finds the sole eligible reference beyond 20 other customer-type rows', async () => {
    m.rows = [...businessOffers(25), offer('api_only', { customer_type: 'both' }),
      offer('foreign', { company_id: CLIENT }), offer('website_only', { channel: 'website' }), offer('hidden', { visible: false })]
    const response = await post(operation)
    expect(response.status).toBe(operation === 'price' ? 200 : 201)
    expectSelected(operation, 'api_only')
    expect(m.reads).toHaveLength(2)
    expect(m.reads.every(({ limit, filters }) => limit === 1 &&
      filters.includes('channel=eq.api') && filters.includes('customer_type=in.private,both'))).toBe(true)
  })

  it('does not silently choose an offer when a second distinct eligible reference is behind the old cap', async () => {
    m.rows = [...businessOffers(19), offer('api_first'), ...Array(25).fill(offer('api_first')), offer('api_second')]
    const response = await post(operation)
    expect(response.status).toBe(409)
    expect((await response.json()).error.code).toBe('default_offer_not_configured')
    expect(m.quote).not.toHaveBeenCalled()
    // Only a read-only replay lookup (invalidRequest) may run; it never claims or writes (scenario 10).
    expect(m.claim.mock.calls.every(([input]) => input.invalidRequest !== undefined)).toBe(true)
    expect(m.rpc).not.toHaveBeenCalled()
  })

  it('preserves exact duplicate and legacy whitespace normalization', async () => {
    m.rows = [offer(null), offer('   '), ...Array(25).fill(offer('api_only')), offer(' api_only ')]
    const response = await post(operation)
    expect(response.status).toBe(operation === 'price' ? 200 : 201)
    expectSelected(operation, 'api_only')
  })

  it('honors an explicitly configured reference without catalogue enumeration', async () => {
    m.metadata = { default_offer_reference: ' configured ' }
    m.rows = [offer('api_first'), offer('api_second')]
    const response = await post(operation)
    expect(response.status).toBe(operation === 'price' ? 200 : 201)
    expectSelected(operation, 'configured')
    expect(m.reads).toEqual([])
  })

  it('keeps absent offers a 404 with no quote or contract write', async () => {
    m.rows = businessOffers(3)
    const response = await post(operation)
    expect(response.status).toBe(404)
    expect((await response.json()).error.code).toBe('offer_not_found')
    expect(m.quote).not.toHaveBeenCalled()
    expect(m.claim.mock.calls.every(([input]) => input.invalidRequest !== undefined)).toBe(true)
    expect(m.rpc).not.toHaveBeenCalled()
  })

  it.each(['failed', 'repeated'] as const)('rejects %s uniqueness lookups before accepting a default', async (failure) => {
    m.rows = [offer('api_only')]
    m.readFailureAt = failure === 'failed' ? 2 : 0
    m.repeatRows = failure === 'repeated'
    const response = await post(operation)
    expect(response.status).toBe(500)
    expect(m.quote).not.toHaveBeenCalled()
    expect(m.claim).not.toHaveBeenCalled()
    expect(m.rpc).not.toHaveBeenCalled()
  })
})
