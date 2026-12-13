// two-tenant matrix: CAS-06, STP-19
// CAS-06: GET /api/v1/staff/cases/[reference]/attachments/[attachmentReference]/file
// for a staff API client of company B. The route handler, findStaffCase and the
// shared downloadSupportAttachment are real; supabaseService is the real
// supabase-js client whose fetch evaluates every PostgREST filter over
// in-memory tables (helpers/twoTenantP3Rest), so the company/customer/case
// predicates the app sends decide what is found. Company A owns a case and an
// attachment, plus a trap attachment row that names company B's customer and
// case. B never gets a byte of A and no storage object of A is downloaded.
// STP-19: GET /api/v1/staff/users and /roles. listStaff and listStaffRoles are
// real; company A's memberships (and A's profiles) never reach B's list.
// Stubbed boundary only: withStaffApi authentication (the authenticated client
// belongs to io.companyId) and the storage download.
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiInputError } from '@/lib/api/strictRequest'
import { publicReference } from '@/lib/integrations/publicReferences'
import { createRestHarness, type RestHarness, type Row } from './helpers/twoTenantP3Rest'

const io = vi.hoisted(() => ({
  companyId: '',
  rest: null as unknown as RestHarness,
  storage: [] as string[],
  files: {} as Record<string, string>,
}))

const id = (n: number) => `3c000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb)
const customerA = id(0xa1), customerB = id(0xb1)
const caseA = id(0xa2), caseB = id(0xb2)
const attachmentA = id(0xa3), attachmentB = id(0xb3), trapA = id(0xa4)
const userA = id(0xa5), userB = id(0xb5)
const actorB = id(0xb6)

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const { restFetch } = await import('./helpers/twoTenantP3Rest')
  const client = createClient('https://synthetic.example.test', 'synthetic-service-key', {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: restFetch(() => io.rest) },
  })
  return { supabaseService: {
    from: client.from.bind(client),
    rpc: client.rpc.bind(client),
    storage: { from: (bucket: string) => ({ download: async (path: string) => {
      io.storage.push(`${bucket}/${path}`)
      const body = io.files[path]
      return body === undefined ? { data: null, error: { statusCode: '404' } } : { data: new Blob([body]), error: null }
    } }) },
  } }
})
vi.mock('@/lib/staff-api/http', () => ({
  staffApiJson: (body: unknown, init: ResponseInit = {}) => Response.json(body, init),
  // Authentication boundary: the authenticated staff API client belongs to io.companyId.
  withStaffApi: async (_request: NextRequest, _options: unknown, handler: (context: Row) => Promise<Response>) => {
    try {
      return await handler({ companyId: io.companyId, actorUserId: actorB, apiClientId: 'synthetic-client', permissions: ['cases.read', 'users.read', 'users.write'], startedAt: Date.now() })
    } catch (error) {
      if (error instanceof ApiInputError) return Response.json({ error: { code: error.code } }, { status: error.status })
      throw error
    }
  },
}))

type FileHandler = (request: NextRequest, context: { params: Promise<{ reference: string; attachmentReference: string }> }) => Promise<Response>
let fileGET: FileHandler
let usersGET: (request: NextRequest) => Promise<Response>
let rolesGET: (request: NextRequest) => Promise<Response>
beforeAll(async () => {
  fileGET = (await import('@/app/api/v1/staff/cases/[reference]/attachments/[attachmentReference]/file/route')).GET as unknown as FileHandler
  usersGET = (await import('@/app/api/v1/staff/users/route')).GET as unknown as typeof usersGET
  rolesGET = (await import('@/app/api/v1/staff/roles/route')).GET as unknown as typeof rolesGET
}, 120_000)

const sha = (text: string) => createHash('sha256').update(text).digest('hex')
function supportCase(caseId: string, companyId: string, customerId: string): Row {
  return { id: caseId, company_id: companyId, customer_id: customerId, status: 'open', priority: 'normal', title: `case ${caseId}`,
    description: 'synthetic', reason_category: 'support', assigned_to: null, source: 'tenant_support_admin', case_type: 'other',
    billing_blocked: false, billing_manual_review: false, cancellation_required: false,
    metadata: { support_case: true, support_public_reference: publicReference('support_case', companyId, caseId) },
    created_at: '2026-12-01T08:00:00Z', updated_at: '2026-12-01T08:00:00Z', resolved_at: null, closed_at: null }
}
function attachment(rowId: string, companyId: string, customerId: string, caseId: string, label: string): Row {
  io.files[`${companyId}/${rowId}.pdf`] = `%PDF ${label}`
  return { id: rowId, company_id: companyId, customer_id: customerId, customer_case_id: caseId,
    public_reference: `support_attachment_${label.replace(/\W/g, '_')}_0000000000000000`.slice(0, 50), file_name: `${label}.pdf`,
    detected_mime_type: 'application/pdf', byte_size: `%PDF ${label}`.length, sha256: sha(`%PDF ${label}`),
    storage_path: `${companyId}/${rowId}.pdf`, visibility: 'internal', uploaded_by_kind: 'staff', scan_status: 'released',
    scan_reason: null, created_at: '2026-12-01T08:00:00Z' }
}
function membership(companyId: string, userId: string, email: string): Row {
  return { id: `m-${userId}`, company_id: companyId, user_id: userId, role_key: 'company_admin', membership_role: 'admin', status: 'active',
    invited_email: email, invited_at: null, accepted_at: '2026-11-01T00:00:00Z', disabled_at: null, created_at: '2026-11-01T00:00:00Z' }
}

beforeEach(() => {
  io.storage = []
  io.files = {}
  io.rest = createRestHarness()
  io.rest.tables = {
    customer_cases: [supportCase(caseA, companyA, customerA), supportCase(caseB, companyB, customerB)],
    customer_case_attachments: [
      attachment(attachmentA, companyA, customerA, caseA, 'company-a-file'),
      attachment(attachmentB, companyB, customerB, caseB, 'company-b-file'),
      // Trap: a company A row that names company B's customer and case.
      attachment(trapA, companyA, customerB, caseB, 'company-a-trap'),
    ],
    company_memberships: [membership(companyA, userA, 'staff.a@example.test'), membership(companyB, userB, 'staff.b@example.test')],
    user_profiles: [
      { id: userA, email: 'staff.a@example.test', full_name: 'Company A Staff' },
      { id: userB, email: 'staff.b@example.test', full_name: 'Company B Staff' },
    ],
  }
  io.companyId = companyB
})
afterEach(() => { expect(io.rest.unsupported).toEqual([]) })

const attachmentRef = (rowId: string) => io.rest.tables.customer_case_attachments.find(row => row.id === rowId)!.public_reference as string
function download(caseCompany: string, caseId: string, attachmentId: string) {
  const reference = publicReference('support_case', caseCompany, caseId) as string
  const attachmentReference = attachmentRef(attachmentId)
  return fileGET(new NextRequest(`https://app.gridex.se/api/v1/staff/cases/${reference}/attachments/${attachmentReference}/file?company_id=${companyA}`),
    { params: Promise.resolve({ reference, attachmentReference }) })
}

