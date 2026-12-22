// two-tenant matrix: INV-08
// The real admin invoice-file download handler and its real lib reads
// (loadInvoiceFile via tenantSelect, loadInvoiceFileArtifact, the GDPR handoff
// check) run against the filter-evaluating store of
// helpers/twoTenantBillingStore. Only the page guard, the admin's selected
// company scope and the GDPR restriction RPCs (stubbed as "allowed", as in
// helpers/invoiceExportRestrictionStub) are replaced. The artifact RPC models
// gridex_read_invoice_file_artifact_v2: it resolves the file by
// (p_company_id, p_file_id). A tenant B admin working in company B who requests
// tenant A's file id gets 404 and no A bytes; no A row crosses the boundary.
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TwoTenantBillingStore, type RpcHandler } from './helpers/twoTenantBillingStore'

const companyA = '32000000-0000-4000-8000-00000000000a'
const companyB = '32000000-0000-4000-8000-00000000000b'
const adminA = '32000000-0000-4000-8000-0000000000a1'
const adminB = '32000000-0000-4000-8000-0000000000b1'
const fileA = '32000000-0000-4000-8000-0000000000f1'
const SECRET = 'TENANT-A-SECRET'
const bodyA = Buffer.from(JSON.stringify({ format: 'gridex_invoice_file_v1', invoices: [{ invoice_number: `${SECRET}-1` }] }))

const io = vi.hoisted(() => ({
  userId: '',
  selected: null as string | null,
  store: null as unknown as TwoTenantBillingStore,
}))

// Skyddad kund prövas i ediel-r443-protected-billing-partner.test.ts.
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<typeof import('@/lib/customers/protectedIdentity')>(),
  protectedExportAccess: async () => 'none', customerFileAccess: async () => 'none', logProtectedExportHandover: async () => undefined }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/gdpr/invoiceExportRestriction', async () => (await import('./helpers/invoiceExportRestrictionStub')).noInvoiceExportRestrictions())
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => ({ userId: io.userId, permissions: ['billing_underlay.export'], roles: ['admin'], isPlatformAdmin: false }),
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: io.selected }) }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => io.store.client().from(table),
    rpc: (name: string, args: Record<string, unknown>) => io.store.client().rpc(name, args),
  },
}))

const rpc: RpcHandler = (name, args, store) => {
  if (name !== 'gridex_read_invoice_file_artifact_v2') throw new Error(`Unexpected rpc ${name}`)
  const file = store.rows('invoice_export_files').find(row => row.company_id === args.p_company_id && row.id === args.p_file_id)
  if (!file) return { data: null, error: { code: 'P0002', message: 'invoice_file_not_found' } }
  return { data: {
    format: 'json', fileName: `fakturor-2026-11-${fileA.slice(0, 8)}.json`, contentType: 'application/json; charset=utf-8',
    rendererVersion: 'v1', byteLength: bodyA.length, bodyBase64: bodyA.toString('base64'),
    sha256: createHash('sha256').update(bodyA).digest('hex'),
  }, error: null }
}

beforeEach(() => {
  io.store = new TwoTenantBillingStore({
    invoice_export_files: [{
      id: fileA, company_id: companyA, billing_month: '2026-11', environment: 'test', provider: 'file_export', row_count: 1,
      total_inc_vat: 125, rows: [{ invoice_number: `${SECRET}-1` }], rows_sha256: 'a'.repeat(64), created_at: '2026-12-01T08:00:00Z',
      preparation_kind: null, handoff_phase: null, handoff_recipient: null,
    }],
  }, rpc)
})

async function download(userId: string, selected: string | null) {
  io.userId = userId
  io.selected = selected
  const { GET } = await import('@/app/admin/billing/invoice-files/[id]/route')
  const { NextRequest } = await import('next/server')
  return GET(new NextRequest(`https://ops.example.test/admin/billing/invoice-files/${fileA}?format=json`), { params: Promise.resolve({ id: fileA }) })
}

describe('INV-08 admin billing/invoice-files/[id]', () => {
  it('tenant B admin working in company B gets 404 for a tenant A file id, no bytes and no A row', async () => {
    const response = await download(adminB, companyB)
    expect(response.status).toBe(404)
    expect(response.headers.get('content-disposition')).toBeNull()
    expect(await response.text()).not.toContain(SECRET)
    expect(io.store.exposedCompanies()).not.toContain(companyA)
    expect(io.store.rpcCalls).toEqual([])
  })

  it('returns 403 before any read when no company is selected', async () => {
    const response = await download(adminB, null)
    expect(response.status).toBe(403)
    expect(io.store.exposed).toEqual([])
    expect(io.store.rpcCalls).toEqual([])
  })

  it('returns the frozen A bytes to a tenant A admin (positive control)', async () => {
    const response = await download(adminA, companyA)
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bodyA)
    expect(io.store.rpcCalls).toEqual([{ name: 'gridex_read_invoice_file_artifact_v2', args: { p_company_id: companyA, p_file_id: fileA, p_format: 'json' } }])
  })
})
