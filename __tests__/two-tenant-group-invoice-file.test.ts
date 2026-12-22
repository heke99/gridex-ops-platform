// Two-tenant matrix INV-09: the admin consolidated-invoice file download binds
// the native read to the admin's selected company. The fake RPC below follows
// gridex_read_consolidated_invoice_neutral_file_v1 (20261123205800): 42501 when
// the actor lacks billing_underlay.export in p_company_id, otherwise the row is
// looked up by (company_id, file_id). A company-B admin never receives A's file.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '@/app/admin/billing/group-invoice-files/[id]/route'

// Skyddad kund prövas i ediel-r443-protected-billing-partner.test.ts.
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<typeof import('@/lib/customers/protectedIdentity')>(),
  protectedExportAccess: async () => 'none', customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, logProtectedExportHandover: async () => undefined }))
vi.mock('@/lib/gdpr/invoiceExportRestriction', async () => (await import('./helpers/invoiceExportRestrictionStub')).noInvoiceExportRestrictions())

const companyA = '09000000-0000-4000-8000-00000000000a'
const companyB = '09000000-0000-4000-8000-00000000000b'
const adminA = '09000000-0000-4000-8000-0000000000a1'
const adminB = '09000000-0000-4000-8000-0000000000b1'
const fileA = '09000000-0000-4000-8000-0000000000f1'
const invoiceA = '09000000-0000-4000-8000-0000000000e1'
const bodyA = Buffer.from(JSON.stringify({ format: 'gridex_customer_group_invoice_v1', invoiceNumber: 'COMPANY-A-1' }))

const backend = vi.hoisted(() => ({
  actor: { userId: '', permissions: ['billing_underlay.export'] },
  selected: null as string | null,
  calls: [] as Array<Record<string, string>>,
  exportPermissions: new Set<string>(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: async () => backend.actor }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: backend.selected }) }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:1', 'synthetic-test-key', {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: nativeRead },
    }),
  }
})

async function nativeRead(input: RequestInfo | URL, init?: RequestInit) {
  if (!String(input).endsWith('/rpc/gridex_read_consolidated_invoice_neutral_file_v1')) throw new Error(`Unexpected ${input}`)
  const args = JSON.parse(String(init?.body)) as Record<string, string>
  backend.calls.push(args)
  if (!backend.exportPermissions.has(`${args.p_actor_user_id}:${args.p_company_id}`)) {
    return Response.json({ code: '42501', message: 'invoice_group_file_forbidden' }, { status: 403 })
  }
  if (args.p_company_id !== companyA || args.p_file_id !== fileA) return Response.json(null)
  return Response.json({
    fileId: fileA, invoiceId: invoiceA, bodyBase64: bodyA.toString('base64'),
    sha256: createHash('sha256').update(bodyA).digest('hex'),
  })
}

function actAs(userId: string, selectedCompany: string | null) {
  backend.actor = { userId, permissions: ['billing_underlay.export'] }
  backend.selected = selectedCompany
}

const download = () => GET(new Request(`http://localhost/admin/billing/group-invoice-files/${fileA}`), {
  params: Promise.resolve({ id: fileA }),
})

beforeEach(() => {
  backend.calls = []
  backend.exportPermissions = new Set([`${adminA}:${companyA}`, `${adminB}:${companyB}`])
})

describe('INV-09 admin group-invoice-files/[id]', () => {
  it('does not disclose a company-A file to a company-B admin working in company B', async () => {
    actAs(adminB, companyB)
    const response = await download()
    expect(response.status).toBe(404)
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(await response.text()).not.toContain('COMPANY-A-1')
    expect(backend.calls).toEqual([{ p_company_id: companyB, p_file_id: fileA, p_actor_user_id: adminB }])
  })

  it('returns 403 when a company-B admin selects company A without export permission there', async () => {
    actAs(adminB, companyA)
    const response = await download()
    expect(response.status).toBe(403)
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(await response.text()).toBe('Saknar filbehörighet.')
    expect(backend.calls).toEqual([{ p_company_id: companyA, p_file_id: fileA, p_actor_user_id: adminB }])
  })

  it('returns 403 before the native read when no company is selected', async () => {
    actAs(adminB, null)
    expect((await download()).status).toBe(403)
    expect(backend.calls).toEqual([])
  })

  it('returns the original bytes to a company-A admin', async () => {
    actAs(adminA, companyA)
    const response = await download()
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bodyA)
    expect(backend.calls).toEqual([{ p_company_id: companyA, p_file_id: fileA, p_actor_user_id: adminA }])
  })
})
