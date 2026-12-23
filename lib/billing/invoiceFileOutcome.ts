import 'server-only'

import { databaseRefusal } from '@/lib/errors/databaseRefusals'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

/**
 * Whether an invoice file reached the invoice provider. Until staff confirm it, its invoices are not issued: they cannot be
 * credited, invoiced again or shown to the customer. A rejected file never issues anything; its invoices can go in a new file.
 */
export type InvoiceFileOutcome = { outcome: 'delivered' | 'rejected'; occurredOn: string; reason: string | null; issued: number; released: number; shortNotice: number }
export type InvoiceFileDecision = { outcome: 'delivered' | 'rejected'; issued: number; released: number; shortNotice: number; replayed: boolean }
export type UnconfirmedInvoiceFile = { id: string; billingMonth: string; provider: string; rowCount: number; createdAt: string }

export class InvoiceFileOutcomeError extends Error {
  constructor(message: string, readonly code: string) { super(message); this.name = 'InvoiceFileOutcomeError' }
}

type Row = Record<string, unknown>
// Added by 20261231998600; not yet in the generated Database types.
const outcomeRpc = supabaseService as unknown as {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string; message?: string; details?: string | null } | null }>
}
const count = (value: unknown) => Array.isArray(value) ? value.length : 0

async function decide(name: string, args: Record<string, unknown>, expected: InvoiceFileDecision['outcome']): Promise<InvoiceFileDecision> {
  const { data, error } = await outcomeRpc.rpc(name, args)
  if (error) {
    const refusal = databaseRefusal(error)
    if (!refusal) throw error
    // The database names the invoice that stops the file; the number is staff's own.
    const invoice = typeof error.details === 'string' && /^[A-Za-z]{0,10}-?[0-9]{1,20}$/.test(error.details) ? ` Det gäller faktura ${error.details}.` : ''
    throw new InvoiceFileOutcomeError(`${refusal.message}${invoice}`, refusal.code)
  }
  const receipt = (data ?? {}) as Row
  if (receipt.fileId !== args.p_file_id || receipt.outcome !== expected) throw new Error('invoice_file_outcome_unverified')
  return { outcome: expected, issued: Number(receipt.issuedCount), released: Number(receipt.releasedCount), shortNotice: Number(receipt.shortNoticeCount), replayed: receipt.replayed === true }
}

/** Staff have sent the file and the provider has received it: every invoice in exactly this file is issued, or none. */
export const confirmInvoiceFileDelivered = (input: { companyId: string; fileId: string; actorUserId: string; deliveredOn: string }) =>
  decide('gridex_confirm_invoice_file_delivered_v1', { p_company_id: input.companyId, p_file_id: input.fileId, p_actor_user_id: input.actorUserId, p_delivered_on: input.deliveredOn }, 'delivered')

/** The provider refused the file: nothing is issued and the invoices are free for a new file. */
export const rejectInvoiceFile = (input: { companyId: string; fileId: string; actorUserId: string; reason: string }) =>
  decide('gridex_reject_invoice_file_v1', { p_company_id: input.companyId, p_file_id: input.fileId, p_actor_user_id: input.actorUserId, p_reason: input.reason }, 'rejected')

/** The recorded outcomes of the given files. */
export async function readInvoiceFileOutcomes(companyId: string, fileIds: readonly string[]): Promise<Map<string, InvoiceFileOutcome>> {
  if (!fileIds.length) return new Map()
  const { data, error } = await tenantSelect(companyId, 'invoice_export_file_outcomes', 'file_id,outcome,occurred_on,reason,issued_invoice_ids,released_item_ids,released_group_invoice_ids,short_notice_count').in('file_id', [...fileIds])
  if (error) throw error
  return new Map(((data ?? []) as unknown as Row[]).map(row => [String(row.file_id), {
    outcome: row.outcome as InvoiceFileOutcome['outcome'], occurredOn: String(row.occurred_on), reason: typeof row.reason === 'string' ? row.reason : null,
    issued: count(row.issued_invoice_ids), released: count(row.released_item_ids) + count(row.released_group_invoice_ids), shortNotice: Number(row.short_notice_count ?? 0),
  }]))
}

/** Files that were created but that nobody has said were sent or rejected, oldest first. A stopped file was never handed out. */
export async function listUnconfirmedInvoiceFiles(companyId: string): Promise<UnconfirmedInvoiceFile[]> {
  const unconfirmed: UnconfirmedInvoiceFile[] = []
  for (let from = 0; from < 2000; from += 200) {
    const { data, error } = await tenantSelect(companyId, 'invoice_export_files', 'id,billing_month,provider,row_count,created_at')
      .eq('handoff_phase', 'created').order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, from + 199)
    if (error) throw error
    const files = (data ?? []) as unknown as Row[], ids = files.map(row => String(row.id))
    if (!ids.length) break
    const [outcomes, stops] = await Promise.all([readInvoiceFileOutcomes(companyId, ids), tenantSelect(companyId, 'invoice_export_file_stops', 'file_id').in('file_id', ids)])
    if (stops.error) throw stops.error
    const stopped = new Set(((stops.data ?? []) as unknown as Row[]).map(row => String(row.file_id)))
    unconfirmed.push(...files.filter(row => !outcomes.has(String(row.id)) && !stopped.has(String(row.id)))
      .map(row => ({ id: String(row.id), billingMonth: String(row.billing_month), provider: String(row.provider), rowCount: Number(row.row_count), createdAt: String(row.created_at) })))
    if (ids.length < 200) break
  }
  return unconfirmed
}

/** Older files whose handover is on record but whose invoices were left as drafts are issued afterwards. Returns counts only. */
export async function repairDeliveredInvoiceFiles(): Promise<{ files: number; invoices: number; failed: number }> {
  const { data, error } = await outcomeRpc.rpc('gridex_repair_delivered_invoice_files_v1', { p_limit: 50 })
  if (error) throw new Error('invoice_file_repair_failed')
  const receipt = (data ?? {}) as Row
  const files = Number(receipt.files), invoices = Number(receipt.invoices), failures = receipt.failed
  if (!Number.isSafeInteger(files) || !Number.isSafeInteger(invoices) || !Array.isArray(failures)) throw new Error('invoice_file_repair_failed')
  for (const failure of failures as Row[]) console.error('invoice_file_repair_file_failed', { fileId: failure.fileId, code: String(failure.code).split(':', 1)[0] })
  return { files, invoices, failed: failures.length }
}
