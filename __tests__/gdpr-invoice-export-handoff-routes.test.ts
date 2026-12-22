// finding: GDPR-RESTRICT-08 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// Överlämningsvägarna under begränsning (art. 18): nedladdning av fakturafil,
// den utfärdade samlingsfakturans egen fil och exportcentrets fil. En fil med
// begränsade uppgifter lämnas aldrig ut; en ej överlämnad fil stoppas och byggs
// om, en samlingsfaktura hålls hel och exportcentret utelämnar begränsade rader
// och hela samlingsfakturor med sådana rader. Kontrollfel ger ingen fil.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  handoff: vi.fn(),
  loadInvoiceFile: vi.fn(),
  rpc: vi.fn(),
  getRun: vi.fn(),
  tenantRows: [] as Array<{ id: string }>,
  tenantFilters: [] as unknown[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => ({ userId: '37000000-0000-4000-8000-000000000002', permissions: ['billing_underlay.export'],
    isPlatformAdmin: false, companyId: '37000000-0000-4000-8000-000000000001' }),
}))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminSelectedCompanyReadScope: async () => ({ companyId: '37000000-0000-4000-8000-000000000001' }),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (companyId: string, table: string) => {
    const chain = {
      in(column: string, values: unknown[]) { io.tenantFilters.push({ companyId, table, column, values }); return chain },
      then(resolve: (value: unknown) => unknown) { return Promise.resolve({ data: io.tenantRows, error: null }).then(resolve) },
    }
    return chain
  },
}))
// Skyddad kund prövas i ediel-r443-protected-billing-partner.test.ts.
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<typeof import('@/lib/customers/protectedIdentity')>(),
  protectedExportAccess: async () => 'none', customerFileAccess: async () => 'none', logProtectedExportHandover: async () => undefined }))
vi.mock('@/lib/billing/invoiceFileRestriction', () => ({ checkInvoiceFileBeforeHandoff: io.handoff }))
vi.mock('@/lib/billing/invoiceFileArtifactRead', async (original) => ({
  ...await original<typeof import('@/lib/billing/invoiceFileArtifactRead')>(),
  loadInvoiceFileArtifact: async () => ({ fileName: 'f.csv', contentType: 'text/csv; charset=utf-8', body: 'a;b' }),
}))
vi.mock('@/lib/billing/invoiceFileExport', async (original) => ({
  ...await original<typeof import('@/lib/billing/invoiceFileExport')>(),
  loadInvoiceFile: io.loadInvoiceFile,
}))
vi.mock('@/lib/billing/exportCenter', async (original) => ({
  ...await original<typeof import('@/lib/billing/exportCenter')>(),
  getBillingExportRunWithItems: io.getRun,
}))

const company = '37000000-0000-4000-8000-000000000001'
const actor = '37000000-0000-4000-8000-000000000002'
const fileId = '37000000-0000-4000-8000-000000000003'
const rebuiltId = '37000000-0000-4000-8000-000000000004'

beforeEach(() => {
  io.handoff.mockReset()
  io.rpc.mockReset()
  io.getRun.mockReset()
  io.tenantRows = []
  io.tenantFilters = []
  io.loadInvoiceFile.mockReset().mockResolvedValue({ id: fileId, provider: 'file_export', billing_month: '2026-11', rows: [],
    rows_sha256: 'a'.repeat(64), created_at: '2026-11-30T10:00:00Z', row_count: 1 })
})

