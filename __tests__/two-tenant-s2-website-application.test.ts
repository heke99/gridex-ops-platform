// Two-tenant step 2: GET /api/v1/website/customer-applications/[applicationId]
// reads the application only within the authenticated integration client's
// company. A company B website client naming a company A application number
// gets 404 and none of the company A status, customer or contract fields.
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ companyId: '', tables: {} as Record<string, Row[]>, reads: [] as Array<{ table: string; filters: Row }> }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async original => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: async () => ({ ok: true, client: { id: 'client', metadata: {} }, context: { companyId: io.companyId } }),
  logIntegrationApiRequest: async () => undefined,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  const filters: Row = {}
  const read = () => {
    io.reads.push({ table, filters: { ...filters } })
    return (io.tables[table] ?? []).filter(row => Object.entries(filters).every(([key, value]) => row[key] === value))
      .map(row => table === 'website_customer_applications' ? { ...row, workflow: [] } : row)
  }
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => { if (!column.includes('.') && !column.includes('->')) filters[column] = value; return query },
    in: () => query, contains: () => query, or: () => query, order: () => query, limit: () => query, range: () => query,
    maybeSingle: async () => ({ data: read()[0] ?? null, error: null }),
    then: (resolve: (value: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: read(), error: null }).then(resolve),
  }
  return query
} } }))

const companyA = '16000000-0000-4000-8000-00000000000a'
const companyB = '16000000-0000-4000-8000-00000000000b'
const applicationNumber = 'APP-A-000123'
let GET: (request: NextRequest, context: { params: Promise<{ applicationId: string }> }) => Promise<Response>
beforeAll(async () => {
  GET = (await import('@/app/api/v1/website/customer-applications/[applicationId]/route')).GET as unknown as typeof GET
}, 120_000)

beforeEach(() => {
  io.reads = []
  io.tables = { website_customer_applications: [{
    id: '16000000-0000-4000-8000-0000000000a1', company_id: companyA, application_number: applicationNumber,
    customer_number: 'CUST-A-SECRET', customer_id: null, customer_site_id: null, metering_point_id: null, contract_id: null,
    status: 'received', next_step: 'review', response_payload: {}, updated_at: '2026-12-01T08:00:00Z',
  }] }
})

async function fetchStatus(companyId: string) {
  io.companyId = companyId
  const response = await GET(new NextRequest(`https://app.gridex.se/api/v1/website/customer-applications/${applicationNumber}?company_id=${companyA}`),
    { params: Promise.resolve({ applicationId: applicationNumber }) })
  return { status: response.status, text: await response.text() }
}

describe('GET /api/v1/website/customer-applications/[applicationId]', () => {
  it('returns 404 to a company B client for a company A application number', async () => {
    const { status, text } = await fetchStatus(companyB)
    expect(status).toBe(404)
    expect(text).toContain('application_not_found')
    expect(text).not.toContain('CUST-A-SECRET')
    expect(io.reads.filter(read => read.table === 'website_customer_applications'))
      .toEqual([{ table: 'website_customer_applications', filters: { company_id: companyB, application_number: applicationNumber } }])
  })

  it('returns the status to the owning company A client (positive control)', async () => {
    const { status, text } = await fetchStatus(companyA)
    expect(status).toBe(200)
    expect(text).toContain(applicationNumber)
  })
})
