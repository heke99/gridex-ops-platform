import { formatInvoiceMoney } from '@/lib/format/money'

// QB8 (owner decisions 2026-12-19): the one place that words credit notes, deductions and amounts to pay.
// The customer portal (list and detail), the customer API's view helpers, the staff invoice view, the
// customer card's credit view and the credit route all use these texts so every view agrees:
//   * an original invoice always shows its full amount to pay; a credit note against it is not shown there;
//   * the credit is shown on the invoice where it is deducted: one "Avdrag" line per credit note and the
//     amount to pay ("Att betala");
//   * a credit note on an invoice with deductions is capped at that invoice's whole amount (the deduction stays used).
// QB21 (owner decision 2026-12-20): every credit note on a sent invoice is deducted on the next invoice on every
// delivery path (Capway direct and sale, the neutral invoice file, Nordfin), whichever path the original went.
// QB22 (owner decision 2026-12-20): a credit note whose original the provider itself credited is deducted once
// staff have reviewed the case and approved the deduction.

export const AMOUNT_TO_PAY_LABEL = 'Att betala'
export const INVOICE_AMOUNT_LABEL = 'Fakturabelopp'
export const PENDING_CREDIT_TITLE = 'Kredit till nästa faktura'
export const PENDING_CREDIT_REMAINING_LABEL = 'Kvarstående att dra av'

