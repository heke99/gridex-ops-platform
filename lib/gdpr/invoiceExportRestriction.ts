// GDPR art. 18 and invoice export (owner decision 2026-12-02, docs/gdpr/erasure-flow.md).
// Thin wrappers around the database commands of 20261203020070. The database
// decides; every failed call throws, so an export never continues on an
// unknown answer (fail closed). No 'server-only' import: the approved-invoice
// retry worker also runs outside Next.
import { callRestrictionRpc } from '@/lib/gdpr/restriction'
import { supabaseService } from '@/lib/supabase/service'

export const INVOICE_RESTRICTED_REVIEW = 'restricted_review' as const
export const INVOICE_RESTRICTED_REVIEW_LABEL = 'Spärrad – för granskning'

type HoldRpcName =
  | 'gridex_hold_restricted_invoice_exports_v1'
  | 'gridex_invoice_export_active_holds_v1'
  | 'gridex_begin_invoice_file_transfer_v1'
  | 'gridex_record_invoice_file_rebuild_v1'
  | 'gridex_release_restricted_invoice_exports_v1'
  | 'gridex_list_invoice_export_restriction_holds_v1'

// Added by 20261203020070; not yet in the generated Database types.
const holdRpc = supabaseService as unknown as {
  rpc(name: HoldRpcName, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
}

export class InvoiceExportRestrictionError extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.name = 'InvoiceExportRestrictionError'
    this.code = code
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function call(name: HoldRpcName, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await holdRpc.rpc(name, args)
  if (error) throw new InvoiceExportRestrictionError(String(error.message ?? 'invoice_export_restriction_check_failed'))
  if (!data || typeof data !== 'object') throw new InvoiceExportRestrictionError('invoice_export_restriction_check_failed')
  return data as Record<string, unknown>
}

function ids(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string' && UUID.test(entry))) {
    throw new InvoiceExportRestrictionError('invoice_export_restriction_check_failed')
  }
  return value as string[]
}

export type InvoiceExportHold = {
  heldItemIds: string[]
  heldGroupInvoiceIds: string[]
  /** Restricted invoices that already reached the provider or a file; never held or resent. */
  restrictedTransferredItemIds: string[]
}

/** Holds the restricted invoices/consolidated documents of a build or dispatch; the rest may continue. */
export async function holdRestrictedInvoiceExports(input: {
  companyId: string
  actorUserId: string
  stage: 'build' | 'transfer'
  itemIds: string[]
  groupInvoiceIds?: string[]
}): Promise<InvoiceExportHold> {
  const groupInvoiceIds = input.groupInvoiceIds ?? []
  if (input.itemIds.length === 0 && groupInvoiceIds.length === 0) {
    return { heldItemIds: [], heldGroupInvoiceIds: [], restrictedTransferredItemIds: [] }
  }
  const data = await call('gridex_hold_restricted_invoice_exports_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_stage: input.stage,
    p_item_ids: input.itemIds, p_group_invoice_ids: groupInvoiceIds,
  })
  return {
    heldItemIds: ids(data.heldItemIds),
    heldGroupInvoiceIds: ids(data.heldGroupInvoiceIds),
    restrictedTransferredItemIds: ids(data.restrictedTransferredItemIds),
  }
}

/** Read-only: which of the given invoices/documents are held right now (replay of a frozen file intent). */
export async function readActiveInvoiceExportHolds(input: {
  companyId: string
  itemIds: string[]
  groupInvoiceIds?: string[]
}): Promise<{ heldItemIds: string[]; heldGroupInvoiceIds: string[] }> {
  const groupInvoiceIds = input.groupInvoiceIds ?? []
  if (input.itemIds.length === 0 && groupInvoiceIds.length === 0) return { heldItemIds: [], heldGroupInvoiceIds: [] }
  const data = await call('gridex_invoice_export_active_holds_v1', {
    p_company_id: input.companyId, p_item_ids: input.itemIds, p_group_invoice_ids: groupInvoiceIds,
  })
  return { heldItemIds: ids(data.heldItemIds), heldGroupInvoiceIds: ids(data.heldGroupInvoiceIds) }
}

export type InvoiceFileTransfer =
  | { status: 'allowed'; fileId: string }
  | {
      status: 'stopped'
      fileId: string
      heldItemIds: string[]
      heldGroupInvoiceIds: string[]
      /** The held invoices that wait for a decision on corrected metering values, not for GDPR. */
      correctedItemIds: string[]
      correctedGroupInvoiceIds: string[]
      releasedItemIds: string[]
      releasedGroupInvoiceIds: string[]
      rebuiltFileId: string | null
      billingMonth: string
      provider: string
      environment: string
    }
  | { status: 'restricted_after_handoff'; fileId: string; restrictedItemIds: string[]; restrictedGroupInvoiceIds: string[] }

