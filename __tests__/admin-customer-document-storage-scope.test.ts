// Tenant isolation: the admin authorization-document link signs only objects in
// the document company's own customer-documents space. storage_bucket and
// file_path are tenant-writable columns (RLS write guard = own company), so a
// row in company A must not steer the service-role signer to company B's file.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  documents: [] as Row[],
  customers: [] as Row[],
  signed: [] as Array<{ bucket: string; path: string }>,
  access: vi.fn(),
  assertCompany: vi.fn(),
}))

// No customer in this file is protected; that answer comes from the database (ediel-r443-protected-read-mask).
vi.mock('@/lib/customers/protectedIdentity', () => ({
  protectedCustomerAccess: async () => 'none', protectedExportAccess: async () => 'none', isBillingPartner: () => true, customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, protectedCustomerIds: async () => new Set<string>(),
  maskProtectedCustomers: <T>(value: T) => value, RESTRICTED_CUSTOMER_MESSAGE: 'Kunden hanteras av behörig handläggare.',
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', async original => ({
  ...await original<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: io.access,
}))
vi.mock('@/lib/tenant/entityGuards', () => ({ assertCompanyAccessForGuard: io.assertCompany }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://synthetic.example.test', 'synthetic-unit-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: transport },
    }),
  }
})

const companyA = '20000000-0000-4000-8000-00000000000a'
const companyB = '20000000-0000-4000-8000-00000000000b'
const customerA = '20000000-0000-4000-8000-0000000000a1'
const mergedCustomerA = '20000000-0000-4000-8000-0000000000a2'
const customerB = '20000000-0000-4000-8000-0000000000b1'
const documentId = '20000000-0000-4000-8000-0000000000d1'

async function transport(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const method = init?.method ?? 'GET'
  const sign = /^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/.exec(url.pathname)
  if (sign && method === 'POST') {
    io.signed.push({ bucket: sign[1], path: decodeURIComponent(sign[2]) })
    return Response.json({ signedURL: `/object/sign/${sign[1]}/${sign[2]}?token=synthetic` })
  }
  const table = url.pathname.split('/').at(-1)
  const source = table === 'customer_authorization_documents' ? io.documents : table === 'customers' ? io.customers : null
  if (method !== 'GET' || !source) throw new Error(`Unexpected synthetic request: ${method} ${url.pathname}`)
  const rows = source.filter(row => [...url.searchParams].every(([column, expression]) =>
    ['select', 'limit'].includes(column) || (expression.startsWith('eq.') && String(row[column]) === expression.slice(3))))
  return Response.json(rows.slice(0, Number(url.searchParams.get('limit') ?? rows.length)))
}

function document(patch: Row = {}): Row {
  return { id: documentId, company_id: companyA, customer_id: customerA, storage_bucket: 'customer-documents',
    file_path: `companies/${companyA}/customers/${customerA}/authorizations/poa.pdf`, file_name: 'fullmakt.pdf', ...patch }
}

async function get() {
  const { GET } = await import('@/app/api/admin/customer-documents/[documentId]/route')
  return GET(new NextRequest(`https://ops.example.test/api/admin/customer-documents/${documentId}`),
    { params: Promise.resolve({ documentId }) })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.access.mockResolvedValue({ guard: { userId: 'staff-a', companyId: companyA, permissions: ['documents.read'] } })
  io.assertCompany.mockResolvedValue(companyA)
  io.customers = [
    { id: customerA, company_id: companyA },
    { id: mergedCustomerA, company_id: companyA },
    { id: customerB, company_id: companyB },
  ]
  io.signed = []
})

describe('admin customer document storage scope', () => {
  it.each([
    ['canonical company path', `companies/${companyA}/customers/${customerA}/authorizations/poa.pdf`],
    ['legacy customer-root path', `${customerA}/customer/power_of_attorney/2026-01-01_poa.pdf`],
    ['legacy path of a merged customer in the same company', `${mergedCustomerA}/customer/power_of_attorney/2026-01-01_poa.pdf`],
    ['partner API upload of the same company', `partner-api/${companyA}/30000000-0000-4000-8000-000000000001.pdf`],
  ])('signs the %s', async (_label, path) => {
    io.documents = [document({ file_path: path })]
    const response = await get()
    expect(response.status).toBe(307)
    expect(io.signed).toEqual([{ bucket: 'customer-documents', path }])
    expect(io.assertCompany).toHaveBeenCalledWith(companyA, expect.anything())
  })

  it('defaults a missing bucket to the customer-documents space', async () => {
    io.documents = [document({ storage_bucket: null })]
    expect((await get()).status).toBe(307)
    expect(io.signed).toEqual([{ bucket: 'customer-documents', path: `companies/${companyA}/customers/${customerA}/authorizations/poa.pdf` }])
  })

  it.each([
    ['another company canonical path', 'customer-documents', `companies/${companyB}/customers/${customerB}/authorizations/poa.pdf`],
    ['another company legacy customer-root path', 'customer-documents', `${customerB}/customer/power_of_attorney/poa.pdf`],
    ['another company partner upload', 'customer-documents', `partner-api/${companyB}/30000000-0000-4000-8000-000000000001.pdf`],
    ['a traversal out of the own prefix', 'customer-documents', `companies/${companyA}/../${companyB}/customers/${customerB}/poa.pdf`],
    ['an unscoped bucket-root object', 'customer-documents', 'poa.pdf'],
    ['a foreign bucket', 'billing-exports', `companies/${companyA}/invoices/30000000-0000-4000-8000-000000000001.pdf`],
    ['the Ediel transport bucket', 'ediel-files', `companies/${companyA}/raw.edi`],
  ])('refuses %s without signing', async (_label, bucket, path) => {
    io.documents = [document({ storage_bucket: bucket, file_path: path })]
    const response = await get()
    expect(response.status).toBe(404)
    expect(JSON.stringify(await response.json())).not.toContain(path)
    expect(io.signed).toEqual([])
  })
})
