// Two-tenant matrix DOC-01 / CON-04: an admin of company B who addresses a
// document row of company A by id gets 403 from the row-level company check
// (real assertCompanyAccessForGuard), and no signed URL or document bytes are
// produced. The same request from an admin of company A succeeds.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  authorizationDocuments: [] as Row[],
  signed: [] as string[],
  guard: null as null | { userId: string; companyId: string; roles: string[]; permissions: string[]; isPlatformAdmin: boolean },
  tenantRead: vi.fn(),
  contractDocument: vi.fn(),
  contractDownload: vi.fn(),
}))

// No customer in this file is protected; that answer comes from the database (ediel-r443-protected-read-mask).
vi.mock('@/lib/customers/protectedIdentity', () => ({
  protectedCustomerAccess: async () => 'none', protectedExportAccess: async () => 'none', isBillingPartner: () => true, customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, protectedCustomerIds: async () => new Set<string>(),
  maskProtectedCustomers: <T>(value: T) => value, RESTRICTED_CUSTOMER_MESSAGE: 'Kunden hanteras av behörig handläggare.',
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: io.guard, response: null }),
}))
vi.mock('@/lib/tenant/scope', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/tenant/scope')>(),
  assertTenantUserCanReadCompany: io.tenantRead,
}))
vi.mock('@/lib/customer-contracts/documents', () => ({
  getCustomerContractDocumentById: io.contractDocument,
  downloadAndVerifyCustomerContractDocument: io.contractDownload,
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

const companyA = '01000000-0000-4000-8000-00000000000a'
const companyB = '01000000-0000-4000-8000-00000000000b'
const customerA = '01000000-0000-4000-8000-0000000000a1'
const documentA = '01000000-0000-4000-8000-0000000000d1'
const contractA = '01000000-0000-4000-8000-0000000000c1'

async function transport(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const method = init?.method ?? 'GET'
  const sign = /^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/.exec(url.pathname)
  if (sign && method === 'POST') {
    io.signed.push(decodeURIComponent(sign[2]))
    return Response.json({ signedURL: `/object/sign/${sign[1]}/${sign[2]}?token=synthetic` })
  }
  if (method !== 'GET' || url.pathname.split('/').at(-1) !== 'customer_authorization_documents') {
    throw new Error(`Unexpected synthetic request: ${method} ${url.pathname}`)
  }
  const rows = io.authorizationDocuments.filter(row => [...url.searchParams].every(([column, expression]) =>
    ['select', 'limit'].includes(column) || (expression.startsWith('eq.') && String(row[column]) === expression.slice(3))))
  return Response.json(rows)
}

function actAsAdminOf(companyId: string, userId = `admin-of-${companyId.slice(-1)}`) {
  io.guard = { userId, companyId, roles: ['admin'], permissions: ['documents.read', 'customers.read'], isPlatformAdmin: false }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.signed = []
  io.tenantRead.mockResolvedValue(undefined)
  io.authorizationDocuments = [{
    id: documentA, company_id: companyA, customer_id: customerA, storage_bucket: 'customer-documents',
    file_path: `companies/${companyA}/customers/${customerA}/authorizations/poa.pdf`, file_name: 'fullmakt.pdf',
  }]
  io.contractDocument.mockResolvedValue({
    id: documentA, company_id: companyA, customer_contract_id: contractA, mime_type: 'application/pdf',
    document_sha256: 'a'.repeat(64),
  })
  io.contractDownload.mockResolvedValue(Buffer.from('%PDF-synthetic-contract-A'))
})

describe('DOC-01 admin customer-documents/[documentId]', () => {
  async function open() {
    const { GET } = await import('@/app/api/admin/customer-documents/[documentId]/route')
    return GET(new NextRequest(`https://ops.example.test/api/admin/customer-documents/${documentA}?mode=download`),
      { params: Promise.resolve({ documentId: documentA }) })
  }

  it('denies an admin of company B the document of company A without signing a URL', async () => {
    actAsAdminOf(companyB)
    const response = await open()
    expect(response.status).toBe(403)
    expect(response.headers.get('location')).toBeNull()
    expect(io.signed).toEqual([])
    expect(io.tenantRead).not.toHaveBeenCalled()
  })

  it('signs the document for an admin of its own company A', async () => {
    actAsAdminOf(companyA)
    const response = await open()
    expect(response.status).toBe(307)
    expect(io.signed).toEqual([`companies/${companyA}/customers/${customerA}/authorizations/poa.pdf`])
    expect(io.tenantRead).toHaveBeenCalledWith('admin-of-a', companyA)
  })
})

describe('CON-04 admin customer-contract-documents/[documentId]', () => {
  async function download() {
    const { GET } = await import('@/app/api/admin/customer-contract-documents/[documentId]/route')
    return GET(new Request(`https://ops.example.test/api/admin/customer-contract-documents/${documentA}`),
      { params: Promise.resolve({ documentId: documentA }) })
  }

  it('denies an admin of company B the contract document of company A before any bytes are read', async () => {
    actAsAdminOf(companyB)
    const response = await download()
    expect(response.status).toBe(403)
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(io.contractDownload).not.toHaveBeenCalled()
  })

  it('returns the verified PDF to an admin of its own company A', async () => {
    actAsAdminOf(companyA)
    const response = await download()
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toBe(`attachment; filename="avtal-${contractA}.pdf"`)
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe('%PDF-synthetic-contract-A')
    expect(io.contractDownload).toHaveBeenCalledOnce()
  })
})
