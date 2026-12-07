import { supabaseService } from '@/lib/supabase/service'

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

/** Adds credited_amount and remaining_amount to each invoice row with one batched read. */
export async function withInvoiceCreditTotals<Row extends { id?: unknown }>(
  companyId: string,
  rows: Row[],
): Promise<Array<Row & { credited_amount: number | null; remaining_amount: number | null }>> {
  const ids = rows.map(row => row.id).filter((value): value is string => typeof value === 'string')
  const totals = await readInvoiceCreditTotals(companyId, ids)
  return rows.map(row => {
    const found = typeof row.id === 'string' ? totals?.get(row.id) : undefined
    return { ...row, credited_amount: found?.credited_amount ?? null, remaining_amount: found?.remaining_amount ?? null }
  })
}
