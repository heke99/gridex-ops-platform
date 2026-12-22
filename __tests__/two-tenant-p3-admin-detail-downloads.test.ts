// two-tenant matrix: CAS-07, CAS-08, DOC-04
// An admin of company B addresses company A's support case, case attachment and
// power of attorney by id. The page / route handlers, the support-case reader
// (getCustomerCaseById, readTenantSupportCase), resolveAdminTenantReadScope and
// assertCompanyAccessForGuard are real. supabaseService.from is an in-memory
// Data API holding rows of BOTH companies whose filters are evaluated
// (helpers/twoTenantTableFake), so a dropped company filter returns A's row.
// Stubbed: the session guard (B's or A's admin context), the event / attachment
// list readers and the attachment byte download, the POA PDF archive, and
// presentational components.
// Observed outcomes for the admin of company B:
// - CAS-07 /admin/customer-cases/[caseId]: notFound() (the (id, company B) read
//   finds nothing), no event or attachment list is read.
// - CAS-08 .../attachments/[reference]: 404 "Not found", no bytes downloaded.
// - DOC-04 /api/admin/powers-of-attorney/[id]/document: 404 JSON
//   "Fullmakten hittades inte.", the PDF archive is never built.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { returnedIds, type FakeRead, type Row } from './helpers/twoTenantTableFake'

