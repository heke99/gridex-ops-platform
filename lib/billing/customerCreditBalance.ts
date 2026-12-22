import { priceNumber } from '@/lib/pricing/priceNumber'
import type { CreditDeductionState, CreditReleaseReason } from '@/lib/billing/creditDisplay'
import { tenantDb } from '@/lib/supabase/tenantDb'

// QB8-2 (owner decision 2026-12-19): the customer's credit notes still to be deducted on the next invoice,
// for staff on the customer card. public.gridex_customer_credit_balance_v2 is the only read path (the credit
// tables are not readable by service_role): one call per customer, always scoped to one company.
// QB22: v2 adds how each note counts for deduction and the staff approval of a provider-credited original.

export type CustomerCreditAllocation = {
  targetInvoiceId: string
  targetInvoiceNumber: string | null
  /** Deducted on the target invoice, inc. VAT, positive. */
  amountIncVat: number
  allocatedAt: string
  /** Set when the target invoice was cancelled (or Capway rejected the sale) and the part became available again. */
  releasedAt: string | null
  /** Why it was released; null while active or when an older read function gives no reason. */
  releaseReason: CreditReleaseReason | null
}

/** Staff approval of a reviewed credit note whose original the provider credited (QB22). */
export type CustomerCreditDeductionApproval = {
  approvalId: string
  approvedBy: string
  /** Name (or e-mail) of the approver when approving. */
  approvedByLabel: string
  approvedAt: string
  reason: string
}

export type CustomerCreditNoteBalance = {
  creditNoteId: string
  creditNumber: string
  issuedAt: string
  originalInvoiceId: string
  originalInvoiceNumber: string
  /** Inc. VAT, positive. */
  noteAmountIncVat: number
  deductedIncVat: number
  remainingIncVat: number
  /**
   * True when the note is deducted automatically on the customer's next invoice, on every delivery path (QB21):
   * its original invoice has a confirmed send, or staff approved it after the provider credited the original.
   */
  deductible: boolean
  deductionState: CreditDeductionState
  /** The active approval; set exactly when deductionState is 'approved' (or kept after the original was re-sent). */
  approval: CustomerCreditDeductionApproval | null
  /** True while nothing of the note is allocated, so an approval may still be withdrawn. */
  approvalWithdrawable: boolean
  allocations: CustomerCreditAllocation[]
}

export type CustomerCreditBalance = {
  notes: CustomerCreditNoteBalance[]
  /** Sum still to be deducted from notes that are deducted automatically. */
  pendingIncVat: number
}

type Row = Record<string, unknown>
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function money(value: unknown): number | null {
  const parsed = priceNumber(value)
  return parsed !== null && parsed >= 0 ? Math.round(parsed * 100) / 100 : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

const RELEASE_REASONS: readonly CreditReleaseReason[] = ['target_invoice_cancelled', 'target_item_cancelled', 'capway_create_rejected']

function instant(value: unknown): string | null {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null
}

const DEDUCTION_STATES: readonly CreditDeductionState[] = ['automatic', 'approved', 'awaiting_review', 'not_sent', 'no_upcoming_invoice', 'refund_open', 'refund_paid', 'awaiting_payment']

function parseApproval(value: unknown): CustomerCreditDeductionApproval | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object' || Array.isArray(value)) return undefined
  const entry = value as Row
  const approvedByLabel = text(entry.approvedByLabel)
  const approvedAt = instant(entry.approvedAt)
  const reason = text(entry.reason)
  if (typeof entry.approvalId !== 'string' || !UUID.test(entry.approvalId)
    || typeof entry.approvedBy !== 'string' || !UUID.test(entry.approvedBy)
    || !approvedByLabel || !approvedAt || !reason) return undefined
  return { approvalId: entry.approvalId, approvedBy: entry.approvedBy, approvedByLabel, approvedAt, reason }
}