export type DeductionNoteText = {
  creditNumber: string
  originalInvoiceNumber: string
  /** Deducted on the invoice, inc. VAT, positive. */
  amountIncVat: number
  released: boolean
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export const CREDIT_RELEASED_SUFFIX = ' · frigjord, dras på en senare faktura'

/** "Avdrag kreditnota KR-000001 (faktura F-1001)", for views that show the amount in its own column. */
export function creditDeductionLabel(note: Pick<DeductionNoteText, 'creditNumber' | 'originalInvoiceNumber'>): string {
  return `Avdrag kreditnota ${note.creditNumber} (faktura ${note.originalInvoiceNumber})`
}

/** "Avdrag kreditnota KR-000001 (faktura F-1001): −145,00 kr", marked when released by a cancellation. */
export function creditDeductionLineText(note: DeductionNoteText, currency?: string | null): string {
  return `${creditDeductionLabel(note)}: −${formatInvoiceMoney(note.amountIncVat, currency)}`
    + (note.released ? CREDIT_RELEASED_SUFFIX : '')
}

/** "Avdragna kreditnotor: 355,00 kr · Att betala: 145,00 kr" when credit notes were deducted, otherwise null. */
export function creditDeductionSummaryText(deducted: unknown, toPay: unknown, currency?: string | null): string | null {
  if (!finite(deducted) || deducted <= 0 || !finite(toPay)) return null
  return `Avdragna kreditnotor: ${formatInvoiceMoney(deducted, currency)} · ${AMOUNT_TO_PAY_LABEL}: ${formatInvoiceMoney(toPay, currency)}`
}

/**
 * What the customer is asked to pay on an invoice: the read model's remaining amount (the invoice's own amount
 * to pay after deductions on it, never reduced by credit notes issued against it), otherwise its total.
 */
export function invoiceAmountDue(invoice: { amount_inc_vat?: number | null; amount_to_pay?: number | null; remaining_amount?: number | null }): number | null {
  if (finite(invoice.amount_to_pay)) return invoice.amount_to_pay
  if (finite(invoice.remaining_amount)) return invoice.remaining_amount
  return finite(invoice.amount_inc_vat) ? invoice.amount_inc_vat : null
}

/** "Högst 300,00 kr kan krediteras (fakturans hela belopp minus redan krediterat)." */
export function creditableRemainingText(maxIncVat: number, currency?: string | null): string {
  return `Högst ${formatInvoiceMoney(Math.max(maxIncVat, 0), currency)} kan krediteras (fakturans hela belopp minus redan krediterat).`
}

/** The refusal when a credit note would exceed what is left to credit; names the maximum when known. */
export function creditCapExceededMessage(maxIncVat: number | null, currency?: string | null): string {
  const base = 'Krediten överstiger det som återstår att kreditera på fakturan.'
  if (maxIncVat === null || !Number.isFinite(maxIncVat)) return base
  if (maxIncVat <= 0) return `${base} Inget mer kan krediteras på fakturan.`
  return `${base} Högst ${formatInvoiceMoney(maxIncVat, currency)} kan krediteras.`
}

/**
 * How a credit note counts for deduction (QB22): automatically on a sent or disputed original; after staff review
 * and approval when the invoice provider itself credited the original; not at all without a confirmed send.
 */
export type CreditDeductionState = 'automatic' | 'approved' | 'awaiting_review' | 'not_sent'
  /** No later invoice can come: paid back instead, never both. */
  | 'no_upcoming_invoice' | 'refund_open' | 'refund_paid'
  /** To be paid back, but nobody has registered that the customer paid the invoice. */
  | 'awaiting_payment'

export const CREDIT_AWAITING_REVIEW_TEXT = 'Väntar på granskning'
export const CREDIT_DEDUCTION_APPROVE_LABEL = 'Granska och godkänn avdrag'
export const CREDIT_DEDUCTION_WITHDRAW_LABEL = 'Ångra godkännande'

/**
 * Status of a credit note on the customer card. Every path deducts (QB21); a note is only held when its original
 * invoice has no confirmed send, or the invoice provider itself credited it and staff have not yet approved the
 * deduction after review (QB22).
 */
export function pendingCreditStatusText(note: {
  remainingIncVat: number; deductedIncVat: number; deductible: boolean; deductionState?: CreditDeductionState
}): string {
  if (note.remainingIncVat <= 0) return 'Helt avdragen'
  if (note.deductionState === 'awaiting_review') return CREDIT_AWAITING_REVIEW_TEXT
  if (note.deductionState === 'refund_open') return 'Betalas tillbaka till kunden, dras inte av'
  if (note.deductionState === 'refund_paid') return 'Återbetald till kunden'
  if (note.deductionState === 'awaiting_payment') return 'Betalas tillbaka när kundens betalning är registrerad på fakturan'
  if (note.deductionState === 'no_upcoming_invoice') return 'Kunden får ingen fler faktura: beloppet ska betalas tillbaka'
  if (!note.deductible) return 'Väntar: originalfakturan har inget bekräftat utskick eller krediterades hos fakturaleverantören'
  return note.deductedIncVat > 0 ? 'Delvis avdragen, resten dras på nästa faktura' : 'Dras på nästa faktura'
}

/** "Godkänd för avdrag av Anna Andersson 2026-12-20", for a credit note staff approved after review (QB22). */
export function creditDeductionApprovedText(approval: { approvedByLabel: string; date: string }): string {
  return `Godkänd för avdrag av ${approval.approvedByLabel} ${approval.date}`
}

/** Why a deduction was released: the target invoice was cancelled, or Capway rejected the sale (QB21). */
export type CreditReleaseReason = 'target_invoice_cancelled' | 'target_item_cancelled' | 'capway_create_rejected'

/** One deduction of a credit note on the customer card, with the invoice it was deducted on. */
export function pendingCreditAllocationText(allocation: {
  targetInvoiceNumber: string | null; amountIncVat: number; date: string; released: boolean; releaseReason?: CreditReleaseReason | null
}, currency?: string | null): string {
  const invoice = allocation.targetInvoiceNumber ?? 'utan nummer'
  const why = allocation.releaseReason === 'capway_create_rejected' ? 'avvisad av Capway, inte skickad' : 'makulerad'
  return allocation.released
    ? `Frigjord ${allocation.date}: ${formatInvoiceMoney(allocation.amountIncVat, currency)} från faktura ${invoice} (${why})`
    : `Avdragen ${allocation.date}: ${formatInvoiceMoney(allocation.amountIncVat, currency)} på faktura ${invoice}`
}