describe('GDPR-RESTRICT-08: nedladdning av fakturafil', () => {
  const download = async () => {
    const { GET } = await import('@/app/admin/billing/invoice-files/[id]/route')
    return GET(new NextRequest(`http://localhost/admin/billing/invoice-files/${fileId}?format=csv`), { params: Promise.resolve({ id: fileId }) })
  }

  it('kontrolleras omedelbart före överlämningen och lämnas ut när inget är begränsat', async () => {
    io.handoff.mockResolvedValue({ kind: 'allowed' })
    const response = await download()
    expect(response.status).toBe(200)
    expect(io.handoff).toHaveBeenCalledExactlyOnceWith({ companyId: company, fileId, actorUserId: actor })
  })

  it('en stoppad fil lämnas inte ut; användaren leds till den ombyggda filen', async () => {
    io.handoff.mockResolvedValue({ kind: 'stopped', billingMonth: '2026-11', heldForReview: 1, corrected: 0, rebuiltFileId: rebuiltId })
    const response = await download()
    expect(response.status).toBe(303)
    const target = new URL(response.headers.get('location') ?? '')
    expect(target.pathname).toBe('/admin/billing')
    expect(Object.fromEntries(target.searchParams)).toEqual({ month: '2026-11', file_stopped: fileId, held: '1', file: rebuiltId })
    expect(response.headers.get('content-disposition')).toBeNull()
  })

  it('fakturor med rättade mätvärden räknas för sig när filen stoppas', async () => {
    io.handoff.mockResolvedValue({ kind: 'stopped', billingMonth: '2026-11', heldForReview: 0, corrected: 2, rebuiltFileId: null })
    const target = new URL((await download()).headers.get('location') ?? '')
    expect(Object.fromEntries(target.searchParams)).toEqual({ month: '2026-11', file_stopped: fileId, corrected: '2' })
  })

  it('en redan överlämnad fil med begränsade uppgifter lämnas inte ut igen', async () => {
    io.handoff.mockResolvedValue({ kind: 'restricted_after_handoff', restricted: 1 })
    const response = await download()
    expect(response.status).toBe(409)
    expect(await response.text()).toContain('inga fakturor skickas om')
    expect(response.headers.get('content-disposition')).toBeNull()
  })

  it('om kontrollen inte kan göras lämnas filen inte ut', async () => {
    io.handoff.mockRejectedValue(new Error('invoice_export_restriction_check_failed'))
    const response = await download()
    expect(response.status).toBe(503)
    expect(response.headers.get('content-disposition')).toBeNull()
  })
})

describe('GDPR-RESTRICT-08: samlingsfakturans egen fil', () => {
  type HoldResult = { data: unknown; error: unknown }
  let holdResult: HoldResult = { data: null, error: null }
  const setHold = (result: HoldResult) => { holdResult = result }
  const groupInvoice = '37000000-0000-4000-8000-000000000005'
  const body = Buffer.from(JSON.stringify({ format: 'gridex_customer_group_invoice_v1' }))
  const read = async () => {
    const { createHash } = await import('node:crypto')
    io.rpc.mockImplementation(async (name: string) => name === 'gridex_read_consolidated_invoice_neutral_file_v1'
      ? { data: { fileId, invoiceId: groupInvoice, sha256: createHash('sha256').update(body).digest('hex'), bodyBase64: body.toString('base64') }, error: null }
      : holdResult)
    const { GET } = await import('@/app/admin/billing/group-invoice-files/[id]/route')
    return GET(new Request(`http://localhost/admin/billing/group-invoice-files/${fileId}`), { params: Promise.resolve({ id: fileId }) })
  }

  it('hålls hel och lämnas inte ut när en kund i den är begränsad', async () => {
    setHold({ data: { heldItemIds: [], heldGroupInvoiceIds: [groupInvoice], restrictedTransferredItemIds: [] }, error: null })
    const response = await read()
    expect(response.status).toBe(409)
    expect(await response.text()).toContain('spärrad för granskning')
    expect(io.rpc).toHaveBeenCalledWith('gridex_hold_restricted_invoice_exports_v1', { p_company_id: company, p_actor_user_id: actor,
      p_stage: 'transfer', p_item_ids: [], p_group_invoice_ids: [groupInvoice] })
  })

  it('lämnas ut när ingen kund i den är begränsad; kontrollfel ger ingen fil', async () => {
    setHold({ data: { heldItemIds: [], heldGroupInvoiceIds: [], restrictedTransferredItemIds: [] }, error: null })
    expect((await read()).status).toBe(200)
    setHold({ data: null, error: { code: '57014', message: 'timeout' } })
    expect((await read()).status).toBe(503)
  })
})

