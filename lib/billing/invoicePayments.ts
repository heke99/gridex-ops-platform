import 'server-only'

import { isUndeployedSchemaError } from '@/lib/customer-operations/optionalCronStep'
import { writtenAmount } from '@/lib/billing/customerRefunds'
import { databaseRefusal, DatabaseRefusalError } from '@/lib/errors/databaseRefusals'
import { priceNumber } from '@/lib/pricing/priceNumber'
import { tenantDb } from '@/lib/supabase/tenantDb'
import type { InvoicePaymentStatus } from './invoicePaymentStatus'

// Payments that staff register on an invoice when the invoice provider does not report them (20261224999700). The database
// decides everything: the company, the right, what is left to pay, and what is to be paid back.

export const INVOICE_PAYMENT_PERMISSION = 'billing_adjustment.full_credit_decide'

type Row = Record<string, unknown>
type Rpc = (name: string, args: Row) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>

/** Company-bound by its arguments; only callable by the service role. Not in the generated types yet. */
function rpc(companyId: string): Rpc {
  const db = tenantDb(companyId).unscoped()
  return db.rpc.bind(db) as unknown as Rpc
}
const text = (value: unknown) => typeof value === 'string' && value ? value : null
function amountOf(value: unknown): number {
  const amount = priceNumber(value)
  if (amount === null) throw new Error('invoice_payment_receipt_invalid')
  return amount
}

/** Per invoice id; empty while the function is not deployed. */
export async function readInvoicePayments(companyId: string, invoiceIds: readonly string[]): Promise<Map<string, InvoicePaymentStatus>> {
  if (invoiceIds.length === 0) return new Map()
  const { data, error } = await rpc(companyId)('gridex_invoice_payments_v1', { p_company_id: companyId, p_invoice_ids: [...new Set(invoiceIds)] })
  if (error) {
    if (isUndeployedSchemaError(error)) return new Map()
    throw error
  }
  return new Map(((data ?? []) as Row[]).map(row => [String(row.invoice_id), {
    takesPayments: row.takes_payments === true, toPay: amountOf(row.to_pay_inc_vat), registered: amountOf(row.registered_inc_vat), paid: amountOf(row.paid_inc_vat), known: row.known === true,
    payments: (Array.isArray(row.payments) ? row.payments as Row[] : []).map(payment => ({
      id: String(payment.id), paidOn: String(payment.paidOn), amount: amountOf(payment.amountIncVat), reference: text(payment.reference), reversesId: text(payment.reversesId), reason: text(payment.reason),
      registeredByLabel: text(payment.registeredByLabel) ?? '', registeredAt: String(payment.registeredAt), reversed: payment.reversed === true,
    })),
  }]))
}

export type InvoicePaymentReceipt = { existing: boolean; paid: number; toPay: number; overpaid: number; refund: number; alreadyRefunded: boolean }

async function command(companyId: string, name: string, args: Row): Promise<InvoicePaymentReceipt> {
  const { data, error } = await rpc(companyId)(name, args)
  if (error) {
    const refusal = databaseRefusal(error)
    throw refusal ? new DatabaseRefusalError(refusal, error) : error
  }
  const row = (data ?? {}) as Row
  if (typeof row.existing !== 'boolean') throw new Error('invoice_payment_receipt_invalid')
  return { existing: row.existing, paid: amountOf(row.paidIncVat), toPay: amountOf(row.toPayIncVat), overpaid: amountOf(row.overpaidIncVat), refund: amountOf(row.refundIncVat), alreadyRefunded: row.alreadyRefunded === true }
}

const refuse = (code: string): never => { throw new DatabaseRefusalError(databaseRefusal({ message: code })!) }

export async function registerInvoicePayment(input: {
  companyId: string; invoiceId: string; actorUserId: string; requestKey: string; paidOn: string; amount: string; reference: string; allowOverpayment: boolean
}): Promise<InvoicePaymentReceipt> {
  const amount = writtenAmount(input.amount) ?? refuse('invoice_payment_input_invalid')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn) || Number.isNaN(Date.parse(input.paidOn))) refuse('invoice_payment_input_invalid')
  return command(input.companyId, 'gridex_register_invoice_payment_v1', {
    p_company_id: input.companyId, p_invoice_id: input.invoiceId, p_actor_user_id: input.actorUserId, p_request_key: input.requestKey, p_paid_on: input.paidOn, p_amount: amount,
    p_reference: input.reference.trim() || null, p_allow_overpayment: input.allowOverpayment,
  })
}

/** A wrong payment is taken back with an entry of its own; nothing is changed or deleted. */
export async function reverseInvoicePayment(input: { companyId: string; invoiceId: string; paymentId: string; actorUserId: string; reason: string }): Promise<InvoicePaymentReceipt> {
  if (!input.reason.trim()) refuse('invoice_payment_input_invalid')
  return command(input.companyId, 'gridex_reverse_invoice_payment_v1', {
    p_company_id: input.companyId, p_invoice_id: input.invoiceId, p_payment_id: input.paymentId, p_actor_user_id: input.actorUserId, p_reason: input.reason.trim(),
  })
}
