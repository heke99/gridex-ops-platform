import { expect, it, vi, beforeEach } from 'vitest'
import { resolveCapwayIssuer } from '@/lib/integrations/billing/capway/workspaceIssuer'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import type { CapwayConnectionConfig } from '@/lib/integrations/billing/capway/types'

import { sendApprovedInvoiceExportRun } from '@/lib/billing/invoiceApprovedDispatch'
import { invoiceApprovalSnapshotSha256, INVOICE_APPROVAL_SNAPSHOT_SCHEMA } from '@/lib/billing/invoiceApprovalSnapshot'

const { eq, from, due, send } = vi.hoisted(() => ({
  eq: vi.fn(), from: vi.fn(), due: vi.fn(), send: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from },
}))
const config: CapwayConnectionConfig = {
  companyId: 'workspace', environment: 'test', provider: 'capway_aptic', authMode: 'apikey',
  baseUrl: 'https://example.invalid', defaultService: 'test', defaultFinancingMode: 'invoice_service',
}
const owner = {
  id: 'owner', normalized_org_number: '5599990000', legal_name: 'Gridex El AB',
  legal_company_id: null, status: 'active', is_active: true, is_paused: false, customer_number_prefix: 'DX',
}
const workspace = { ...owner, id: 'workspace', legal_company_id: owner.id, name: 'Gridex El AB 2',
  legal_name: 'Internal', customer_number_prefix: 'GE2' }
const customer = { id: 'customer', customer_number: 'GE2-00012' }
beforeEach(() => {
  from.mockReset().mockImplementation(() => ({ select: () => ({ eq }) }))
  eq.mockReset().mockResolvedValue({ data: [owner, workspace] })
})

it('uses the owner on the invoice while preserving customer, workspace, pricing and VAT', async () => {
  const company = await resolveCapwayIssuer(workspace, config, customer)
  expect(eq).toHaveBeenCalledWith('normalized_org_number', owner.normalized_org_number)
  expect(company.id).toBe(workspace.id)
  expect(workspace.name).toBe('Gridex El AB 2')
  const payload = buildCapwayInvoicePayload({
    config, company, customer, pricingRun: { id: 'pricing', total_inc_vat: 125 },
    underlay: { price_area: 'SE3' },
    pricingLines: [{ description: 'El', amount_ex_vat: 100, vat_rate: 0.25, vat_amount: 25, amount_inc_vat: 125 }],
  })
  expect(payload).toMatchObject({
    claimantName: owner.legal_name, creditorReference: owner.normalized_org_number,
    externalReferenceCode: 'pricing', referenceNumber: customer.customer_number,
    customer: { customerReference: customer.customer_number },
  })
  expect(payload.extraFields).toContainEqual({ name: 'gridex_company_id', value: [workspace.id] })
  expect(payload.debts[0].debtRows?.[0]).toMatchObject({ includingVAT: false, vatCode: 'SE25', rowPrincipalAmount: 100 })
})
it('leaves standalone companies unchanged', async () => {
  expect(await resolveCapwayIssuer(owner, { ...config, companyId: owner.id }, customer)).toBe(owner)
  expect(eq).not.toHaveBeenCalled()
})
it.each([
  [], [owner], [workspace], [{ ...owner, legal_name: '' }, workspace],
  [{ ...owner, legal_company_id: 'third' }, workspace],
  [{ ...owner, normalized_org_number: '5599990001' }, workspace],
  [{ ...owner, is_paused: true }, workspace], [owner, { ...workspace, is_active: false }],
  [owner, { ...workspace, legal_company_id: 'other' }],
  [owner, workspace, { ...workspace, id: 'sibling', customer_number_prefix: 'ge2' }],
].map(data => ({ data })))('blocks missing, conflicting or inactive records %#', async ({ data }) => {
  eq.mockResolvedValue({ data })
  await expect(resolveCapwayIssuer(workspace, config, customer)).rejects.toThrow('blockerad')
})
it('blocks mismatched connection, creditor and customer references', async () => {
  await expect(resolveCapwayIssuer(workspace, { ...config, companyId: owner.id }, customer)).rejects.toThrow('blockerad')
  await expect(resolveCapwayIssuer(workspace, { ...config, rawSettings: { creditor_reference: 'other' } }, customer)).rejects.toThrow('blockerad')
  for (const customer_number of ['DX-001', 'GE21-001', 'GE2-', 'GE2-abc']) {
    await expect(resolveCapwayIssuer(workspace, config, { customer_number })).rejects.toThrow('blockerad')
  }
})

vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: vi.fn() }))
vi.mock('@/lib/platform/outboundFreeze', () => ({ assertOutboundAllowed: vi.fn() }))
vi.mock('@/lib/ediel/retention/financeCopyRetention', () => ({ requireInvoiceSourceCopiesAvailable: vi.fn() }))
vi.mock('@/lib/automation/locks', () => ({
  withAutomationLock: ({ run }: { run: (input: { lockToken: string }) => Promise<unknown> }) => run({ lockToken: 'lease' }),
}))
vi.mock('@/lib/gdpr/invoiceExportRestriction', () => ({
  INVOICE_RESTRICTED_REVIEW: 'restricted_review',
  holdRestrictedInvoiceExports: async () => ({ heldItemIds: [], restrictedTransferredItemIds: [] }),
}))
vi.mock('@/lib/billing/invoiceDueDateRecord', () => ({ recordInvoiceDueDateAtSend: due }))
vi.mock('@/lib/integrations/billing/capway/auth', () => ({ resolveCapwayConnectionConfig: async () => config }))
vi.mock('@/lib/integrations/billing/capway/client', () => ({
  CapwayApticClient: class { createInvoices = send },
}))

it('dispatch verifies the frozen customer and owner before recording a due date or contacting Capway', async () => {
  const snapshot = {
    schema: INVOICE_APPROVAL_SNAPSHOT_SCHEMA, customer, site: null, metering_point: null, contract: null,
    distribution: null, payment_terms: { payment_days: 30, basis: 'provider_config' },
  } as const
  const metadata = { approval: { status: 'approved', invoice_snapshot: snapshot,
    invoice_snapshot_sha256: invoiceApprovalSnapshotSha256(snapshot) } }
  const totals = { amount_ex_vat: 100, vat_amount: 25, amount_inc_vat: 125 }
  const rows: Record<string, unknown> = {
    invoice_export_items: { id: 'item', metadata, customer_id: customer.id, pricing_run_id: 'pricing',
      billing_underlay_id: 'basis', export_run_id: 'run', provider: config.provider, environment: 'test',
      status: 'pending', company_id: workspace.id, total_kwh: 20, ...totals },
    invoice_export_runs: { id: 'run', environment: 'test', financing_mode: 'factoring_with_recourse', billing_month: '2026-10' },
    pricing_runs: { id: 'pricing', status: 'locked', locked_at: '2026-11-01', billing_underlay_id: 'basis',
      total_ex_vat: 100, vat_amount: 25, total_inc_vat: 125 },
    customers: { ...customer, customer_number: 'DX-00012' },
    billing_underlays: { id: 'basis', price_area: 'SE3', total_kwh: 20, customer_id: customer.id,
      status: 'validated', readiness_status: 'ready' },
    companies: { ...workspace, invoice_export_target_system: config.provider,
      billing_provider_environment: 'test', invoice_export_enabled: true },
    customer_invoices: { id: 'invoice', customer_id: customer.id, metadata, ...totals, calculation_snapshot_sha256: 'a'.repeat(64) },
  }
  from.mockImplementation((table: string) => {
    const read = () => ({ data: rows[table] })
    const query = {
      select: () => query,
      eq: (field: string, value: string) => field === 'normalized_org_number' ? eq(field, value) : query,
      in: () => query,
      order: () => table === 'pricing_preview_lines'
        ? { data: [{ ...totals, description: 'El', vat_rate: 0.25 }] } : query,
      limit: () => ({ data: [rows.invoice_export_items], gt: () => ({ data: [] }) }),
      single: read, maybeSingle: read,
    }
    return query
  })
  due.mockResolvedValue('2027-01-28')
  send.mockResolvedValue({ reconciled: true })
  const dispatch = () => sendApprovedInvoiceExportRun({ companyId: workspace.id, exportRunId: 'run', actorUserId: 'actor' })
  eq.mockResolvedValueOnce({ data: [workspace] })
  await expect(dispatch()).rejects.toThrow('juridisk ägare')
  expect(due).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
  await dispatch()
  expect(due).toHaveBeenCalledWith(expect.objectContaining({ companyId: workspace.id }))
  expect(send).toHaveBeenCalledTimes(1)
  expect(send.mock.calls[0][0]).toMatchObject([{ claimantName: owner.legal_name, creditorReference: owner.normalized_org_number,
    externalReferenceCode: 'pricing', referenceNumber: customer.customer_number }])
})
