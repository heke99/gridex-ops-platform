import { tenantDb } from '@/lib/supabase/tenantDb'

// QB22 (owner decision 2026-12-20): a credit note whose original invoice the invoice provider itself credited still
// counts for deduction once the company has reviewed the case and staff approve the deduction. The database
// functions are the authority: service role only, the actor's billing_adjustment.full_credit_decide right in the
// company, the note must belong to the company and customer, a reason is required, idempotent, audited.
// After approval the normal allocation takes the note on the next invoice (same cap, carry-forward and release).

/** The credit-decision right that also issues credit notes (gridex_issue_single_invoice_credit_v1). */
export const CREDIT_DEDUCTION_APPROVAL_PERMISSION = 'billing_adjustment.full_credit_decide'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const REASON_MAX = 1000

export class CreditDeductionApprovalError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'CreditDeductionApprovalError'
  }
}

export type CreditDeductionApprovalReceipt = {
  status: 'approved' | 'withdrawn' | 'not_approved'
  creditNoteId: string
  approvedByLabel: string | null
  /** True when nothing changed: the approval already existed, or was already withdrawn. */
  existing: boolean
}

type Input = { companyId: string; customerId: string; creditNoteId: string; actorUserId: string }
type Row = Record<string, unknown>

const FAULTS = new Map<string, [string, string]>([
  ['42501:credit_deduction_approval_forbidden', ['forbidden', 'Du saknar behörighet att godkänna kreditavdrag i bolaget.']],
  ['22023:credit_deduction_approval_reason_required', ['reason_required', 'Ange ett skäl till godkännandet (högst 1 000 tecken).']],
  ['22023:credit_deduction_approval_input_invalid', ['input_invalid', 'Uppgifterna om kreditnotan är ogiltiga.']],
  ['P0002:credit_deduction_approval_note_missing', ['note_missing', 'Kreditnotan hittades inte för kunden.']],
  ['55000:credit_deduction_approval_not_applicable',
    ['not_applicable', 'Kreditnotan behöver inget godkännande: originalfakturan är inte krediterad hos fakturaleverantören.']],
  ['55000:credit_deduction_approval_already_allocated',
    ['already_allocated', 'Godkännandet kan inte ångras: kreditnotan är redan avdragen på en faktura.']],
])

/** Trimmed reason, required for approval and optional for withdrawal; null when empty. */
export function creditDeductionReason(value: unknown): string | null {
  const reason = typeof value === 'string' ? value.trim() : ''
  if (!reason) return null
  if (Array.from(reason).length > REASON_MAX || /[\u0000\uD800-\uDFFF]/u.test(reason)) {
    throw new CreditDeductionApprovalError('reason_required', 'Ange ett skäl till godkännandet (högst 1 000 tecken).')
  }
  return reason
}

function checkIds(input: Input) {
  if (![input.companyId, input.customerId, input.creditNoteId, input.actorUserId].every(value => UUID.test(value))) {
    throw new CreditDeductionApprovalError('input_invalid', 'Uppgifterna om kreditnotan är ogiltiga.')
  }
}

function parseReceipt(data: unknown, creditNoteId: string): CreditDeductionApprovalReceipt {
  const row = (data && typeof data === 'object' && !Array.isArray(data) ? data : {}) as Row
  if (!['approved', 'withdrawn', 'not_approved'].includes(row.status as string)
    || typeof row.creditNoteId !== 'string' || row.creditNoteId.toLowerCase() !== creditNoteId.toLowerCase()
    || typeof row.existing !== 'boolean') {
    throw new Error('credit_deduction_approval_receipt_invalid')
  }
  return {
    status: row.status as CreditDeductionApprovalReceipt['status'],
    creditNoteId: row.creditNoteId,
    approvedByLabel: typeof row.approvedByLabel === 'string' ? row.approvedByLabel : null,
    existing: row.existing,
  }
}

async function call(name: string, input: Input, reason: string | null) {
  // Company-bound by its arguments; only callable by the service role. Not in the generated types yet.
  const db = tenantDb(input.companyId).unscoped()
  const rpc = db.rpc.bind(db) as unknown as (fn: string, args: Row) =>
    PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
  const { data, error } = await rpc(name, {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_credit_note_id: input.creditNoteId,
    p_actor_user_id: input.actorUserId, p_reason: reason,
  })
  if (error) {
    const fault = FAULTS.get(`${error.code}:${error.message}`)
    if (fault) throw new CreditDeductionApprovalError(fault[0], fault[1])
    throw error
  }
  return parseReceipt(data, input.creditNoteId)
}

/** Approves a reviewed credit note for deduction on the customer's next invoice. A reason is required. */
export async function approveCreditNoteDeduction(input: Input & { reason: unknown }): Promise<CreditDeductionApprovalReceipt> {
  checkIds(input)
  const reason = creditDeductionReason(input.reason)
  if (!reason) throw new CreditDeductionApprovalError('reason_required', 'Ange ett skäl till godkännandet (högst 1 000 tecken).')
  return call('gridex_approve_credit_note_deduction_v1', input, reason)
}

/** Withdraws the approval while nothing of the credit note has been allocated. */
export async function withdrawCreditNoteDeduction(input: Input & { reason?: unknown }): Promise<CreditDeductionApprovalReceipt> {
  checkIds(input)
  return call('gridex_withdraw_credit_note_deduction_v1', input, creditDeductionReason(input.reason))
}
