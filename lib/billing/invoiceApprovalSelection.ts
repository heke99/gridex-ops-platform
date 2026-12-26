import { createHash } from 'node:crypto'
import { readInvoiceReviewPages } from '@/lib/billing/invoiceReviewPages'
import { instantMicros } from '@/lib/billing/underlayIntervals'
import type { DispatchProvider, InvoiceProviderEnvironment } from '@/lib/billing/providers/registry'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

/**
 * OPS-1811-08: the monthly approval is a command over the exact selection the
 * case handler saw. The page renders the selection hash, the server recomputes
 * it under the same scope and refuses (409) when anything changed in between.
 */
type Row = Record<string, unknown>

export type InvoiceApprovalSelectionEntry = {
  invoiceExportItemId: string
  customerInvoiceId: string
  calculationSnapshotSha256: string | null
  amountIncVat: string | null
  /** Bara när fakturan har ett avdrag för produktion. */
  amountToPay?: string
  totalKwh: string | null
  approved: boolean
}

export type InvoiceApprovalSelection = {
  companyId: string
  billingMonth: string
  provider: DispatchProvider
  environment: InvoiceProviderEnvironment
  /** In creation order; this is the order the batch processes. */
  entries: InvoiceApprovalSelectionEntry[]
  sha256: string
}

export class InvoiceApprovalSelectionChangedError extends Error {
  readonly code = 'invoice_approval_selection_changed'
  readonly status = 409
  constructor() {
    super('Urvalet av fakturor har ändrats sedan sidan visades. Granska den aktuella listan och godkänn igen.')
    this.name = 'InvoiceApprovalSelectionChangedError'
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** Numbers are kept as the database's decimal text so the hash never depends on float formatting. */
function decimal(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return text(value)
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Row).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export function invoiceApprovalSelectionSha256(input: Omit<InvoiceApprovalSelection, 'sha256'>): string {
  const entries = [...input.entries].sort((a, b) => a.invoiceExportItemId.localeCompare(b.invoiceExportItemId))
  return createHash('sha256').update(stableJson({
    schema: 'gridex_invoice_approval_selection_v1',
    companyId: input.companyId,
    billingMonth: input.billingMonth,
    provider: input.provider,
    environment: input.environment,
    entries,
  })).digest('hex')
}

function inCreationOrder(rows: Row[]) {
  // Pages are collected by primary key. Restore chronological processing
  // without losing PostgreSQL's sub-millisecond timestamp precision.
  return rows.map(row => ({ row, createdAt: instantMicros(String(row.created_at)) }))
    .sort((a, b) => {
      if (a.createdAt === b.createdAt) return 0
      if (a.createdAt === null) return 1
      if (b.createdAt === null) return -1
      return a.createdAt < b.createdAt ? -1 : 1
    }).map(({ row }) => row)
}

function approvalStatus(metadata: unknown) {
  const value = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as Row).approval : null
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row).status : null
}

/** Underlays among the items that also carry an unsent, unfiled draft on another invoice path. */
async function readUnderlaysWithDraftOnOtherPath(input: {
  companyId: string
  provider: DispatchProvider
  environment: InvoiceProviderEnvironment
  items: Row[]
}): Promise<Set<string>> {
  const underlayIds = [...new Set(input.items.map(item => text(item.billing_underlay_id)).filter((id): id is string => id !== null))]
  const result = new Set<string>()
  for (let offset = 0; offset < underlayIds.length; offset += 200) {
    const chunk = underlayIds.slice(offset, offset + 200)
    const rows = await readInvoiceReviewPages(afterId => {
      const query = supabaseService.from('invoice_export_items').select('id,billing_underlay_id')
        .eq('company_id', input.companyId).in('billing_underlay_id', chunk).eq('status', 'pending')
        .is('export_file_id', null)
        // A NULL path is unknown, never proof of the same path: it competes (fail closed).
        .or(`provider.is.null,environment.is.null,provider.neq.${input.provider},environment.neq.${input.environment}`)
        .order('id', { ascending: true }).limit(200)
      return afterId === null ? query : query.gt('id', afterId)
    }, 'invoice_batch_competing_draft_cursor_not_advanced')
    for (const row of rows) {
      const id = text(row.billing_underlay_id)
      if (id) result.add(id)
    }
  }
  return result
}

/**
 * OPS-1811-10 at approval time: a competing unsent draft can appear after the
 * selection was read. Re-read the item's underlay and check it again right
 * before the approval command; any doubt keeps the item out of the approval.
 * The database repeats the check under the per-underlay source lock that every
 * draft insert takes (migration 20261202211000), which closes the remaining window.
 */
