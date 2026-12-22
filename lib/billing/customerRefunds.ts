import { createDashboardAlert } from '@/lib/analytics/alerts'
import { priceNumber } from '@/lib/pricing/priceNumber'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

// Amounts to pay back to a customer outside Gridex (public.customer_refunds): a credit that no later invoice can
// carry, or a withdrawal. The database functions are the authority: same company and customer, the actor's right to
// decide credits, and never both a deduction and a refund of the same credit note.

export const CUSTOMER_REFUND_PERMISSION = 'billing_adjustment.full_credit_decide'

export type CustomerRefund = {
  id: string
  sourceType: 'credit_note' | 'manual_invoice_line' | 'withdrawal' | 'overpayment'
  amountIncVat: number
  reason: string
  dueOn: string | null
  status: 'open' | 'paid' | 'cancelled'
  createdAt: string
  paidOn: string | null
  decidedByLabel: string | null
  decidedAt: string | null
  decisionNote: string | null
}

export class CustomerRefundError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'CustomerRefundError'
  }
}

type Row = Record<string, unknown>
type Fault = { code?: string; message?: string }
type Rpc = (name: string, args: Row) => PromiseLike<{ data: unknown; error: Fault | null }>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COLUMNS = 'id,source_type,amount_inc_vat,reason,due_on,status,created_at,paid_on,decided_by_label,decided_at,decision_note'
const FAULTS = new Map<string, string>([
  ['customer_refund_forbidden', 'Du saknar behörighet att besluta om återbetalningar i bolaget.'],
  ['customer_refund_input_invalid', 'Skriv en kort anteckning (högst 1 000 tecken).'],
  ['customer_refund_paid_on_in_future', 'Ange dagen då pengarna betalades ut. Den kan inte ligga framåt i tiden.'],
  ['customer_refund_amount_mismatch', 'Beloppet stämmer inte med återbetalningen. Betala ut hela beloppet och ange det som det står på kundkortet.'],
  ['customer_refund_source_missing', 'Återbetalningen hittades inte för kunden.'],
  ['customer_refund_state_changed', 'Återbetalningen har redan beslutats. Läs om kundkortet.'],
  ['customer_refund_already_open', 'Det finns redan en öppen återbetalning för samma sak. Registrera den i stället.'],
  ['customer_refund_nothing_left', 'Det finns inget kvar att betala tillbaka: beloppet är redan avdraget på en faktura eller återbetalat.'],
])

/** Company-bound by its arguments; only callable by the service role. Not in the generated types yet. */
function rpc(companyId: string): Rpc {
  const db = tenantDb(companyId).unscoped()
  return db.rpc.bind(db) as unknown as Rpc
}

const optional = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)

function parse(row: Row): CustomerRefund {
  const amount = priceNumber(row.amount_inc_vat)
  if (typeof row.id !== 'string' || !['credit_note', 'manual_invoice_line', 'withdrawal', 'overpayment'].includes(row.source_type as string)
    || !['open', 'paid', 'cancelled'].includes(row.status as string) || amount === null || !(amount > 0)
    || typeof row.reason !== 'string' || typeof row.created_at !== 'string') throw new Error('customer_refund_row_invalid')
  return {
    id: row.id, sourceType: row.source_type as CustomerRefund['sourceType'], amountIncVat: amount, reason: row.reason, dueOn: optional(row.due_on),
    status: row.status as CustomerRefund['status'], createdAt: row.created_at, paidOn: optional(row.paid_on), decidedByLabel: optional(row.decided_by_label),
    decidedAt: optional(row.decided_at), decisionNote: optional(row.decision_note),
  }
}

/** The customer's refunds, open ones first; empty while the table is not deployed. */
export async function readCustomerRefunds(companyId: string, customerId: string): Promise<CustomerRefund[]> {
  const { data, error } = await tenantSelect(companyId, 'customer_refunds', COLUMNS).eq('customer_id', customerId).order('created_at', { ascending: false })
  if (error) {
    if (error.code === 'PGRST205' || error.code === '42P01') return []
    throw error
  }
  const refunds = ((data ?? []) as unknown as Row[]).map(parse)
  return [...refunds.filter(refund => refund.status === 'open'), ...refunds.filter(refund => refund.status !== 'open')]
}

/** An amount as staff write it ("1 250,50"), or null when it is not one. */
export function writtenAmount(value: string): string | null {
  const plain = value.replace(/\s|kr$/g, '').replace(',', '.')
  return /^\d{1,11}(\.\d{1,2})?$/.test(plain) ? plain : null
}