function parseAllocations(value: unknown): CustomerCreditAllocation[] | null {
  if (!Array.isArray(value)) return null
  const parsed: CustomerCreditAllocation[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const entry = raw as Row
    const amount = money(entry.amountIncVat)
    const allocatedAt = instant(entry.allocatedAt)
    const releasedAt = entry.releasedAt === null ? null : instant(entry.releasedAt)
    const reason = entry.releaseReason ?? null
    if (typeof entry.targetInvoiceId !== 'string' || !UUID.test(entry.targetInvoiceId) || amount === null || !(amount > 0)
      || !allocatedAt || (entry.releasedAt !== null && !releasedAt)
      || (reason !== null && !(RELEASE_REASONS as readonly unknown[]).includes(reason))) return null
    parsed.push({ targetInvoiceId: entry.targetInvoiceId, targetInvoiceNumber: text(entry.targetInvoiceNumber),
      amountIncVat: amount, allocatedAt, releasedAt, releaseReason: reason as CreditReleaseReason | null })
  }
  return parsed
}

/** Strict reader of one row; anything unexpected yields null so a wrong balance is never shown. */
export function parseCustomerCreditBalanceRow(row: Row): CustomerCreditNoteBalance | null {
  const note = money(row.note_amount_inc_vat)
  const deducted = money(row.deducted_inc_vat)
  const remaining = money(row.remaining_inc_vat)
  const issuedAt = instant(row.issued_at)
  const originalInvoiceNumber = text(row.original_invoice_number)
  const allocations = parseAllocations(row.allocations)
  const state = row.deduction_state
  const approval = parseApproval(row.approval)
  if (typeof state !== 'string' || !(DEDUCTION_STATES as readonly string[]).includes(state) || approval === undefined
    || (state === 'approved' && !approval) || (state === 'awaiting_review' && approval)) return null
  const deductionState = state as CreditDeductionState
  if (typeof row.credit_note_id !== 'string' || !UUID.test(row.credit_note_id)
    || typeof row.credit_number !== 'string' || !/^KR-[0-9]{6,}$/.test(row.credit_number)
    || typeof row.original_invoice_id !== 'string' || !UUID.test(row.original_invoice_id)
    || !originalInvoiceNumber || !issuedAt || note === null || !(note > 0) || deducted === null || remaining === null
    || Math.round((deducted + remaining) * 100) !== Math.round(note * 100)
    || typeof row.deductible !== 'boolean' || !allocations
    || row.deductible !== (deductionState === 'automatic' || deductionState === 'approved')) return null
  return {
    creditNoteId: row.credit_note_id, creditNumber: row.credit_number, issuedAt,
    originalInvoiceId: row.original_invoice_id, originalInvoiceNumber,
    noteAmountIncVat: note, deductedIncVat: deducted, remainingIncVat: remaining,
    deductible: row.deductible, deductionState, approval,
    approvalWithdrawable: allocations.every(allocation => allocation.releasedAt !== null),
    allocations,
  }
}

function isMissingFunction(error: { code?: string; message?: string }) {
  return error.code === 'PGRST202' || error.code === '42883'
    || /could not find the function|function .* does not exist/i.test(error.message ?? '')
}

/**
 * The customer's credit notes with what is left to deduct, or null while the read function is not deployed.
 * Throws when a row cannot be read, so staff never see a partial balance as the whole.
 */
export async function readCustomerCreditBalance(companyId: string, customerId: string): Promise<CustomerCreditBalance | null> {
  if (!UUID.test(customerId)) throw new Error('customer_credit_balance_input_invalid')
  // Company-scoped by its arguments; only callable by the service role. Not in the generated types yet.
  const db = tenantDb(companyId).unscoped()
  const rpc = db.rpc.bind(db) as unknown as (name: string, args: Row) =>
    PromiseLike<{ data: Row[] | null; error: { code?: string; message?: string } | null }>
  const { data, error } = await rpc('gridex_customer_credit_balance_v2', { p_company_id: companyId, p_customer_id: customerId })
  if (error) {
    if (isMissingFunction(error)) return null
    throw error
  }
  const notes = (data ?? []).map(row => {
    const parsed = parseCustomerCreditBalanceRow(row)
    if (!parsed) throw new Error('customer_credit_balance_row_invalid')
    return parsed
  })
  const pendingCents = notes.filter(note => note.deductible)
    .reduce((sum, note) => sum + Math.round(note.remainingIncVat * 100), 0)
  return { notes, pendingIncVat: pendingCents / 100 }
}
