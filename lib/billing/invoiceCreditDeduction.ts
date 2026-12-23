import { priceNumber } from '@/lib/pricing/priceNumber'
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
  return priceNumber(invoice.amount_to_pay_inc_vat) ?? priceNumber(invoice.amount_inc_vat)
}

/** QB8-3: the invoice's stored amount to pay and what is already credited on it (inc. VAT). */
export type SingleCreditCap = {
  amount_inc_vat: number | string | null
  amount_to_pay_inc_vat: number | string | null
  /** Credited on the invoice so far; null when not read (no deduction) or not readable. */
  credited_amount_inc_vat?: number | null
}

/**
 * The most a new credit note may take back on an invoice with deducted credit notes: its whole amount minus what is
 * already credited, never below 0 (20261231998100). The earlier deduction was the customer's own money and stays used, so
 * nothing is given back twice. Null when the invoice has no deduction (the database's ordinary per-line and total caps
 * apply) or the credited sum is unknown.
 */
export function singleCreditMaxCreditable(invoice: SingleCreditCap | null | undefined): number | null {
  const toPay = priceNumber(invoice?.amount_to_pay_inc_vat)
  const total = priceNumber(invoice?.amount_inc_vat)
  const credited = priceNumber(invoice?.credited_amount_inc_vat)
  if (toPay === null || total === null || credited === null) return null
  return Math.max(Math.round((total - credited) * 100), 0) / 100
}

/**
 * QB8-3: true when a single-invoice credit request certainly exceeds what is left to credit on an
 * invoice with deducted credit notes. The database enforces the cap; only decidable cases
 * are refused here (nothing left to credit, or the requested amounts ex. VAT alone exceed the maximum).
 */
export function singleCreditExceedsAmountToPay(
  invoice: SingleCreditCap | null | undefined,
  lines: ReadonlyArray<{ amount_ex_vat?: string | null }> | undefined,
): boolean {
  const total = priceNumber(invoice?.amount_inc_vat)
  if (priceNumber(invoice?.amount_to_pay_inc_vat) === null || total === null) return false
  const max = singleCreditMaxCreditable(invoice) ?? total
  if (max <= 0) return true
  const requested = (lines ?? []).map(line => priceNumber(line.amount_ex_vat))
  if (requested.length === 0 || requested.some(value => value === null)) return false
  const requestedCents = requested.reduce<number>((sum, value) => sum + Math.round((value as number) * 100), 0)
  return requestedCents > Math.round(max * 100)
}

type CreditCapRow = { id: string; amount_inc_vat: number | string | null; amount_to_pay_inc_vat: number | string | null }
type CreditCapSelect = {
  eq: (column: string, value: string) => {
    maybeSingle: () => PromiseLike<{ data: CreditCapRow | null; error: { code?: string; message?: string } | null }>
  }
}

/**
 * QB8-3: the invoice's own total and stored amount to pay, read within one company, and, when credit notes
 * were deducted on it, what is already credited (company-scoped v2 read). Null when not found there.
 */
export async function readSingleCreditCap(companyId: string, invoiceId: string): Promise<(CreditCapRow & SingleCreditCap) | null> {
  const select = tenantDb(companyId).from('customer_invoices')
    .select('id,amount_inc_vat,amount_to_pay_inc_vat') as CreditCapSelect
  const { data, error } = await select.eq('id', invoiceId).maybeSingle()
  if (error) throw error
  if (!data || priceNumber(data.amount_to_pay_inc_vat) === null) return data
  const totals = await readInvoiceCreditTotalsV2(companyId, [invoiceId])
  return { ...data, credited_amount_inc_vat: totals?.get(invoiceId)?.credited_amount ?? null }
}

export function parseInvoiceCreditTotalsRow(row: Row): InvoiceCreditTotalsV2 | null {
  const credited = priceNumber(row.credited_amount_inc_vat)
  if (typeof row.invoice_id !== 'string' || credited === null) return null
  const deducted = priceNumber(row.credit_deducted_inc_vat)
  const toPay = priceNumber(row.amount_to_pay_inc_vat)
  const consistent = (deducted === null) === (toPay === null)
  return {
    credited_amount: credited,
    remaining_amount: priceNumber(row.remaining_amount_inc_vat),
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
