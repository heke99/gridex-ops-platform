// finding: OPS-1811-23
// finding: OPS-1811-13
import { renderToReadableStream } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

// Synthetic component controls only: no genuine Auth, database or original scenario receipt.
const ports = vi.hoisted(() => ({
  permissions: ['billing_underlay.read', 'billing_underlay.export'] as string[],
  createFile: vi.fn(),
  canExport: vi.fn(async () => ports.permissions.includes('billing_underlay.export')),
  fileReceipt: vi.fn(),
  fileHistory: vi.fn<() => Promise<unknown[]>>(async () => []),
  rows: vi.fn(),
  fileSelection: vi.fn(),
  providerSelection: vi.fn(async () => ({
    invoice_export_target_system: 'file_export',
    billing_provider_environment: 'test',
    invoice_export_enabled: true,
  })),
  redirect: vi.fn((target: string): never => { throw new Error(`REDIRECT:${target}`) }),
  requireAction: vi.fn(async () => ({ userId: 'actor-delivery', companyId: 'company-delivery' })),
}))
vi.mock('next/navigation', () => ({ redirect: ports.redirect, unstable_rethrow: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/ui/AdminActionsMenu', async () => {
  const React = await import('react')
  return { default: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children) }
})
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentOperationalAction: ports.canExport, canPresentCompanyOperationalAction: ports.canExport }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: ports.requireAction,
  requireAdminPageKeyAccess: vi.fn(async () => ({
    userId: 'actor-delivery', companyId: 'company-delivery', permissions: ports.permissions,
  })),
}))
vi.mock('@/lib/auth/requirePermissionServer', () => ({
  requirePermissionServer: vi.fn(async () => ({ userId: 'actor-delivery', permissions: ports.permissions })),
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: vi.fn(async () => ({ companyId: 'company-delivery' })) }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (name: string, parameters: { p_company_id: string; p_billing_month: string }) => {
      expect(name).toBe('gridex_list_consolidated_invoice_reviews_v1')
      expect(parameters.p_company_id).toBe('company-delivery')
      expect(parameters.p_billing_month).toBe('2026-02')
      return { data: [], error: null }
    },
  },
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn(async () => ({
  auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'actor-delivery', email: 'synthetic@example.invalid' } } })) },
})) }))
vi.mock('@/lib/billing/invoiceReviewData', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/billing/invoiceReviewData')>(),
  listInvoiceReviewRows: ports.rows,
}))
vi.mock('@/app/admin/billing/actions', () => ({
  approveAndSendReadyInvoicesAction: vi.fn(),
  prepareInvoiceDraftsAction: vi.fn(),
  approveConsolidatedInvoiceDraftAction: vi.fn(),
  issueConsolidatedInvoiceAction: vi.fn(),
}))
vi.mock('@/app/admin/billing/group-invoice-files/actions', () => ({ createConsolidatedInvoiceNeutralFileAction: vi.fn() }))
vi.mock('@/lib/billing/invoiceFileExport', () => ({
  createInvoiceFile: ports.createFile,
  isInvoiceFileSelectionItem: vi.fn((item: unknown) =>
    typeof item === 'object' && item !== null && 'itemId' in item),
  isInvoiceFileGroupSelectionItem: vi.fn(() => false),
  previewInvoiceFileSelection: ports.fileSelection,
  previewInvoiceFileGroups: vi.fn(async () => []),
  readFrozenInvoiceFileIntent: vi.fn(async () => null),
  listInvoiceFiles: ports.fileHistory,
  loadInvoiceFilePeriodReconciliation: vi.fn(async () => null),
  loadInvoiceFileReceipt: ports.fileReceipt,
}))
vi.mock('@/lib/billing/providers/registry', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/billing/providers/registry')>(),
  loadTenantInvoiceProviderSelection: ports.providerSelection,
}))

import Page from '@/app/admin/billing/page'

async function renderBillingFeedback(searchParams: Record<string, string>) {
  const stream = await renderToReadableStream(await Page({ searchParams: Promise.resolve({ month: '2026-02', ...searchParams }) }))
  await stream.allReady
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, '')
}


const fileId = '0b3f6c5e-1d2a-4c3b-9e8f-7a6b5c4d3e2f'
const archived = {
  id: fileId, billing_month: '2026-02', environment: 'test', provider: 'file_export', row_count: 2,
  total_inc_vat: 250, rows_sha256: 'a'.repeat(64), created_at: '2026-03-01T10:00:00Z',
  preparation_kind: null, handoff_phase: 'legacy_unverified', handoff_recipient: null, artifact_archive_version: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  ports.permissions = ['billing_underlay.read', 'billing_underlay.export']
  ports.rows.mockResolvedValue([])
  ports.fileSelection.mockResolvedValue([])
  ports.fileHistory.mockResolvedValue([archived])
  ports.fileReceipt.mockResolvedValue(archived)
})

describe('OPS-1811-23 creation feedback is read back before success', () => {
  it('shows the archived receipt only after reading the exact file in the selected company', async () => {
    const html = await renderBillingFeedback({ file: fileId })
    expect(ports.fileReceipt).toHaveBeenCalledWith('company-delivery', fileId)
    expect(html).toContain('Äldre fakturafil')
    expect(html).toContain(`Fil-ID ${fileId}`)
  })

  it('shows a separate failure, not success, when the receipt cannot be read back', async () => {
    ports.fileReceipt.mockRejectedValue(new Error('read_timeout'))
    const html = await renderBillingFeedback({ file: fileId })
    expect(html).toContain('Kvittot kunde inte hämtas just nu.')
    expect(html).not.toMatch(/Äldre fakturafil|Arkiverad fakturafil/)
  })

  it('reports a missing file instead of trusting the URL parameter', async () => {
    ports.fileReceipt.mockResolvedValue(null)
    const html = await renderBillingFeedback({ file: fileId })
    expect(html).toContain('Fakturafilen hittades inte.')
    expect(html).not.toMatch(/Äldre fakturafil|Arkiverad fakturafil/)
  })
})

describe('OPS-1811-13 download links follow the download route rule', () => {
  it('shows a reader the file summary without links that would answer 403', async () => {
    ports.permissions = ['billing_underlay.read']
    const html = await renderBillingFeedback({})
    expect(html).toContain('Tidigare fakturafiler (1)')
    expect(html).toContain('Nedladdning kräver exportbehörighet.')
    expect(html).not.toContain(`/admin/billing/invoice-files/${fileId}`)
  })

  it('a reader never triggers the receipt read for a file link', async () => {
    ports.permissions = ['billing_underlay.read']
    const html = await renderBillingFeedback({ file: fileId })
    expect(ports.fileReceipt).not.toHaveBeenCalled()
    expect(html).not.toContain(`/admin/billing/invoice-files/${fileId}`)
  })

  it('shows the links to a role the route accepts', async () => {
    const html = await renderBillingFeedback({})
    expect(html).toContain(`/admin/billing/invoice-files/${fileId}?format=csv`)
  })
})
