// LEGACY-EXPORT-AUTHORITY: export file download requires billing_underlay.export
// and an explicitly selected company that owns the export run.
import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'

// Skyddad kund prövas i ediel-r443-protected-billing-partner.test.ts.
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<typeof import('@/lib/customers/protectedIdentity')>(),
  protectedExportAccess: async () => 'none', customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, logProtectedExportHandover: async () => undefined }))
vi.mock('server-only', () => ({}))

const io = vi.hoisted(() => ({
  platform: false,
  companyId: 'company-A' as string | null,
  permissions: ['billing_underlay.read', 'billing_underlay.export'] as string[],
  reads: [] as Array<{ table: string; filters: Array<[string, unknown]> }>,
  rows: {
    billing_export_runs: [{ id: 'run-A', company_id: 'company-A', export_type: 'csv', status: 'completed', rows_total: 1 }],
    billing_export_run_items: [{ id: 'item-A', billing_export_run_id: 'run-A', company_id: 'company-A' }],
  } as Record<string, Array<Record<string, unknown>>>,
}))

vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => ({
    userId: 'operator', email: 'operator@example.invalid', roles: [], isAdmin: true,
    isPlatformAdmin: io.platform, companyId: io.companyId, permissions: io.permissions,
  }),
  isPlatformAdminContext: (admin: { isPlatformAdmin?: boolean }) => admin.isPlatformAdmin === true,
}))
vi.mock('@/lib/tenant/scope', () => ({
  getOperationalCompanyScope: async () => ({ companyId: io.companyId, companyName: null }),
  TenantCompanyRequiredError: class extends Error {},
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const read = { table, filters: [] as Array<[string, unknown]> }
      io.reads.push(read)
      const rows = () => (io.rows[table] ?? []).filter(row => read.filters.every(([k, v]) => row[k] === v))
      const query = {
        select: () => query,
        eq: (k: string, v: unknown) => { read.filters.push([k, v]); return query },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        // OPS-1711-15: items are read page by page in stable order.
        order: () => query,
        range: async (from: number, to: number) => ({ data: rows().slice(from, to + 1), error: null }),
      }
      return query
    },
  },
}))
vi.mock('@/lib/billing/exportCenter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/billing/exportCenter')>()
  return {
    ...actual,
    buildBillingExportFile: () => ({ body: 'csv-body', contentType: 'text/csv', fileName: 'export.csv' }),
  }
})

const download = async (id = 'run-A') => {
  const { GET } = await import('@/app/admin/billing/export-center/[id]/download/route')
  return GET(new NextRequest('http://localhost/download?format=csv'), { params: Promise.resolve({ id }) })
}

beforeEach(() => {
  io.platform = false
  io.companyId = 'company-A'
  io.permissions = ['billing_underlay.read', 'billing_underlay.export']
  io.reads = []
})

it('downloads the selected company export with export permission', async () => {
  const response = await download()
  expect(response.status).toBe(200)
  expect(await response.text()).toBe('csv-body')
  expect(io.reads.find(r => r.table === 'billing_export_runs')?.filters).toContainEqual(['company_id', 'company-A'])
})

it('lets a platform admin download only within the explicitly selected company', async () => {
  io.platform = true
  const response = await download()
  expect(response.status).toBe(200)
  expect(io.reads.find(r => r.table === 'billing_export_runs')?.filters).toContainEqual(['company_id', 'company-A'])
})

it('refuses read-only billing access before loading a file', async () => {
  io.permissions = ['billing_underlay.read']
  const response = await download()
  expect(response.status).toBe(403)
  expect(io.reads).toEqual([])
})

it('refuses a platform admin without a selected company before loading a file', async () => {
  io.platform = true
  io.companyId = null
  const response = await download()
  expect(response.status).toBe(403)
  expect(io.reads).toEqual([])
})

it('refuses a tenant user without a selected company before loading a file', async () => {
  io.companyId = null
  const response = await download()
  expect(response.status).toBe(403)
  expect(io.reads).toEqual([])
})

it('does not serve another company export run', async () => {
  for (const platform of [false, true]) {
    io.platform = platform
    io.companyId = 'company-B'
    const response = await download()
    expect(response.status).toBe(404)
  }
})
