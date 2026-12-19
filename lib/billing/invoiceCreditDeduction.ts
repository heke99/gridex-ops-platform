import { tenantDb } from '@/lib/supabase/tenantDb'

// QB6-4 (owner decision 2026-12-19): credit notes deducted on an invoice and the amount left to pay.
// The invoice keeps its own total; the database stores the deduction and the amount to pay on the
// customer invoice (credit_deducted_inc_vat, amount_to_pay_inc_vat) in the same transaction as the
// allocation. public.gridex_invoice_credit_totals_v2 returns them with the deducted notes, one
// batched call per page, always scoped to one company.

export type DeductedCreditNote = {
  creditNumber: string
  originalInvoiceNumber: string
  /** Deducted on this invoice, inc. VAT, positive. */
  amountIncVat: number
  /** True when the invoice was cancelled and the deduction was released to a later invoice. */
  released: boolean
}

export type InvoiceCreditTotalsV2 = {
  credited_amount: number
  remaining_amount: number | null
  credit_deducted_amount: number | null
  amount_to_pay: number | null
  deducted_credit_notes: DeductedCreditNote[]
}

type Row = Record<string, unknown>

function amount(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** Strict reader of the deducted notes; anything unexpected yields no list rather than a wrong one. */
export function parseDeductedCreditNotes(value: unknown): DeductedCreditNote[] {
  if (!Array.isArray(value)) return []
  const notes: DeductedCreditNote[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
    const note = raw as Row
    const deducted = typeof note.amountIncVat === 'string' && /^[0-9]{1,12}\.[0-9]{2}$/.test(note.amountIncVat)
      ? Number(note.amountIncVat) : null
    if (typeof note.creditNumber !== 'string' || !/^KR-[0-9]{6,}$/.test(note.creditNumber)
      || typeof note.originalInvoiceNumber !== 'string' || !note.originalInvoiceNumber.trim()
      || deducted === null || !(deducted > 0) || typeof note.released !== 'boolean') return []
    notes.push({ creditNumber: note.creditNumber, originalInvoiceNumber: note.originalInvoiceNumber.trim(),
      amountIncVat: deducted, released: note.released })
  }
  return notes
}

/**
 * The amount the customer is asked to pay: the stored amount to pay when credit notes were deducted,
 * otherwise the invoice's own total. Never derived by subtracting in the client.
 */
export function invoiceAmountToPay(invoice: { amount_inc_vat?: unknown; amount_to_pay_inc_vat?: unknown } | null | undefined): number | null {
  if (!invoice) return null
  return amount(invoice.amount_to_pay_inc_vat) ?? amount(invoice.amount_inc_vat)
}

/**
 * QB8-3 (owner decision 2026-12-19): a credit note on an invoice with deducted credit notes is capped at
 * the amount to pay; crediting more would hand the earlier deduction back a second time. The database
 * enforces the cap (20261219380000). True when a single-invoice credit request certainly exceeds what the customer was charged on an
 * invoice with deducted credit notes. Only decidable cases are refused here (nothing left to pay, or the
 * requested amounts ex. VAT alone exceed the amount to pay); the database decides the rest.
 */
export function singleCreditExceedsAmountToPay(
  invoice: { amount_inc_vat?: unknown; amount_to_pay_inc_vat?: unknown } | null | undefined,
  lines: ReadonlyArray<{ amount_ex_vat?: string | null }> | undefined,
): boolean {
  const toPay = amount(invoice?.amount_to_pay_inc_vat)
  if (toPay === null) return false
  if (toPay <= 0) return true
  const requested = (lines ?? []).map(line => amount(line.amount_ex_vat))
  if (requested.length === 0 || requested.some(value => value === null)) return false
  const requestedCents = requested.reduce<number>((sum, value) => sum + Math.round((value as number) * 100), 0)
  return requestedCents > Math.round(toPay * 100)
}

type CreditCapRow = { id: string; amount_inc_vat: number | string | null; amount_to_pay_inc_vat: number | string | null }
type CreditCapSelect = {
  eq: (column: string, value: string) => {
    maybeSingle: () => PromiseLike<{ data: CreditCapRow | null; error: { code?: string; message?: string } | null }>
  }
}

/** QB8-3: the invoice's own total and stored amount to pay, read within one company; null when not found there. */
export async function readSingleCreditCap(companyId: string, invoiceId: string): Promise<CreditCapRow | null> {
  const select = tenantDb(companyId).from('customer_invoices')
    .select('id,amount_inc_vat,amount_to_pay_inc_vat') as CreditCapSelect
  const { data, error } = await select.eq('id', invoiceId).maybeSingle()
  if (error) throw error
  return data
}

export function parseInvoiceCreditTotalsRow(row: Row): InvoiceCreditTotalsV2 | null {
  const credited = amount(row.credited_amount_inc_vat)
  if (typeof row.invoice_id !== 'string' || credited === null) return null
  const deducted = amount(row.credit_deducted_inc_vat)
  const toPay = amount(row.amount_to_pay_inc_vat)
  const consistent = (deducted === null) === (toPay === null)
  return {
    credited_amount: credited,
    remaining_amount: amount(row.remaining_amount_inc_vat),
    credit_deducted_amount: consistent ? deducted : null,
    amount_to_pay: consistent ? toPay : null,
    deducted_credit_notes: parseDeductedCreditNotes(row.deducted_credit_notes),
  }
}

const MAX_INVOICES_PER_CALL = 500

function isMissingFunction(error: { code?: string; message?: string }) {
  return error.code === 'PGRST202' || error.code === '42883'
    || /could not find the function|function .* does not exist/i.test(error.message ?? '')
}

/**
 * Credit totals and deductions keyed by invoice id, or null when the v2 read function is not deployed yet.
 */
export async function readInvoiceCreditTotalsV2(
  companyId: string,
  invoiceIds: readonly string[],
): Promise<Map<string, InvoiceCreditTotalsV2> | null> {
  const ids = Array.from(new Set(invoiceIds))
  const totals = new Map<string, InvoiceCreditTotalsV2>()
  if (ids.length === 0) return totals
  if (ids.length > MAX_INVOICES_PER_CALL) throw new Error('invoice_credit_totals_input_invalid')
  // Company-scoped by its arguments; only callable by the service role. Not in the generated types yet.
  const db = tenantDb(companyId).unscoped()
  const rpc = db.rpc.bind(db) as unknown as (name: string, args: Row) =>
    PromiseLike<{ data: Row[] | null; error: { code?: string; message?: string } | null }>
  const { data, error } = await rpc('gridex_invoice_credit_totals_v2', { p_company_id: companyId, p_invoice_ids: ids })
  if (error) {
    if (isMissingFunction(error)) return null
    throw error
  }
  for (const row of data ?? []) {
    const parsed = parseInvoiceCreditTotalsRow(row)
    if (parsed) totals.set(row.invoice_id as string, parsed)
  }
  return totals
}
