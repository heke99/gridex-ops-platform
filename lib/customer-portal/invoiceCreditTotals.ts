import { supabaseService } from '@/lib/supabase/service'
import { readInvoiceCreditTotalsV2, type DeductedCreditNote, type InvoiceCreditTotalsV2 } from '@/lib/billing/invoiceCreditDeduction'

// Credited and remaining amount (inc. VAT) per invoice, from the issued single-invoice
// credit notes (BILLNEG01.04). The credit notes are not readable by service_role, so
// public.gridex_invoice_credit_totals_v1 is the only read path: one batched call per
// page, always scoped to the caller's own company.

export type InvoiceCreditTotals = {
  credited_amount: number
  remaining_amount: number | null
}

type CreditTotalsRow = {
  invoice_id: string
  credited_amount_inc_vat: number | string | null
  remaining_amount_inc_vat: number | string | null
}

// The RPC is not in the generated database types until the next schema capture.
type CreditTotalsRpc = (
  name: 'gridex_invoice_credit_totals_v1',
  args: { p_company_id: string; p_invoice_ids: string[] },
) => PromiseLike<{ data: CreditTotalsRow[] | null; error: { code?: string; message?: string } | null }>

const MAX_INVOICES_PER_CALL = 500

function amount(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function isMissingFunction(error: { code?: string; message?: string }) {
  return error.code === 'PGRST202' || error.code === '42883'
    || /could not find the function|function .* does not exist/i.test(error.message ?? '')
}

/**
 * Returns credit totals keyed by invoice id, or null when the read function is not
 * deployed yet (the caller then omits the values instead of reporting 0).
 */
export async function readInvoiceCreditTotals(
  companyId: string,
  invoiceIds: readonly string[],
): Promise<Map<string, InvoiceCreditTotals> | null> {
  const ids = Array.from(new Set(invoiceIds))
  const totals = new Map<string, InvoiceCreditTotals>()
  if (ids.length === 0) return totals
  if (ids.length > MAX_INVOICES_PER_CALL) throw new Error('invoice_credit_totals_input_invalid')
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as CreditTotalsRpc
  const { data, error } = await rpc('gridex_invoice_credit_totals_v1', { p_company_id: companyId, p_invoice_ids: ids })
  if (error) {
    if (isMissingFunction(error)) return null
    throw error
  }
  for (const row of data ?? []) {
    const credited = amount(row.credited_amount_inc_vat)
    if (typeof row.invoice_id !== 'string' || credited === null) continue
    totals.set(row.invoice_id, { credited_amount: credited, remaining_amount: amount(row.remaining_amount_inc_vat) })
  }
  return totals
}

type CreditFields = {
  credited_amount: number | null
  remaining_amount: number | null
  /** QB6-4: only present on invoices where credit notes were deducted. */
  credit_deducted_amount?: number
  amount_to_pay?: number
  deducted_credit_notes?: DeductedCreditNote[]
}

/**
 * QB8-1 (owner decision 2026-12-19): what the customer is asked to pay on the invoice itself. A credit note
 * issued against an invoice never reduces it: the credit is shown only on the later invoice where it is
 * deducted. The stored amount to pay (after deductions on this invoice) wins, then the invoice's own total.
 */
function customerAmountToPay(row: { amount_inc_vat?: unknown }, found: InvoiceCreditTotals & Partial<InvoiceCreditTotalsV2>) {
  if (typeof found.amount_to_pay === 'number') return found.amount_to_pay
  const own = amount(row.amount_inc_vat)
  if (own !== null) return own
  // Rows read without their total: the read function's remaining amount plus what it subtracted.
  return found.remaining_amount === null ? null : Math.round((found.remaining_amount + found.credited_amount) * 100) / 100
}

/**
 * Adds credited_amount and remaining_amount to each invoice row with one batched read, and (QB6-4) the
 * credit notes deducted on the invoice and the amount to pay where there is a deduction. Falls back to
 * v1 (no deductions) until the v2 read function is deployed. remaining_amount is the invoice's own
 * amount to pay (QB8-1), never reduced by credit notes issued against it.
 */
export async function withInvoiceCreditTotals<Row extends { id?: unknown; amount_inc_vat?: unknown }>(
  companyId: string,
  rows: Row[],
): Promise<Array<Row & CreditFields>> {
  const ids = rows.map(row => row.id).filter((value): value is string => typeof value === 'string')
  const totals: Map<string, InvoiceCreditTotals & Partial<InvoiceCreditTotalsV2>> | null =
    await readInvoiceCreditTotalsV2(companyId, ids) ?? await readInvoiceCreditTotals(companyId, ids)
  return rows.map(row => {
    const found = typeof row.id === 'string' ? totals?.get(row.id) : undefined
    const deducted = found?.credit_deducted_amount
    const toPay = found?.amount_to_pay
    return {
      ...row,
      credited_amount: found?.credited_amount ?? null,
      remaining_amount: found ? customerAmountToPay(row, found) : null,
      ...(typeof deducted === 'number' && typeof toPay === 'number'
        ? { credit_deducted_amount: deducted, amount_to_pay: toPay, deducted_credit_notes: found?.deducted_credit_notes ?? [] }
        : {}),
    }
  })
}