describe('CAS-06 staff case attachment file for a company B API client', () => {
  it('returns 404 for company A\'s case and attachment reference and downloads nothing', async () => {
    const response = await download(companyA, caseA, attachmentA)
    expect(response.status).toBe(404)
    const text = await response.text()
    expect(text).toContain('support_case_not_found')
    expect(text).not.toContain('company-a')
    expect(io.storage).toEqual([])
    // The case lookup itself was bound to company B.
    const caseReads = io.rest.calls.filter(call => call.table === 'customer_cases')
    expect(caseReads.length).toBeGreaterThan(0)
    for (const call of caseReads) expect(call.params).toContainEqual(['company_id', `eq.${companyB}`])
  })

  it('returns 404 for company A\'s attachment reference on B\'s own case and downloads nothing', async () => {
    const response = await download(companyB, caseB, attachmentA)
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain('company-a')
    expect(io.storage).toEqual([])
  })

  it('returns 404 for a company A attachment row that names B\'s customer and case (trap)', async () => {
    const response = await download(companyB, caseB, trapA)
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain('company-a-trap')
    expect(io.storage).toEqual([])
    const attachmentReads = io.rest.calls.filter(call => call.table === 'customer_case_attachments')
    expect(attachmentReads).toHaveLength(1)
    expect(attachmentReads[0].params).toContainEqual(['company_id', `eq.${companyB}`])
  })

  it('streams B\'s own attachment on B\'s own case (positive control)', async () => {
    const response = await download(companyB, caseB, attachmentB)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('%PDF company-b-file')
    expect(io.storage).toEqual([`support-case-attachments/${companyB}/${attachmentB}.pdf`])
  })
})

describe('STP-19 staff users and roles lists for a company B API client', () => {
  it('lists only company B memberships to the company B client', async () => {
    const response = await usersGET(new NextRequest('https://app.gridex.se/api/v1/staff/users'))
    expect(response.status).toBe(200)
    const text = await response.text()
    const body = JSON.parse(text) as { data: Array<{ user_id: string; email: string; full_name: string }>; pagination: { total: number } }
    expect(body.data).toEqual([expect.objectContaining({ user_id: userB, email: 'staff.b@example.test', full_name: 'Company B Staff' })])
    expect(body.pagination.total).toBe(1)
    for (const value of [userA, 'staff.a@example.test', 'Company A Staff']) expect(text).not.toContain(value)
    const memberships = io.rest.calls.filter(call => call.table === 'company_memberships')
    expect(memberships).toHaveLength(1)
    expect(memberships[0].params).toContainEqual(['company_id', `eq.${companyB}`])
  })

  it('rejects a hostile company_id parameter instead of honouring it', async () => {
    const response = await usersGET(new NextRequest(`https://app.gridex.se/api/v1/staff/users?company_id=${companyA}`))
    expect(response.status).toBe(422)
    expect(await response.text()).not.toContain('staff.a@example.test')
    expect(io.rest.calls).toEqual([])
  })

  it('lists company A memberships to company A\'s own client (positive control)', async () => {
    io.companyId = companyA
    const response = await usersGET(new NextRequest('https://app.gridex.se/api/v1/staff/users'))
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).toContain('staff.a@example.test')
    expect(text).not.toContain('staff.b@example.test')
  })

  it('serves the role catalogue without reading any tenant row', async () => {
    const response = await rolesGET(new NextRequest('https://app.gridex.se/api/v1/staff/roles'))
    expect(response.status).toBe(200)
    const text = await response.text()
    expect(JSON.parse(text).data.length).toBeGreaterThan(0)
    for (const value of [companyA, userA, 'staff.a@example.test']) expect(text).not.toContain(value)
    expect(io.rest.calls).toEqual([])
  })
})
