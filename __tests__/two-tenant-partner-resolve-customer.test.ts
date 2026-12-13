// Two-tenant matrix PAR-08: the simple partner API resolves a customer (and its
// site) by public reference inside the calling API client's company. A client
// of company B that sends the reference of a company A customer gets 404
// customer_not_found and no field of the A customer; the same reference from a
// client of company A resolves.
import { NextRequest } from 'next/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  client: null as null | Row,
  tables: {} as Record<string, Row[]>,
  reads: [] as Array<{ table: string; filters: Array<[string, unknown]> }>,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: async () => ({ ok: true, client: io.client }),
  logIntegrationApiRequest: async () => undefined,
  currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const filters: Array<[string, unknown]> = []
      const terminal = async () => {
        io.reads.push({ table, filters })
        if (!['customers', 'customer_sites'].includes(table)) throw new Error(`Unexpected synthetic table ${table}`)
        const rows = (io.tables[table] ?? []).filter(row => filters.every(([column, value]) => row[column] === value))
        return { data: rows[0] ?? null, error: null }
      }
      const chain = {
        select: () => chain,
        eq(column: string, value: unknown) { filters.push([column, value]); return chain },
        maybeSingle: terminal,
      }
      return chain
    },
  },
}))

const companyA = '08000000-0000-4000-8000-00000000000a'
const companyB = '08000000-0000-4000-8000-00000000000b'
const customerA = '08000000-0000-4000-8000-0000000000a1'
const siteA = '08000000-0000-4000-8000-0000000000a2'
const customerRefA = 'customer_a0a0a0a0a0a0a0a0a0a0a0a0'
const siteRefA = 'facility_a0a0a0a0a0a0a0a0a0a0a0a0'

function clientOf(companyId: string) {
  io.client = {
    id: `client-of-${companyId.slice(-1)}`, company_id: companyId, name: 'Synthetic partner', status: 'active', metadata: {},
    scopes: ['customer_profile.read', 'customer_sites.read'],
  }
}

let handleSimplePartnerApi: typeof import('@/lib/partner-api/simple').handleSimplePartnerApi
beforeAll(async () => {
  ({ handleSimplePartnerApi } = await import('@/lib/partner-api/simple'))
}, 120_000)

beforeEach(() => {
  io.reads = []
  io.tables = {
    customers: [{
      id: customerA, company_id: companyA, customer_reference: customerRefA, customer_type: 'private', status: 'active',
      first_name: 'Synthetic', last_name: 'Customer-A', identity_number: '190001019999', billing_city: 'A-stad',
    }],
    customer_sites: [{ id: siteA, company_id: companyA, customer_id: customerA, facility_reference: siteRefA, status: 'active', city: 'A-stad' }],
  }
})

async function get(path: string[]) {
  const response = await handleSimplePartnerApi(new NextRequest(`https://ops.example.test/api/partner/v1/${path.join('/')}`), 'GET', path)
  if (!response) throw new Error('route not handled by the simple partner surface')
  return { status: response.status, raw: await response.text() }
}

describe('PAR-08 simple partner resolveCustomer', () => {
  it('returns 404 customer_not_found to a company B client for a company A customer reference', async () => {
    clientOf(companyB)
    const { status, raw } = await get(['customer', customerRefA])
    expect(status).toBe(404)
    expect(JSON.parse(raw)).toMatchObject({ error: { code: 'customer_not_found' } })
    expect(raw).not.toMatch(/Customer-A|190001019999|A-stad/)
    expect(io.reads[0].filters).toContainEqual(['company_id', companyB])
  })

  it('returns 404 to a company B client for a company A customer and site pair', async () => {
    clientOf(companyB)
    const { status, raw } = await get(['customer', customerRefA, 'site', siteRefA])
    expect(status).toBe(404)
    expect(raw).not.toContain('A-stad')
  })

  it('resolves the same references for a client of company A (positive control)', async () => {
    clientOf(companyA)
    const customer = await get(['customer', customerRefA])
    expect(customer.status).toBe(200)
    expect(JSON.parse(customer.raw)).toMatchObject({ entity_id: customerRefA, last_name: 'Customer-A' })
    expect((await get(['customer', customerRefA, 'site', siteRefA])).status).toBe(200)
  })
})
