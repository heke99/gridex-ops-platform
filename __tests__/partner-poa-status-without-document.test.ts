// ops-api-review: API-110 (power of attorney status without downloading the document)
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/partner/v1/[[...path]]/route'
import { minimalPdf } from './helpers/minimalPdf'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  storageReads: [] as string[],
  access: vi.fn(),
  requestLog: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async original => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: io.access,
  logIntegrationApiRequest: io.requestLog,
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://synthetic.example.test', 'synthetic-unit-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: transport },
    }),
  }
})

const companyId = '20000000-0000-4000-8000-000000000001'
const pdf = Uint8Array.from(minimalPdf('Synthetic POA'))

async function transport(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const method = init?.method ?? 'GET'
  if (url.pathname.startsWith('/storage/v1/object/')) {
    io.storageReads.push(url.pathname)
    return new Response(pdf, { headers: { 'content-type': 'application/pdf' } })
  }
  const table = url.pathname.split('/').at(-1)!
  if (method !== 'GET' || !Object.hasOwn(io.tables, table)) throw new Error(`Unexpected synthetic request: ${url.pathname}`)
  const rows = io.tables[table].filter(row => {
    for (const [column, expression] of url.searchParams) {
      if (['select', 'order', 'limit'].includes(column)) continue
      if (expression.startsWith('eq.') && String(row[column]) === expression.slice(3)) continue
      return false
    }
    return true
  })
  return Response.json(rows.slice(0, Number(url.searchParams.get('limit') ?? rows.length)))
}

function get(query = '') {
  const path = ['customer', 'cust_public', 'site', 'site_public', 'powerofattorney']
  return GET(new NextRequest(`https://synthetic.example.test/api/partner/v1/${path.join('/')}${query}`), { params: Promise.resolve({ path }) })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.access.mockResolvedValue({ ok: true, client: { id: 'synthetic-client', company_id: companyId } })
  io.requestLog.mockResolvedValue(undefined)
  io.storageReads = []
  io.tables = {
    customers: [{ id: 'c1', company_id: companyId, customer_reference: 'cust_public', customer_type: 'private' }],
    customer_sites: [{ id: 's1', company_id: companyId, customer_id: 'c1', facility_reference: 'site_public', site_type: 'consumption' }],
    powers_of_attorney: [{
      company_id: companyId, customer_id: 'c1', customer_site_id: 's1', power_of_attorney_reference: 'poa_public',
      status: 'expired', valid_from: '2025-01-01', valid_to: '2025-12-31', revoked_at: null, method: 'web',
      document_path: 'partner-api/x.pdf', evidence_payload: { transaction_type: 'switch' }, created_at: '2025-01-01T00:00:00Z',
    }],
  }
})

describe('API-110 power of attorney status without the document', () => {
  it('keeps the default response with the base64 document unchanged', async () => {
    const response = await get()
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.file_base64).toBe(Buffer.from(pdf).toString('base64'))
    expect(body.file_extension).toBe('pdf')
    expect(body).not.toHaveProperty('document_available')
    expect(io.storageReads).toHaveLength(1)
  })

  it('returns status and document availability without reading Storage when include_document=false', async () => {
    const response = await get('?include_document=false')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      entity_id: 'poa_public', status: 'expired', valid_to: '2025-12-31',
      file_base64: null, file_extension: null, document_available: true,
    })
    expect(io.storageReads).toEqual([])
  })

  it('reports no document when none is stored', async () => {
    io.tables.powers_of_attorney[0].document_path = null
    const response = await get('?include_document=false')
    expect(await response.json()).toMatchObject({ document_available: false, file_base64: null })
    expect(io.storageReads).toEqual([])
  })

  it('rejects an invalid include_document value before any lookup', async () => {
    const response = await get('?include_document=maybe')
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ error: { code: 'include_document_invalid' } })
    expect(io.storageReads).toEqual([])
  })

  it('does not return another tenant’s power of attorney', async () => {
    io.tables.powers_of_attorney[0].company_id = '20000000-0000-4000-8000-000000000009'
    const response = await get('?include_document=false')
    expect(response.status).toBe(404)
  })

  it('documents include_document and document_available in the served OpenAPI', async () => {
    const path = ['openapi.json']
    const spec = await (await GET(new NextRequest('https://synthetic.example.test/api/partner/v1/openapi.json'), { params: Promise.resolve({ path }) })).json()
    const parameters = spec.paths['/customer/{customer_id}/site/{site_id}/powerofattorney'].get.parameters
    expect(parameters).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'include_document', in: 'query' })]))
    expect(spec.components.schemas.PowerOfAttorney.properties.document_available).toBeDefined()
    expect(spec.components.schemas.PowerOfAttorney.required).not.toContain('document_available')
  })
})
