// two-tenant matrix: ADM-07, CON-03
// Exports / feeds requested by tenant B with tenant A rows present.
// - ADM-07 /admin/analytics/export: the route, resolveAdminSelectedCompanyReadScope,
//   getReportRows / getFilteredForecastItems (forecast_runs -> forecast_run_items)
//   and withoutRestrictedCustomers are real; supabaseService.from is an in-memory
//   Data API whose filters are evaluated (helpers/twoTenantTableFake), holding
//   forecast runs and items of BOTH companies. Observed for B's admin: the CSV
//   holds only B's items; pinning A's forecast run id gives 409 with no item
//   read; expected_company_id naming A gives 409.
// - CON-03 /api/v1/contracts: the route, its query-parameter allowlist and
//   loadPublicationRevision are real. The API key decides the company
//   (requireIntegrationApiAccess is simulated: key -> client of A or B), and
//   gridex_list_external_api_contracts is simulated with its SQL tenant rule
//   (assignment.company_id = p_company_id). Observed for B's client: only B's
//   offers; a company_id query parameter is refused with 400.
// Stubbed for CON-03: tenant reference / organization reference and the DTO
// mapper (identity, as in api-channel-contract-etag.test.ts), request logging.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { returnedIds, type FakeRead, type Row } from './helpers/twoTenantTableFake'

const id = (n: number) => `3f000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), adminA = id(0xa1), adminB = id(0xb1)
const runA = id(0xa2), itemA = id(0xa3), customerA = id(0xa4), pointA = id(0xa5)
const runB = id(0xb2), itemB = id(0xb3), customerB = id(0xb4), pointB = id(0xb5)

const io = vi.hoisted(() => ({
  userId: '',
  companyId: null as string | null,
  reads: [] as FakeRead[],
  tables: {} as Record<string, Row[]>,
  rpc: [] as Array<{ name: string; args: Record<string, unknown> }>,
  offers: [] as Array<{ company_id: string; offer_reference: string; customer_type: string }>,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { twoTenantFrom } = await import('./helpers/twoTenantTableFake')
  return {
    supabaseService: {
      from: twoTenantFrom(() => io.tables, io.reads),
      rpc: async (name: string, args: Record<string, unknown>) => {
        io.rpc.push({ name, args })
        if (name === 'gridex_customers_processing_restricted_v1') return { data: [], error: null }
        if (name === 'gridex_list_external_api_contracts') {
          // SQL rule: where assignment.company_id = p_company_id (and customer type filter).
          return {
            data: io.offers
              .filter(offer => offer.company_id === args.p_company_id && (args.p_customer_type == null || offer.customer_type === args.p_customer_type))
              .map(({ offer_reference, customer_type }) => ({ data: { offer_reference, customer_type, channel: 'api' } })),
            error: null,
          }
        }
        throw new Error(`Unexpected synthetic RPC ${name}`)
      },
    },
  }
})
vi.mock('@/lib/admin/guards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/guards')>(),
  requireAdminPageKeyAccess: async () => ({
    userId: io.userId, email: null, companyId: io.companyId, roles: ['company_admin'], isAdmin: true, isPlatformAdmin: false, permissions: ['analytics.read'],
  }),
}))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: async (request: NextRequest) => {
    const companyId = ({ 'Bearer synthetic-key-a': companyA, 'Bearer synthetic-key-b': companyB } as Record<string, string>)[request.headers.get('authorization') ?? '']
    if (!companyId) return { ok: false, status: 401, errorCode: 'invalid_api_key', error: 'Invalid key', client: null }
    return { ok: true, client: { id: `client-${companyId}`, company_id: companyId }, context: { companyId }, rateLimit: { limit: 100, remaining: 99, resetAt: null } }
  },
  logIntegrationApiRequest: async () => undefined,
  currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/integrations/tenantContext', () => ({
  loadExternalTenantContext: async (client: { company_id: string }) => ({ tenant_reference: `tenant_${client.company_id}` }),
}))
vi.mock('@/lib/integrations/publicReferences', () => ({ publicOrganizationReference: () => 'organization_abcdefghijklmnopqrstuv' }))
vi.mock('@/lib/external-contracts/publicationDto', () => ({
  API_CONTRACT_RESPONSE_SCHEMA_VERSION: '2026-10-09.1',
  mapContractPublicationToPublicDto: ({ publication }: { publication: unknown }) => publication,
}))

const forecastTenant = (companyId: string, run: string, item: string, customer: string, point: string, kwh: number) => ({
  forecast_runs: [{ id: run, company_id: companyId, forecast_type: 'consumption', status: 'completed', period_start: '2026-11-01', period_end: '2026-12-01', created_at: '2026-11-03T00:00:00Z' }],
  forecast_run_items: [{ id: item, company_id: companyId, forecast_run_id: run, period_start: '2026-11-01', customer_id: customer, metering_point_id: point, bidding_zone_code: 'SE3', forecast_kwh: kwh }],
})

beforeEach(() => {
  io.reads.length = 0
  io.rpc.length = 0
  const a = forecastTenant(companyA, runA, itemA, customerA, pointA, 1111)
  const b = forecastTenant(companyB, runB, itemB, customerB, pointB, 2222)
  io.tables = {
    forecast_runs: [...a.forecast_runs, ...b.forecast_runs],
    forecast_run_items: [...a.forecast_run_items, ...b.forecast_run_items],
    contract_publication_revisions: [
      { company_id: companyA, channel: 'api', revision: 7, revision_token: 'rev-a', updated_at: '2026-11-01T00:00:00Z' },
      { company_id: companyB, channel: 'api', revision: 3, revision_token: 'rev-b', updated_at: '2026-11-02T00:00:00Z' },
    ],
  }
  io.offers = [
    { company_id: companyA, offer_reference: 'offer_synthetic_a', customer_type: 'private' },
    { company_id: companyB, offer_reference: 'offer_synthetic_b', customer_type: 'private' },
  ]
})

describe('ADM-07 admin analytics export', () => {
  async function exportAs(userId: string, companyId: string, query: string) {
    io.userId = userId; io.companyId = companyId
    const { GET } = await import('@/app/admin/analytics/export/route')
    return GET(new NextRequest(`https://ops.example.test/admin/analytics/export?report=forecast_run_items&month=2026-11&${query}`))
  }

  it('exports only company B forecast items to the admin of company B', async () => {
    const response = await exportAs(adminB, companyB, `expected_company_id=${companyB}`)
    expect(response.status).toBe(200)
    const csv = await response.text()
    expect(csv).toContain(itemB)
    for (const value of [itemA, runA, customerA, pointA, '1111']) expect(csv).not.toContain(value)
    for (const read of io.reads) expect(read.filters).toContainEqual(['eq', 'company_id', companyB])
    expect(returnedIds(io.reads)).toEqual([runB, itemB])
    expect(io.rpc).toEqual([{ name: 'gridex_customers_processing_restricted_v1', args: { p_company_id: companyB, p_customer_ids: [customerB], p_operation: 'customer_export' } }])
  })

  it('refuses with 409 when the admin of company B pins company A\'s forecast run; no item is read', async () => {
    const response = await exportAs(adminB, companyB, `expected_company_id=${companyB}&forecastRun=${runA}`)
    expect(response.status).toBe(409)
    expect(await response.text()).toBe('Den visade prognosen är inte längre tillgänglig. Ladda om prognosen.')
    expect(io.reads.map(read => read.table)).toEqual(['forecast_runs'])
    expect(io.reads[0].filters).toEqual(expect.arrayContaining([['eq', 'company_id', companyB], ['eq', 'id', runA]]))
    expect(returnedIds(io.reads)).toEqual([])
  })

  it('refuses with 409 when expected_company_id names company A; nothing is read', async () => {
    const response = await exportAs(adminB, companyB, `expected_company_id=${companyA}`)
    expect(response.status).toBe(409)
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(io.reads).toEqual([])
  })

  it('exports company A forecast items to the admin of company A (positive control)', async () => {
    const response = await exportAs(adminA, companyA, `expected_company_id=${companyA}&forecastRun=${runA}`)
    expect(response.status).toBe(200)
    const csv = await response.text()
    expect(csv).toContain(itemA)
    expect(csv).not.toContain(itemB)
  })
})

