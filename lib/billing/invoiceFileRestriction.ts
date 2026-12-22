import 'server-only'

import { createHash } from 'node:crypto'
import { approval } from '@/lib/billing/invoiceApprovedDispatch'
import {
  createInvoiceFile,
  isInvoiceFileSelectionItem,
  previewInvoiceFileGroups,
  type InvoiceFileGroupSelectionItem,
  type InvoiceFileSelectionItem,
} from '@/lib/billing/invoiceFileExport'
import { InvoiceProviderConfigError, isFileProvider } from '@/lib/billing/providers/registry'
import { beginInvoiceFileTransfer, recordInvoiceFileRebuild } from '@/lib/gdpr/invoiceExportRestriction'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

/**
 * GDPR art. 18 (owner decision 2026-12-02, docs/gdpr/erasure-flow.md): the check immediately
 * before an invoice file is handed off. A file that now contains restricted data and has not
 * been handed off is stopped by the database; the allowed invoices are rebuilt into a new file
 * (new identity). A file that was already handed off is refused and never rebuilt, so nothing
 * is resent.
 */
export type InvoiceFileHandoff =
  | { kind: 'allowed' }
  | { kind: 'stopped'; billingMonth: string; heldForReview: number; corrected: number; rebuiltFileId: string | null; rebuildError?: string }
  | { kind: 'restricted_after_handoff'; restricted: number }

type Row = Record<string, unknown>

/** One rebuild intent per stopped file, so a retried rebuild replays instead of building twice. */
export function rebuildIntentId(stoppedFileId: string): string {
  const hex = createHash('sha256').update(`gdpr-art18-rebuild:${stoppedFileId.toLowerCase()}`).digest('hex')
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

async function releasedSelection(companyId: string, itemIds: string[]): Promise<InvoiceFileSelectionItem[]> {
  if (itemIds.length === 0) return []
  const { data, error } = await tenantSelect(companyId, 'invoice_export_items', 'id,status,export_file_id,metadata').in('id', itemIds)
  if (error) throw error
  const selection: InvoiceFileSelectionItem[] = []
  for (const item of (data ?? []) as unknown as Row[]) {
    // Only invoices still waiting for a file; anything built or sent since is left alone.
    if (item.status !== 'pending' || item.export_file_id) continue
    const approved = approval(item.metadata)
    const entry = { itemId: item.id, reviewHash: approved.review_hash, approvedAt: approved.approved_at, approvedBy: approved.approved_by }
    if (approved.status === 'approved' && isInvoiceFileSelectionItem(entry)) selection.push(entry)
  }
  return selection
}

async function rebuild(input: {
  companyId: string
  actorUserId: string
  stoppedFileId: string
  billingMonth: string
  provider: string
  environment: string
  releasedItemIds: string[]
  releasedGroupInvoiceIds: string[]
}): Promise<string | null> {
  if (!isFileProvider(input.provider) || (input.environment !== 'test' && input.environment !== 'production')) {
    throw new InvoiceProviderConfigError('invoice_file_intent_scope_mismatch', 'Den stoppade filen hör till en annan leverantör eller miljö.')
  }
  const selection = await releasedSelection(input.companyId, input.releasedItemIds)
  let groups: InvoiceFileGroupSelectionItem[] = []
  if (input.releasedGroupInvoiceIds.length) {
    const released = new Set(input.releasedGroupInvoiceIds.map(id => id.toLowerCase()))
    groups = (await previewInvoiceFileGroups({
      companyId: input.companyId, billingMonth: input.billingMonth, environment: input.environment, actorUserId: input.actorUserId,
    })).filter(group => released.has(group.invoiceId.toLowerCase()))
  }
  if (selection.length + groups.length === 0) return null
  const receipt = await createInvoiceFile({
    companyId: input.companyId,
    billingMonth: input.billingMonth,
    actorUserId: input.actorUserId,
    exportIntentId: rebuildIntentId(input.stoppedFileId),
    exportIntentScope: { provider: input.provider, environment: input.environment, selection, ...(groups.length ? { groups } : {}) },
  })
  await recordInvoiceFileRebuild({
    companyId: input.companyId, stoppedFileId: input.stoppedFileId, rebuiltFileId: receipt.fileId, actorUserId: input.actorUserId,
  })
  return receipt.fileId
}

export async function checkInvoiceFileBeforeHandoff(input: {
  companyId: string
  fileId: string
  actorUserId: string
}): Promise<InvoiceFileHandoff> {
  const transfer = await beginInvoiceFileTransfer(input)
  if (transfer.status === 'allowed') return { kind: 'allowed' }
  if (transfer.status === 'restricted_after_handoff') {
    return { kind: 'restricted_after_handoff', restricted: transfer.restrictedItemIds.length + transfer.restrictedGroupInvoiceIds.length }
  }
  // An invoice with corrected metering values stops the file too, but is not held under GDPR.
  const corrected = transfer.correctedItemIds.length + transfer.correctedGroupInvoiceIds.length
  const stopped = {
    kind: 'stopped' as const,
    billingMonth: transfer.billingMonth,
    heldForReview: transfer.heldItemIds.length + transfer.heldGroupInvoiceIds.length - corrected,
    corrected,
  }
  if (transfer.rebuiltFileId) return { ...stopped, rebuiltFileId: transfer.rebuiltFileId }
  try {
    const rebuiltFileId = await rebuild({
      companyId: input.companyId,
      actorUserId: input.actorUserId,
      stoppedFileId: input.fileId,
      billingMonth: transfer.billingMonth,
      provider: transfer.provider,
      environment: transfer.environment,
      releasedItemIds: transfer.releasedItemIds,
      releasedGroupInvoiceIds: transfer.releasedGroupInvoiceIds,
    })
    return { ...stopped, rebuiltFileId }
  } catch (error) {
    // The stop stands; the released invoices stay selectable and the rebuild is retried on the next handoff.
    if (!(error instanceof InvoiceProviderConfigError)) throw error
    return { ...stopped, rebuiltFileId: null, rebuildError: error.code }
  }
}
