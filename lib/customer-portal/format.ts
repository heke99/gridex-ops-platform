import type { CustomerConsumptionReviewReason } from '@/lib/customer-portal/types'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

/** Established customer-visible invoice statuses shared by web and API readers. */
export const PORTAL_PUBLISHED_INVOICE_STATUSES = [
  'issued', 'sent', 'paid', 'overdue', 'cancelled', 'credited',
] as const

export function formatSek(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return new Intl.NumberFormat('sv-SE', {
    style: 'currency',
    currency: 'SEK',
    maximumFractionDigits: 2,
  }).format(value)
}

export function formatInvoiceMoney(value: number | null | undefined, currency: string | null | undefined): string {
  if (currency == null || currency === 'SEK') return formatSek(value)
  if (typeof value !== 'number' || !Number.isFinite(value) || !/^[A-Z]{3}$/.test(currency)) return '—'
  return new Intl.NumberFormat('sv-SE', { style: 'currency', currency }).format(value)
}

/**
 * The credit line shown on a portal invoice. QB8-1 (owner decision 2026-12-19): a credit note issued against
 * an invoice is never shown on, nor subtracted from, that invoice; the credit appears only on the invoice
 * where it is deducted, as "Avdragna kreditnotor: … · Att betala: …". Null when nothing was deducted.
 */
export function portalInvoiceCreditLine(invoice: {
  credit_deducted_amount?: number | null
  amount_to_pay?: number | null
  currency: string | null | undefined
}): string | null {
  return portalInvoiceDeductionSummary(invoice)
}

/**
 * QB6-4: one line per credit note deducted on the invoice, e.g.
 * "Avdrag kreditnota KR-000001 (faktura F-1001): −145,00 kr". Released deductions (cancelled invoice) are marked.
 */
export function portalInvoiceDeductionLines(invoice: {
  deducted_credit_notes?: Array<{ creditNumber: string; originalInvoiceNumber: string; amountIncVat: number; released: boolean }> | null
  currency: string | null | undefined
}): string[] {
  return (invoice.deducted_credit_notes ?? []).map(note =>
    `Avdrag kreditnota ${note.creditNumber} (faktura ${note.originalInvoiceNumber}): −${formatInvoiceMoney(note.amountIncVat, invoice.currency)}`
    + (note.released ? ' · frigjord, dras på en senare faktura' : ''))
}

/** QB6-4: "Avdragna kreditnotor: … · Att betala: …" when credit notes were deducted, otherwise null. */
export function portalInvoiceDeductionSummary(invoice: {
  credit_deducted_amount?: number | null
  amount_to_pay?: number | null
  currency: string | null | undefined
}): string | null {
  const deducted = invoice.credit_deducted_amount
  const toPay = invoice.amount_to_pay
  if (typeof deducted !== 'number' || !Number.isFinite(deducted) || deducted <= 0
    || typeof toPay !== 'number' || !Number.isFinite(toPay)) return null
  return `Avdragna kreditnotor: ${formatInvoiceMoney(deducted, invoice.currency)} · Att betala: ${formatInvoiceMoney(toPay, invoice.currency)}`
}

export const PORTAL_CONSUMPTION_BOUNDARY_NOTICE =
  'Summan för månaden kan inte räknas ut exakt eftersom ett mätvärde gäller över månadsskiftet eller över start eller slut för vår leverans.'

export const PORTAL_CONSUMPTION_REVIEW_NOTICES: Record<CustomerConsumptionReviewReason, string> = {
  coverage_gap: 'Mätvärden saknas för delar av månaden.',
  reading_overlap: 'Några mätvärden behöver kontrolleras. Summan kan ändras.',
  supply_unconfirmed: 'Vi har inte kunnat bekräfta alla perioder då vi levererat el till dig. Vi visar bara förbrukning för de perioder som är bekräftade.',
}

export function formatKwh(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return `${new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 2 }).format(value)} kWh`
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return stockholmDateForInstant(date)
}

export function formatPeriod(start?: string | null, end?: string | null): string {
  if (!start && !end) return '—'
  return `${formatDate(start)} – ${formatDate(end)}`
}

export function isCancelledOrCreditedInvoice(status: string): boolean {
  return status === 'cancelled' || status === 'credited'
}

export function invoiceStatusLabel(status: string): string {
  if (status === 'draft') return 'Utkast'
  if (status === 'issued') return 'Utfärdad'
  if (status === 'sent') return 'Skickad'
  if (status === 'paid') return 'Betald'
  if (status === 'overdue') return 'Förfallen'
  if (status === 'cancelled') return 'Makulerad'
  if (status === 'credited') return 'Krediterad'
  return status
}

export function invoiceStatusTone(status: string): string {
  if (status === 'paid') return 'border-emerald-200 bg-emerald-50 text-emerald-700'
  if (status === 'overdue') return 'border-red-200 bg-red-50 text-red-700'
  if (isCancelledOrCreditedInvoice(status)) {
    return 'border-slate-200 bg-slate-50 text-slate-600'
  }
  return 'border-emerald-200 bg-emerald-50 text-emerald-700'
}

/** Customer-facing reading type; stored provider codes are never shown raw (OPS-1711-06). */
export function meteringReadingTypeLabel(value: string | null | undefined): string {
  const type = value?.trim().toLowerCase()
  if (type === 'consumption') return 'Förbrukning'
  if (type === 'production') return 'Produktion'
  if (type === 'estimated') return 'Uppskattad förbrukning'
  if (type === 'adjustment') return 'Justering'
  return type ? 'Okänd mättyp' : 'Mättyp ej angiven'
}

/** Customer-facing quality status; unknown codes get a neutral label (OPS-1711-06). */
export function meteringQualityLabel(value: string | null | undefined): string {
  const quality = value?.trim().toLowerCase()
  if (quality === 'measured' || quality === 'actual') return 'Uppmätt värde'
  if (quality === 'estimated') return 'Uppskattat värde'
  if (quality === 'calculated') return 'Beräknat värde'
  if (quality === 'preliminary' || quality === 'temp' || quality === 'temporary') return 'Preliminärt värde'
  if (quality === 'corrected') return 'Korrigerat värde'
  return quality ? 'Okänd kvalitet' : 'Kvalitet ej angiven'
}
