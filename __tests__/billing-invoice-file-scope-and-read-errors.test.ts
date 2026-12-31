// OPS-1711-38, OPS-1711-39: the company-wide invoice file is offered only in the month overview with its
// scope spelled out, and read failures for file candidates and file history are shown, never as zero/empty.
import { renderToReadableStream } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

// Synthetic component controls only: no genuine Auth, database or original scenario receipt.
const ports = vi.hoisted(() => ({
  createFile: vi.fn(),
  canExport: vi.fn(async () => true),
  fileReceipt: vi.fn(),
  fileHistory: vi.fn<() => Promise<unknown[]>>(async () => []),
  rows: vi.fn(),
  actorCase: vi.fn<(companyId: string) => Promise<{ title: string; message: string } | null>>(async () => null),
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
vi.mock('@/components/admin/ui/AdminActionsMenu', () => ({ default: () => null }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentOperationalAction: ports.canExport, canPresentCompanyOperationalAction: ports.canExport }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: ports.requireAction,
  requireAdminPageKeyAccess: vi.fn(async () => ({
    userId: 'actor-delivery', companyId: 'company-delivery',
    permissions: ['billing_underlay.read', 'billing_underlay.export'],
  })),
}))
vi.mock('@/lib/auth/requirePermissionServer', () => ({
  requirePermissionServer: vi.fn(async () => ({ userId: 'actor-delivery', permissions: ['billing_underlay.read', 'billing_underlay.export'] })),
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
vi.mock('@/lib/billing/monthlyBillingActorCase', () => ({ readMonthlyBillingActorCase: ports.actorCase }))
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

import { readSignedInvoiceFileIntent } from '@/lib/billing/invoiceFileIntentToken'
import Page from '@/app/admin/billing/page'
import type { InvoiceReviewRow } from '@/lib/billing/invoiceReviewData'

async function renderBillingFeedback(searchParams: Record<string, string>) {
  const stream = await renderToReadableStream(await Page({ searchParams: Promise.resolve({ month: '2026-02', ...searchParams }) }))
  await stream.allReady
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, '')
}

function reviewRow(customerId: string, underlayId: string): InvoiceReviewRow {
  return {
    underlayId, customerId, customerName: `Kund ${customerId}`,
    customerNumber: null, customerInvoiceId: null, invoiceExportItemId: null, billingMonth: '2026-02',
    status: 'approved', statusLabel: 'Godkänd',
    hasApprovedCalculation: true, blocker: null, periodStart: null, periodEnd: null,
    totalKwh: 12, amountIncVat: 125, priceArea: 'SE3', contractType: 'fixed', contractName: null,
  }
}
const item = (n: number) => ({ itemId: `item-${n}`, invoiceId: `invoice-${n}` })

describe('OPS-1711-38 invoice file scope in a customer-filtered view', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ports.rows.mockResolvedValue([reviewRow('customer-a', 'underlay-a'), reviewRow('customer-b', 'underlay-b')])
    ports.fileSelection.mockResolvedValue([item(1), item(2)])
    ports.fileHistory.mockResolvedValue([])
  })

  it.each([999, 1000, 1001, 2001])('delar %i fakturor i stabil ordning med egen nyckel per del', async count => {
    const items = Array.from({ length: count }, (_, n) => item(n + 1)).reverse()
    ports.fileSelection.mockResolvedValue(items)
    const html = await renderBillingFeedback({})
    const keys = [...html.matchAll(/name="export_receipt_v2" value="([^"]+)"/g)].map(match => match[1])
    const parts = [...html.matchAll(/name="export_intent_v2" value="([^"]+)"/g)].map(match => readSignedInvoiceFileIntent(match[1]))
    expect(parts).toHaveLength(Math.ceil(count / 1000))
    expect(new Set(keys).size).toBe(parts.length)
    expect(parts.map(part => part.intentId)).toEqual(keys)
    expect(parts.map(part => part.scope.selection.length)).toEqual(parts.map((_, i) => Math.min(1000,count-i*1000)))
    expect(parts.flatMap(part => part.scope.selection.map(row => row.itemId))).toEqual(items.map(row => row.itemId).sort())
    if (parts.length > 1) expect(html).toContain('Skapa fil 1 av ' + parts.length)
    expect(ports.createFile).not.toHaveBeenCalled()
  })

  it('does not offer the company month file from a customer-filtered view and links to the month overview', async () => {
    const html = await renderBillingFeedback({ customer: 'customer-a' })
    expect(html).not.toContain('name="export_intent_v2"')
    expect(ports.fileSelection).not.toHaveBeenCalled()
    expect(html).toContain('Fakturafilen gäller hela bolagets månad, inte bara vald kund.')
    expect(html).toContain('href="/admin/billing?month=2026-02#invoice-file-heading"')
  })

  it('shows month, environment, recipient and count next to the file action in the month overview', async () => {
    const html = await renderBillingFeedback({})
    expect(html).toContain('name="export_intent_v2"')
    expect(html).toContain('Omfattar bolagets alla valda fakturor för 2026-02 · miljö: test · mottagare: fakturaleverantör · 2 underlag')
  })
})