export async function invoiceExportItemHasCompetingDraft(input: {
  companyId: string
  provider: DispatchProvider
  environment: InvoiceProviderEnvironment
  invoiceExportItemId: string
}): Promise<boolean> {
  const item = await supabaseService.from('invoice_export_items').select('id,billing_underlay_id')
    .eq('company_id', input.companyId).eq('id', input.invoiceExportItemId).maybeSingle()
  if (item.error) throw item.error
  const underlayId = text((item.data as Row | null)?.billing_underlay_id)
  // A missing item or underlay cannot prove the absence of a competing draft (fail closed).
  if (!underlayId) return true
  const competing = await readUnderlaysWithDraftOnOtherPath({ ...input, items: [{ billing_underlay_id: underlayId }] })
  return competing.has(underlayId)
}

/** The exact pending items the monthly batch would approve or send, with their reviewed versions. */
export async function readInvoiceApprovalSelection(input: {
  companyId: string
  billingMonth: string
  provider: DispatchProvider
  environment: InvoiceProviderEnvironment
}): Promise<InvoiceApprovalSelection> {
  const runs = await readInvoiceReviewPages(afterId => {
    const query = supabaseService.from('invoice_export_runs').select('id,created_at')
      .eq('company_id', input.companyId).eq('billing_month', input.billingMonth)
      .eq('provider', input.provider).eq('environment', input.environment)
      .order('id', { ascending: true }).limit(1_000)
    return afterId === null ? query : query.gt('id', afterId)
  }, 'invoice_batch_run_cursor_not_advanced')
  const runIds = inCreationOrder(runs).map(row => String(row.id))
  const items: Row[] = []
  for (let offset = 0; offset < runIds.length; offset += 200) {
    const chunk = runIds.slice(offset, offset + 200)
    const pending = await readInvoiceReviewPages(afterId => {
      const query = supabaseService.from('invoice_export_items').select('id,status,metadata,created_at,total_kwh,billing_underlay_id')
        .eq('company_id', input.companyId).in('export_run_id', chunk).eq('status', 'pending')
        .eq('provider', input.provider).eq('environment', input.environment)
        .order('id', { ascending: true }).limit(200)
      return afterId === null ? query : query.gt('id', afterId)
    }, 'invoice_batch_item_cursor_not_advanced')
    items.push(...inCreationOrder(pending))
  }
  const competing = await readUnderlaysWithDraftOnOtherPath({ ...input, items })
  const invoiceByItem = new Map<string, Row>()
  const itemIds = items.map(item => String(item.id))
  for (let offset = 0; offset < itemIds.length; offset += 200) {
    const chunk = itemIds.slice(offset, offset + 200)
    const invoices = await readInvoiceReviewPages(afterId => {
      const query = tenantSelect(input.companyId, 'customer_invoices', 'id,invoice_export_item_id,calculation_snapshot_sha256,amount_inc_vat,amount_to_pay').in('invoice_export_item_id', chunk)
        .order('id', { ascending: true }).limit(200)
      return afterId === null ? query : query.gt('id', afterId)
    }, 'invoice_batch_invoice_cursor_not_advanced')
    for (const invoice of invoices) {
      const itemId = text(invoice.invoice_export_item_id)
      if (!itemId || invoiceByItem.has(itemId)) throw new Error('invoice_approval_selection_mirror_ambiguous')
      invoiceByItem.set(itemId, invoice)
    }
  }
  const entries = items.flatMap((item): InvoiceApprovalSelectionEntry[] => {
    const itemId = String(item.id)
    const invoice = invoiceByItem.get(itemId)
    const invoiceId = text(invoice?.id)
    // Without a mirror the item cannot be approved; it stays outside the command.
    if (!invoice || !invoiceId) return []
    // OPS-1811-10: an unsent draft on another invoice path is reviewed first; neither replaces the other.
    if (competing.has(text(item.billing_underlay_id) ?? '')) return []
    return [{
      invoiceExportItemId: itemId,
      customerInvoiceId: invoiceId,
      calculationSnapshotSha256: text(invoice.calculation_snapshot_sha256),
      amountIncVat: decimal(invoice.amount_inc_vat),
      ...(invoice.amount_to_pay != null ? { amountToPay: decimal(invoice.amount_to_pay) ?? '' } : {}),
      totalKwh: decimal(item.total_kwh),
      approved: approvalStatus(item.metadata) === 'approved',
    }]
  })
  const base = { companyId: input.companyId, billingMonth: input.billingMonth, provider: input.provider, environment: input.environment, entries }
  return { ...base, sha256: invoiceApprovalSelectionSha256(base) }
}
