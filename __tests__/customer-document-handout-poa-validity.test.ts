// Owner decision D15 (2026-12-19): a copy of a customer document is handed out
// to a third party (grid owner, current supplier, authority, dispute) only
// while the document's linked fullmakt is valid. Ended, expired, not yet valid,
// unapproved or missing refuses, and the refusal is logged. The customer and
// internal review are not third parties. Calls the real route over a synthetic
// Supabase transport.
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  documents: [] as Row[],
  poas: [] as Row[],
  poaQueries: [] as string[],
  audits: [] as Row[],
  bytes: new Map<string, Uint8Array>(),
  downloads: [] as string[],
  guard: null as null | { userId: string; companyId: string; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  tenantRead: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: io.guard, response: null }),
}))
// Skyddade kunder prövas i r443-sviterna; kunden här är inte skyddad.
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<object>(), protectedCustomerAccess: async () => 'none' }))
vi.mock('@/lib/tenant/scope', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/tenant/scope')>(),
  assertTenantUserCanReadCompany: io.tenantRead,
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

const companyA = '32000000-0000-4000-8000-00000000000a'
const companyB = '32000000-0000-4000-8000-00000000000b'
const customerA = '32000000-0000-4000-8000-0000000000a1'
const documentId = '32000000-0000-4000-8000-0000000000d1'
const poaId = '32000000-0000-4000-8000-0000000000f1'
const path = `companies/${companyA}/customers/${customerA}/authorizations/fullmakt.pdf`
const content = new TextEncoder().encode('%PDF-1.7 synthetic locked fullmakt '.repeat(100))
const sha = createHash('sha256').update(content).digest('hex')

function matches(row: Row, params: URLSearchParams) {
  return [...params].every(([column, expression]) => ['select', 'limit'].includes(column) || (expression.startsWith('eq.') && String(row[column]) === expression.slice(3)))
}

async function transport(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const method = init?.method ?? 'GET'
  const object = /^\/storage\/v1\/object\/(?:authenticated\/)?([^/]+)\/(.+)$/.exec(url.pathname)
  if (object && method === 'GET') {
    const name = decodeURIComponent(object[2])
    io.downloads.push(name)
    const bytes = io.bytes.get(name)
    return bytes ? new Response(new Blob([new Uint8Array(bytes)])) : Response.json({ error: 'not_found' }, { status: 404 })
  }
  const table = url.pathname.split('/').at(-1)
  if (table === 'audit_logs' && method === 'POST') {
    const rows = JSON.parse(String(init?.body ?? '[]')) as Row | Row[]
    io.audits.push(...(Array.isArray(rows) ? rows : [rows]))
    return new Response(null, { status: 201 })
  }
  if (table === 'customer_authorization_documents' && method === 'GET') return Response.json(io.documents.filter(row => matches(row, url.searchParams)))
  if (table === 'powers_of_attorney' && method === 'GET') {
    io.poaQueries.push(url.search)
    const rows = io.poas.filter(row => matches(row, url.searchParams))
    return Response.json(rows[0] ?? null, { status: rows[0] ? 200 : 406 })
  }
  throw new Error(`Unexpected synthetic request: ${method} ${url.pathname}`)
}

const call = async (query: string) => {
  const { GET } = await import('@/app/api/admin/customer-documents/[documentId]/route')
  return GET(new NextRequest(`https://ops.example.test/api/admin/customer-documents/${documentId}${query}`), { params: Promise.resolve({ documentId }) })
}
const handout = (purpose: string) => call(`?mode=handout&purpose=${purpose}&channel=email`)
const events = () => io.audits.map(row => [row.action, (row.metadata as Row).outcome])
const validPoa = (overrides: Row = {}): Row => ({ id: poaId, company_id: companyA, customer_id: customerA, status: 'signed',
  accepted_at: '2026-10-01T10:00:00Z', legal_text_version_id: '32000000-0000-4000-8000-0000000000e1', valid_from: '2026-10-01',
  valid_to: '2099-10-01', valid_until: '2099-10-01', expires_at: null, revoked_at: null, evidence_payload: {}, fullmakt_snapshot: {}, ...overrides })

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.tenantRead.mockResolvedValue(undefined)
  io.guard = { userId: 'staff-of-a', companyId: companyA, roles: ['admin'], permissions: ['documents.read', 'customers.read'], isPlatformAdmin: false }
  Object.assign(io, { audits: [], downloads: [], poaQueries: [], bytes: new Map([[path, content]]), poas: [validPoa()] })
  io.documents = [{ id: documentId, company_id: companyA, customer_id: customerA, power_of_attorney_id: poaId, storage_bucket: 'customer-documents',
    file_path: path, file_name: 'fullmakt.pdf', mime_type: 'application/pdf', file_checksum: sha, status: 'active', updated_at: '2026-12-18T09:00:00.000Z' }]
})