describe('OPS-1711-39 invoice file read failures', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ports.rows.mockResolvedValue([])
    ports.fileSelection.mockResolvedValue([])
    ports.fileHistory.mockResolvedValue([])
  })

  it('reports a failed file history read separately with a retry link', async () => {
    ports.fileHistory.mockRejectedValueOnce(new Error('synthetic history failure'))
    ports.fileSelection.mockResolvedValue([item(1)])
    const html = await renderBillingFeedback({})
    expect(html).toContain('Tidigare fakturafiler kunde inte läsas.')
    expect(html).toContain('href="/admin/billing?month=2026-02"')
    expect(html).toContain('(1 valda)')
  })

  it('disables file creation when the candidate read fails while still showing the history', async () => {
    ports.fileSelection.mockRejectedValueOnce(new Error('synthetic selection failure'))
    ports.fileHistory.mockResolvedValue([{ id: 'file-1', billing_month: '2026-01', row_count: 3, total_inc_vat: 10, created_at: '2026-02-01T00:00:00Z', environment: 'test', artifact_archive_version: 2, provider: 'file_export', preparation_kind: null }])
    const html = await renderBillingFeedback({})
    expect(html).not.toContain('name="export_intent_v2"')
    expect(html).toContain('Godkända fakturor kunde inte hämtas just nu.')
    expect(html).toContain('Tidigare fakturafiler (1)')
    expect(html).not.toContain('Tidigare fakturafiler kunde inte läsas.')
  })

  it('shows zero only when the candidate read succeeded', async () => {
    const html = await renderBillingFeedback({})
    expect(html).toContain('(0 valda)')
    expect(html).not.toContain('Tidigare fakturafiler kunde inte läsas.')
    expect(html).not.toContain('Godkända fakturor kunde inte hämtas just nu.')
  })
})

describe('ärendet när månadskörningen nekas', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ports.rows.mockResolvedValue([])
    ports.fileSelection.mockResolvedValue([])
    ports.fileHistory.mockResolvedValue([])
  })

  it('visar det valda bolagets ärende, inget när det saknas och säger till när det inte kunde läsas', async () => {
    ports.actorCase.mockResolvedValueOnce({ title: 'Månadskörningen stoppades', message: 'Be plattformsadministratören.' })
    const open = await renderBillingFeedback({})
    expect(ports.actorCase).toHaveBeenCalledWith('company-delivery')
    expect(open).toContain('<h2 class="font-semibold">Månadskörningen stoppades</h2><p class="mt-1">Be plattformsadministratören.</p>')
    expect(await renderBillingFeedback({})).not.toMatch(/Månadskörningen stoppades|öppet ärende/)
    ports.actorCase.mockRejectedValueOnce(new Error('test internal details'))
    const failed = await renderBillingFeedback({})
    expect(failed).toContain('Det gick inte att kontrollera om månadskörningen har ett öppet ärende.')
    expect(failed).not.toContain('test internal details')
  })
})

it('tidigare fakturafiler syns även när bolaget inte längre skapar filer', async () => {
  vi.clearAllMocks()
  ports.rows.mockResolvedValue([])
  const file = { id: 'file-1', billing_month: '2026-01', row_count: 3, total_inc_vat: 10, created_at: '2026-02-01T00:00:00Z', environment: 'test', artifact_archive_version: 2, provider: 'file_export' }
  ports.fileHistory.mockResolvedValue([file] as never)
  ports.providerSelection.mockResolvedValueOnce(null as never)
  const html = await renderBillingFeedback({})
  expect(html).toContain('Tidigare fakturafiler (1)')
  expect(html).toContain('Bolaget skapar inte längre fakturafiler.')
  expect(html).not.toContain('name="export_intent_v2"')
  expect(html).not.toContain('Aktivera utskick under')
  ports.fileHistory.mockResolvedValue([])
  ports.providerSelection.mockResolvedValueOnce(null as never)
  expect(await renderBillingFeedback({})).not.toContain('id="invoice-file-heading"')
})