function checkedNote(input: { companyId: string; customerId: string; refundId: string; actorUserId: string; note: string }): string {
  const note = input.note.trim()
  if (![input.companyId, input.customerId, input.refundId, input.actorUserId].every(value => UUID.test(value))) {
    throw new CustomerRefundError('customer_refund_source_missing', FAULTS.get('customer_refund_source_missing')!)
  }
  if (!note || Array.from(note).length > 1000) throw new CustomerRefundError('customer_refund_input_invalid', FAULTS.get('customer_refund_input_invalid')!)
  return note
}

function raise(error: Fault): never {
  const message = FAULTS.get(error.message ?? '')
  if (message) throw new CustomerRefundError(error.message!, message)
  throw error
}

/** Registers that the money has been paid out, or that it will not be. */
export async function decideCustomerRefund(input: {
  companyId: string; customerId: string; refundId: string; actorUserId: string; decision: 'paid' | 'cancelled'; note: string
  /** Required for a payment, not used for a cancellation. */
  paidOn: string; paidAmount: string
}): Promise<{ status: 'paid' | 'cancelled'; existing: boolean }> {
  const note = checkedNote(input)
  const paid = input.decision === 'paid', amount = paid ? writtenAmount(input.paidAmount) : null
  const refusal = !paid ? null : !/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn) || Number.isNaN(Date.parse(input.paidOn)) ? 'customer_refund_paid_on_in_future' : amount === null ? 'customer_refund_amount_mismatch' : null
  if (refusal) throw new CustomerRefundError(refusal, FAULTS.get(refusal)!)
  const { data, error } = await rpc(input.companyId)('gridex_decide_customer_refund_v2', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_refund_id: input.refundId, p_actor_user_id: input.actorUserId,
    p_decision: input.decision, p_note: note, p_paid_on: paid ? input.paidOn : null, p_paid_amount: amount,
  })
  if (error) raise(error)
  const row = (data ?? {}) as Row
  if (row.status !== input.decision || typeof row.existing !== 'boolean') throw new Error('customer_refund_receipt_invalid')
  return { status: input.decision, existing: row.existing }
}

/** Opens a cancelled refund again. The database counts what is left to pay back and refuses when nothing is. */
export async function reopenCustomerRefund(input: {
  companyId: string; customerId: string; refundId: string; actorUserId: string; note: string
}): Promise<{ amountIncVat: number; existing: boolean }> {
  const note = checkedNote(input)
  const { data, error } = await rpc(input.companyId)('gridex_reopen_customer_refund_v1', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_refund_id: input.refundId, p_actor_user_id: input.actorUserId, p_note: note,
  })
  if (error) raise(error)
  const row = (data ?? {}) as Row, amount = priceNumber(row.amountIncVat)
  if (row.status !== 'open' || typeof row.existing !== 'boolean' || amount === null || !(amount > 0)) throw new Error('customer_refund_receipt_invalid')
  return { amountIncVat: amount, existing: row.existing }
}

const REFUND_WARNING_DAYS = 3

/** Daily, per company: money that must be back with the customer within a few days, or already should be. The same alert is updated, not repeated. */
export async function alertRefundsNearLastDay(companyId: string, now: Date): Promise<number> {
  const { data, error } = await tenantSelect(companyId, 'customer_operation_tasks', 'id,due_at').in('task_type', ['customer_refund', 'invoice_payment_check'])
    .in('status', ['open', 'in_progress', 'blocked']).lte('due_at', new Date(now.getTime() + (REFUND_WARNING_DAYS + 1) * 86_400_000).toISOString()).limit(1000)
  if (error) throw error
  const due = ((data ?? []) as unknown as Row[]).map(row => Date.parse(String(row.due_at)))
  if (due.length === 0) return 0
  const passed = due.filter(day => day <= now.getTime()).length
  await createDashboardAlert({
    companyId, alertType: 'customer_refund_last_day', severity: passed > 0 ? 'critical' : 'warning', source: 'invoice_deadline_control', title: 'Pengar ska tillbaka till kunder',
    message: `${due.length} ${due.length === 1 ? 'uppgift' : 'uppgifter'} om återbetalning har sista dag inom ${REFUND_WARNING_DAYS} dagar eller har passerat den${passed > 0 ? ` (${passed} har passerat)` : ''}. Öppna Uppgifter och betala ut, eller kontrollera om kunden har betalat.`,
  })
  return due.length
}

/** Daily, per company: a refund with a staff task for every credit that no later invoice can carry. */
export async function openCreditRefundTasks(companyId: string): Promise<number> {
  const { data, error } = await rpc(companyId)('gridex_open_credit_refund_tasks_v1', { p_company_id: companyId })
  if (error) {
    // Between the deploy of the code and of the migration.
    if (error.code === 'PGRST202' || error.code === '42883') return 0
    throw error
  }
  if (!Number.isSafeInteger(data)) throw new Error('customer_refund_control_invalid')
  return Number(data)
}