describe('handing a copy to a third party', () => {
  it.each(['grid_owner', 'current_supplier', 'authority_request', 'dispute'])('hands out to %s while the fullmakt is valid', async (purpose) => {
    const response = await handout(purpose)
    expect(response.status).toBe(200)
    await response.arrayBuffer()
    expect(events()).toEqual([['customer_document.copy_handout_started', 'started'], ['customer_document.copy_handout_completed', 'completed']])
    expect(io.poaQueries[0]).toContain(`company_id=eq.${companyA}`)
    expect(io.poaQueries[0]).toContain(`customer_id=eq.${customerA}`)
  })

  const invalid: Array<[string, () => void, string]> = [
    ['revoked', () => { io.poas = [validPoa({ status: 'revoked', revoked_at: '2026-11-01T10:00:00Z' })] }, 'revoked'],
    ['expired by status', () => { io.poas = [validPoa({ status: 'expired' })] }, 'expired'],
    ['past its last valid day', () => { io.poas = [validPoa({ valid_to: '2026-01-01', valid_until: '2026-01-01' })] }, 'expired'],
    ['not yet valid', () => { io.poas = [validPoa({ valid_from: '2099-01-01' })] }, 'signed'],
    ['not approved', () => { io.poas = [validPoa({ status: 'pending_verification' })] }, 'awaiting_signature'],
    ['replaced', () => { io.poas = [validPoa({ status: 'replaced' })] }, 'replaced'],
    ['missing on the document', () => { io.documents[0].power_of_attorney_id = null }, 'missing'],
    ['not found', () => { io.poas = [] }, 'missing'],
    ['of another customer', () => { io.poas = [validPoa({ customer_id: '32000000-0000-4000-8000-0000000000a2' })] }, 'missing'],
  ]
  it.each(invalid)('refuses when the fullmakt is %s, sends no bytes and logs the refusal', async (_label, arrange, lifecycle) => {
    arrange()
    const response = await handout('grid_owner')
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'customer_document_handout_poa_not_valid', powerOfAttorneyLifecycle: lifecycle })
    expect(io.downloads).toEqual([])
    expect(events()).toEqual([['customer_document.copy_handout_rejected', 'power_of_attorney_not_valid']])
    expect(io.audits[0]).toMatchObject({ company_id: companyA, actor_user_id: 'staff-of-a',
      metadata: expect.objectContaining({ purpose: 'grid_owner', channel: 'email', handedOut: false, powerOfAttorneyLifecycle: lifecycle }) })
  })

  it('a fullmakt of another company is never read or accepted', async () => {
    io.poas = [validPoa({ company_id: companyB })]
    const response = await handout('current_supplier')
    expect(response.status).toBe(409)
    expect(io.downloads).toEqual([])
  })
})

describe('the customer and internal review are not third parties', () => {
  it.each(['customer_request', 'internal_review'])('%s needs no valid fullmakt', async (purpose) => {
    io.poas = [validPoa({ status: 'revoked', revoked_at: '2026-11-01T10:00:00Z' })]
    const response = await handout(purpose)
    expect(response.status).toBe(200)
    await response.arrayBuffer()
    expect(io.poaQueries).toEqual([])
    expect(events().at(-1)).toEqual(['customer_document.copy_handout_completed', 'completed'])
  })

  it('another company gets neither bytes nor a fullmakt check', async () => {
    io.guard = { ...io.guard!, companyId: companyB, userId: 'staff-of-b' }
    const response = await handout('grid_owner')
    expect(response.status).toBe(403)
    expect(io.downloads).toEqual([])
    expect(io.poaQueries).toEqual([])
  })
})