/** Runs immediately before a file is handed off; records the handoff when allowed. */
export async function beginInvoiceFileTransfer(input: { companyId: string; fileId: string; actorUserId: string }): Promise<InvoiceFileTransfer> {
  const data = await call('gridex_begin_invoice_file_transfer_v1', {
    p_company_id: input.companyId, p_file_id: input.fileId, p_actor_user_id: input.actorUserId,
  })
  if (data.fileId !== input.fileId) throw new InvoiceExportRestrictionError('invoice_export_restriction_check_failed')
  if (data.status === 'allowed') return { status: 'allowed', fileId: input.fileId }
  if (data.status === 'restricted_after_handoff') {
    return { status: 'restricted_after_handoff', fileId: input.fileId, restrictedItemIds: ids(data.restrictedItemIds),
      restrictedGroupInvoiceIds: ids(data.restrictedGroupInvoiceIds) }
  }
  if (data.status !== 'stopped' || typeof data.billingMonth !== 'string' || typeof data.provider !== 'string' ||
      typeof data.environment !== 'string' || (data.rebuiltFileId !== null && (typeof data.rebuiltFileId !== 'string' || !UUID.test(data.rebuiltFileId)))) {
    throw new InvoiceExportRestrictionError('invoice_export_restriction_check_failed')
  }
  return {
    status: 'stopped', fileId: input.fileId,
    heldItemIds: ids(data.heldItemIds), heldGroupInvoiceIds: ids(data.heldGroupInvoiceIds),
    // Absent until 20261226500000 is applied.
    correctedItemIds: ids(data.correctedItemIds ?? []), correctedGroupInvoiceIds: ids(data.correctedGroupInvoiceIds ?? []),
    releasedItemIds: ids(data.releasedItemIds), releasedGroupInvoiceIds: ids(data.releasedGroupInvoiceIds),
    rebuiltFileId: (data.rebuiltFileId as string | null) ?? null,
    billingMonth: data.billingMonth, provider: data.provider, environment: data.environment,
  }
}

export async function recordInvoiceFileRebuild(input: {
  companyId: string; stoppedFileId: string; rebuiltFileId: string; actorUserId: string
}): Promise<void> {
  const data = await call('gridex_record_invoice_file_rebuild_v1', {
    p_company_id: input.companyId, p_stopped_file_id: input.stoppedFileId,
    p_rebuilt_file_id: input.rebuiltFileId, p_actor_user_id: input.actorUserId,
  })
  if (data.rebuiltFileId !== input.rebuiltFileId) throw new InvoiceExportRestrictionError('invoice_export_restriction_check_failed')
}

/** Releases held invoices whose restriction no longer covers invoice export (lifted or art. 18.2 exception). */
export async function releaseRestrictedInvoiceExports(input: {
  companyId: string; actorUserId: string; itemIds: string[]; groupInvoiceIds?: string[]
}): Promise<{ releasedItemIds: string[]; releasedGroupInvoiceIds: string[]; stillRestrictedIds: string[] }> {
  const data = await call('gridex_release_restricted_invoice_exports_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId,
    p_item_ids: input.itemIds, p_group_invoice_ids: input.groupInvoiceIds ?? [],
  })
  return {
    releasedItemIds: ids(data.releasedItemIds),
    releasedGroupInvoiceIds: ids(data.releasedGroupInvoiceIds),
    stillRestrictedIds: ids(data.stillRestrictedIds),
  }
}

export type InvoiceExportRestrictionHoldRow = {
  holdId: string
  invoiceExportItemId: string | null
  groupInvoiceId: string | null
  customerId: string
  customerNumber: string | null
  stage: 'draft' | 'build' | 'transfer'
  stoppedFileId: string | null
  heldAt: string
  billingMonth: string | null
  amountIncVat: number | null
  releasable: boolean
}

export async function listInvoiceExportRestrictionHolds(input: { companyId: string; actorUserId: string; limit?: number }) {
  const { data, error } = await holdRpc.rpc('gridex_list_invoice_export_restriction_holds_v1', {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_limit: input.limit ?? 200,
  })
  if (error) throw new InvoiceExportRestrictionError(String(error.message ?? 'invoice_export_restriction_check_failed'))
  if (!Array.isArray(data)) throw new InvoiceExportRestrictionError('invoice_export_restriction_check_failed')
  return data as InvoiceExportRestrictionHoldRow[]
}

type InvoiceExportRow = { id: string; customer_id: string | null; consolidated_invoice_group_key?: string | null }

/**
 * Splits rows of an invoice export built on demand (export center) into allowed and held rows.
 * A consolidated invoice (rows sharing consolidated_invoice_group_key) is held whole when any
 * of its customers is restricted for invoice_export. Throws if the check fails.
 */
export async function partitionRestrictedInvoiceRows<T extends InvoiceExportRow>(
  companyId: string,
  rows: T[],
): Promise<{ allowed: T[]; held: T[] }> {
  const customers = [...new Set(rows.map((row) => row.customer_id).filter((value): value is string => typeof value === 'string' && value.length > 0))]
  const restricted = new Set<string>()
  for (let offset = 0; offset < customers.length; offset += 1000) {
    const data = await callRestrictionRpc<string[] | null>('gridex_customers_processing_restricted_v1', {
      p_company_id: companyId, p_customer_ids: customers.slice(offset, offset + 1000), p_operation: 'invoice_export',
    })
    if (data !== null && !Array.isArray(data)) throw new InvoiceExportRestrictionError('invoice_export_restriction_check_failed')
    for (const customerId of data ?? []) restricted.add(customerId)
  }
  if (restricted.size === 0) return { allowed: rows, held: [] }
  const heldGroups = new Set(rows
    .filter((row) => row.customer_id && restricted.has(row.customer_id) && row.consolidated_invoice_group_key)
    .map((row) => row.consolidated_invoice_group_key as string))
  const isHeld = (row: T) => Boolean((row.customer_id && restricted.has(row.customer_id)) ||
    (row.consolidated_invoice_group_key && heldGroups.has(row.consolidated_invoice_group_key)))
  return { allowed: rows.filter((row) => !isHeld(row)), held: rows.filter(isHeld) }
}