describe('CON-03 public API contract feed', () => {
  async function feed(key: string, query = 'customer_type=private') {
    const { GET } = await import('@/app/api/v1/contracts/route')
    return GET(new NextRequest(`https://app.example.test/api/v1/contracts?${query}`, { headers: { Authorization: `Bearer ${key}` } }))
  }
  const listCalls = () => io.rpc.filter(call => call.name === 'gridex_list_external_api_contracts')

  it('returns only company B offers to company B\'s API client', async () => {
    const response = await feed('synthetic-key-b')
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.map((offer: { offer_reference: string }) => offer.offer_reference)).toEqual(['offer_synthetic_b'])
    expect(JSON.stringify(body)).not.toContain('offer_synthetic_a')
    expect(body.meta.publication_revision).toBe(3)
    expect(listCalls()).toEqual([{ name: 'gridex_list_external_api_contracts', args: { p_company_id: companyB, p_customer_type: 'private' } }])
    expect(io.reads.find(read => read.table === 'contract_publication_revisions')?.filters).toContainEqual(['eq', 'company_id', companyB])
  })

  it('refuses a company_id query parameter naming company A with 400 before any read', async () => {
    const response = await feed('synthetic-key-b', `customer_type=private&company_id=${companyA}`)
    expect(response.status).toBe(400)
    expect((await response.json()).error).toMatchObject({ code: 'invalid_query_parameter', field: 'company_id' })
    expect(listCalls()).toEqual([])
    expect(io.reads).toEqual([])
  })

  it('returns company A offers to company A\'s API client (positive control)', async () => {
    const response = await feed('synthetic-key-a')
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.map((offer: { offer_reference: string }) => offer.offer_reference)).toEqual(['offer_synthetic_a'])
    expect(body.meta.publication_revision).toBe(7)
  })
})