const id = (n: number) => `3c000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), adminA = id(0xa1), adminB = id(0xb1)
const customerA = id(0xa2), caseA = id(0xa3), poaA = id(0xa4)
const customerB = id(0xb2), caseB = id(0xb3), poaB = id(0xb4)

const io = vi.hoisted(() => ({
  userId: '',
  companyId: '' as string | null,
  reads: [] as FakeRead[],
  tables: {} as Record<string, Row[]>,
  secondary: [] as Array<{ name: string; companyId: string }>,
  archive: vi.fn(),
}))

// No customer in this file is protected; that answer comes from the database (ediel-r443-protected-read-mask).
vi.mock('@/lib/customers/protectedIdentity', () => ({
  protectedCustomerAccess: async () => 'none', protectedExportAccess: async () => 'none', isBillingPartner: () => true, customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, protectedCustomerIds: async () => new Set<string>(),
  maskProtectedCustomers: <T>(value: T) => value, RESTRICTED_CUSTOMER_MESSAGE: 'Kunden hanteras av behörig handläggare.',
}))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  redirect: (path: string) => { throw new Error(`REDIRECT ${path}`) },
  notFound: () => { throw new Error('NOT_FOUND') },
}))
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => React.createElement('span', null, children) }))
vi.mock('@/lib/supabase/service', async () => {
  const { twoTenantFrom } = await import('./helpers/twoTenantTableFake')
  return { supabaseService: { from: twoTenantFrom(() => io.tables, io.reads) } }
})
const guard = () => ({
  userId: io.userId, email: null, companyId: io.companyId, roles: ['company_admin'], isAdmin: true, isPlatformAdmin: false,
  permissions: ['cases.read', 'poa.read', 'documents.read', 'customers.read'],
})
vi.mock('@/lib/admin/guards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/guards')>(),
  requireAdminPageKeyAccess: async () => guard(),
}))
vi.mock('@/lib/admin/apiGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: async () => ({ guard: guard(), response: null }),
}))
vi.mock('@/lib/tenant/scope', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/tenant/scope')>(),
  // Same rule as the real helper (active membership of the company), over the fixture memberships.
  assertTenantUserCanReadCompany: async (userId: string, companyId: string | null) => {
    if (!companyId || !({ [adminA]: companyA, [adminB]: companyB } as Record<string, string>)[userId]?.includes(companyId)) {
      throw new Error('Du saknar behörighet att läsa valt bolag.')
    }
    return companyId
  },
}))
vi.mock('@/lib/admin/actionPresentation', () => ({
  canPresentAdminAction: async () => false, canPresentOperationalAction: async () => false, canPresentAdminLink: () => false,
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => React.createElement('h1', null, title) }))
vi.mock('@/components/admin/support/SupportCaseComposer', () => ({ default: () => null }))
vi.mock('@/app/admin/customer-cases/actions', () => ({
  addInternalNoteAction: vi.fn(), recordPhoneInteractionAction: vi.fn(), replyToCustomerAction: vi.fn(), uploadSupportAttachmentAction: vi.fn(),
}))
vi.mock('@/lib/customer-cases/db', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/customer-cases/db')>(),
  listStaffSupportCaseEventPage: async ({ companyId }: { companyId: string }) => {
    io.secondary.push({ name: 'events', companyId })
    return { items: [], page: { next_cursor: null } }
  },
}))
vi.mock('@/lib/customer-service/supportAttachments', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/customer-service/supportAttachments')>(),
  listSupportAttachmentsPage: async ({ companyId }: { companyId: string }) => {
    io.secondary.push({ name: 'attachments', companyId })
    return { items: [], page: { next_cursor: null, has_more: false } }
  },
  downloadSupportAttachment: async ({ companyId, caseId }: { companyId: string; caseId: string }) => {
    io.secondary.push({ name: 'download', companyId })
    return { row: { file_name: `case-${caseId}.pdf`, detected_mime_type: 'application/pdf' }, bytes: Buffer.from(`%PDF-${caseId}`) }
  },
}))
// AVT-068: the admin document GET is a pure read of the archived original.
vi.mock('@/lib/customers/poaDocuments', () => {
  class PoaAcceptanceIdentityUncertainError extends Error { code = 'poa_acceptance_identity_uncertain' }
  class PoaArchiveChecksumMismatchError extends Error {}
  class PoaEvidenceChangedSinceArchiveError extends Error { code = 'poa_evidence_changed_since_archive' }
  return { readPoaOriginal: io.archive, restorePoaPdfArchive: vi.fn(), PoaAcceptanceIdentityUncertainError, PoaArchiveChecksumMismatchError, PoaEvidenceChangedSinceArchiveError }
})

const supportCase = (caseId: string, companyId: string, customerId: string, title: string) => ({
  id: caseId, company_id: companyId, customer_id: customerId, site_id: null, title, description: `${title} description`,
  status: 'open', priority: 'normal', source: 'tenant_support_web', reason_category: 'other', metadata: {}, created_at: '2026-11-02T08:00:00Z',
})

beforeEach(() => {
  vi.clearAllMocks()
  io.reads.length = 0
  io.secondary.length = 0
  io.tables = {
    customer_cases: [supportCase(caseA, companyA, customerA, 'Synthetic case A'), supportCase(caseB, companyB, customerB, 'Synthetic case B')],
    powers_of_attorney: [
      { id: poaA, company_id: companyA, customer_id: customerA },
      { id: poaB, company_id: companyB, customer_id: customerB },
    ],
  }
  io.archive.mockImplementation(async ({ powerOfAttorneyId }: { powerOfAttorneyId: string }) => ({ status: 'verified', archived: true, evidence: 'current', path: `companies/x/poa/${powerOfAttorneyId}.pdf`, sha256: 'a'.repeat(64), pdf: Buffer.from(`%PDF-${powerOfAttorneyId}`) }))
  vi.stubGlobal('React', React)
})
function actAs(userId: string, companyId: string) { io.userId = userId; io.companyId = companyId }

describe('CAS-07 admin support case detail page with a foreign case id', () => {
  const open = async (caseId: string) => (await import('@/app/admin/customer-cases/[caseId]/page')).default({ params: Promise.resolve({ caseId }) })

  it('shows notFound to the admin of company B for company A\'s case; no case content is read', async () => {
    actAs(adminB, companyB)
    await expect(open(caseA)).rejects.toThrow('NOT_FOUND')
    const caseReads = io.reads.filter(read => read.table === 'customer_cases')
    expect(caseReads).toHaveLength(1)
    expect(caseReads[0].filters).toEqual(expect.arrayContaining([['eq', 'id', caseA], ['eq', 'company_id', companyB]]))
    expect(returnedIds(io.reads)).toEqual([])
    expect(io.secondary).toEqual([])
  })

  it('renders company A\'s case to the admin of company A (positive control)', async () => {
    actAs(adminA, companyA)
    const html = renderToStaticMarkup(await open(caseA))
    expect(html).toContain('Synthetic case A')
    expect(html).not.toContain('Synthetic case B')
    expect(io.secondary).toEqual([{ name: 'events', companyId: companyA }, { name: 'attachments', companyId: companyA }])
  })
})

describe('CAS-08 admin support case attachment download with a foreign case id', () => {
  const download = async (caseId: string) => (await import('@/app/admin/customer-cases/[caseId]/attachments/[reference]/route'))
    .GET(new Request('https://ops.example.test/'), { params: Promise.resolve({ caseId, reference: 'att-1' }) })

  it('returns 404 to the admin of company B for company A\'s case; no bytes are downloaded', async () => {
    actAs(adminB, companyB)
    const response = await download(caseA)
    expect(response.status).toBe(404)
    expect(await response.text()).toBe('Not found')
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(io.reads.find(read => read.table === 'customer_cases')?.filters).toContainEqual(['eq', 'company_id', companyB])
    expect(returnedIds(io.reads)).toEqual([])
    expect(io.secondary).toEqual([])
  })

  it('downloads the attachment of company A\'s case for the admin of company A (positive control)', async () => {
    actAs(adminA, companyA)
    const response = await download(caseA)
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe(`%PDF-${caseA}`)
    expect(io.secondary).toEqual([{ name: 'download', companyId: companyA }])
  })
})

describe('DOC-04 admin power-of-attorney document with a foreign POA id', () => {
  const document = async (poaId: string) => (await import('@/app/api/admin/powers-of-attorney/[powerOfAttorneyId]/document/route'))
    .GET(new NextRequest(`https://ops.example.test/api/admin/powers-of-attorney/${poaId}/document?download=1`), { params: Promise.resolve({ powerOfAttorneyId: poaId }) })

  it('returns 404 to the admin of company B for company A\'s POA; the PDF is never built', async () => {
    actAs(adminB, companyB)
    const response = await document(poaA)
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: 'Fullmakten hittades inte.' })
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(io.reads[0].filters).toEqual([['eq', 'id', poaA], ['eq', 'company_id', companyB]])
    expect(returnedIds(io.reads)).toEqual([])
    expect(io.archive).not.toHaveBeenCalled()
  })

  it('serves company A\'s POA PDF to the admin of company A (positive control)', async () => {
    actAs(adminA, companyA)
    const response = await document(poaA)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toBe(`attachment; filename="fullmakt-${poaA}.pdf"`)
    expect(io.archive).toHaveBeenCalledWith({ companyId: companyA, customerId: customerA, powerOfAttorneyId: poaA })
  })
})