describe('GDPR-RESTRICT-08: exportcentrets fil', () => {
  const restricted = '37000000-0000-4000-8000-000000000010'
  const free = '37000000-0000-4000-8000-000000000011'
  const consolidatedFree = '37000000-0000-4000-8000-000000000012'
  const row = (id: string, customerId: string, group: string | null = null) => ({
    id, company_id: company, billing_export_run_id: 'run-1', billing_underlay_id: `underlay-${id}`, customer_id: customerId, site_id: null,
    metering_point_id: null, status: 'ready', readiness_status: 'ready', blocker_reasons: [], payload_snapshot: {}, created_at: '2026-11-30T10:00:00Z',
    energy_direction: 'consumption' as const, settlement_type: 'invoice' as const,
    consolidated_invoice: Boolean(group), consolidated_invoice_group_key: group,
  })
  const download = async () => {
    const { GET } = await import('@/app/admin/billing/export-center/[id]/download/route')
    return GET(new NextRequest('http://localhost/admin/billing/export-center/run-1/download?format=json'), { params: Promise.resolve({ id: 'run-1' }) })
  }

  it('utelämnar den begränsade kundens rad och hela samlingsfakturan med den; övriga levereras', async () => {
    const items = [
      row('37000000-0000-4000-8000-0000000000a1', restricted),
      row('37000000-0000-4000-8000-0000000000a2', free),
      row('37000000-0000-4000-8000-0000000000a3', restricted, 'group-1'),
      row('37000000-0000-4000-8000-0000000000a4', consolidatedFree, 'group-1'),
    ]
    io.getRun.mockResolvedValue({ run: { id: 'run-1', company_id: company, period_month: '2026-11', rows_total: 4, export_format: 'json' }, items })
    io.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'gridex_customers_processing_restricted_v1') {
        expect(args).toEqual({ p_company_id: company, p_customer_ids: [restricted, free, consolidatedFree], p_operation: 'invoice_export' })
        return { data: [restricted], error: null }
      }
      if (name === 'gridex_hold_restricted_invoice_exports_v1') {
        return { data: { heldItemIds: args.p_item_ids, heldGroupInvoiceIds: [], restrictedTransferredItemIds: [] }, error: null }
      }
      // Rättade mätvärden prövas i r443-corrected-underlay-exits-sql.test.ts.
      if (name === 'gridex_corrected_billing_underlays_v1') {
        expect(args).toEqual({ p_company_id: company, p_underlay_ids: [items[1].billing_underlay_id] })
        return { data: {}, error: null }
      }
      throw new Error(`unexpected ${name}`)
    })
    io.tenantRows = [{ id: items[0].id }, { id: items[2].id }, { id: items[3].id }]
    const response = await download()
    expect(response.status).toBe(200)
    expect(response.headers.get('x-gridex-exported-rows')).toBe('1')
    expect(response.headers.get('x-gridex-restricted-review-rows')).toBe('3')
    const file = JSON.parse(await response.text()) as { rows: Array<{ export_run_item_id: string }> }
    expect(file.rows.map((entry) => entry.export_run_item_id)).toEqual([items[1].id])
    expect(io.tenantFilters).toEqual([
      { companyId: company, table: 'invoice_export_items', column: 'id', values: [items[0].id, items[2].id, items[3].id] },
      { companyId: company, table: 'invoice_export_items', column: 'status', values: ['pending', 'failed', 'failed_retryable'] },
    ])
    expect(io.rpc).toHaveBeenCalledWith('gridex_hold_restricted_invoice_exports_v1', { p_company_id: company, p_actor_user_id: actor,
      p_stage: 'transfer', p_item_ids: [items[0].id, items[2].id, items[3].id], p_group_invoice_ids: [] })
  })

  it('ingen fil när kontrollen inte kan göras eller när alla rader är spärrade', async () => {
    io.getRun.mockResolvedValue({ run: { id: 'run-1', company_id: company, period_month: '2026-11', rows_total: 1, export_format: 'json' },
      items: [row('37000000-0000-4000-8000-0000000000b1', restricted)] })
    io.rpc.mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'timeout' } })
    expect((await download()).status).toBe(503)
    io.rpc.mockImplementation(async (name: string) => name === 'gridex_customers_processing_restricted_v1'
      ? { data: [restricted], error: null }
      : { data: { heldItemIds: [], heldGroupInvoiceIds: [], restrictedTransferredItemIds: [] }, error: null })
    const response = await download()
    expect(response.status).toBe(409)
    expect(response.headers.get('content-disposition')).toBeNull()
  })
})
