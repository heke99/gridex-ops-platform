import type { CustomerConsumptionReviewReason } from '@/lib/customer-portal/types'
import { invoicePeriodLastDay } from '@/lib/billing/invoicePeriodDisplay'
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

/** One portal line for a credited invoice; null when nothing has been credited. */
export function portalInvoiceCreditLine(invoice: {
  credited_amount?: number | null
  remaining_amount?: number | null
  metering_credit?: boolean
  currency: string | null | undefined
}): string | null {
  const credited = invoice.credited_amount
  if (typeof credited !== 'number' || !Number.isFinite(credited) || credited <= 0) return null
  const amounts = `Krediterat: ${formatInvoiceMoney(credited, invoice.currency)} · Kvar att betala: ${formatInvoiceMoney(invoice.remaining_amount, invoice.currency)}`
  return invoice.metering_credit === true && invoice.remaining_amount === 0
    ? `${amounts}. Nätbolaget har rättat mätvärdena för perioden.`
    : amounts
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

/** Fakturans period. Databasens slutdatum är dagen efter den sista dagen. */
export function formatInvoicePeriod(start?: string | null, end?: string | null): string {
  return formatPeriod(start, invoicePeriodLastDay(end))
}

export function isCancelledOrCreditedInvoice(status: string): boolean {
  return status === 'cancelled' || status === 'credited'
}

type CreditedInvoice = { status: string; credited_amount?: number | null; remaining_amount?: number | null }

/** Elen är krediterad men något är kvar att betala, till exempel det som produktionen har lagt till på fakturan. */
export function isPartlyCreditedInvoice(invoice: CreditedInvoice): boolean {
  return invoice.status === 'credited' && (invoice.credited_amount ?? 0) > 0 && (invoice.remaining_amount ?? 0) > 0
}

/** Fakturan är krediterad, men summorna har lästs och kunde inte läsas. Beloppet och statusen får då inte se säkra ut. */
export function isCreditUnreadable(invoice: CreditedInvoice): boolean {
  return invoice.status === 'credited' && invoice.credited_amount === null
}
export const CREDIT_UNREADABLE_LABEL = 'Krediterat belopp kunde inte läsas'

/** Makulerad, eller krediterad utan något kvar att betala. */
export function isClosedInvoice(invoice: CreditedInvoice): boolean {
  return isCancelledOrCreditedInvoice(invoice.status) && !isPartlyCreditedInvoice(invoice)
}

export function invoiceStatusLabel(status: string): string {
  if (status === 'draft') return 'Utkast'
  if (status === 'issued') return 'Utfärdad'
  if (status === 'sent') return 'Skickad'
  if (status === 'paid') return 'Betald'
  if (status === 'overdue') return 'Förfallen'
  if (status === 'cancelled') return 'Makulerad'
  if (status === 'credited') return 'Krediterad'
  if (status === 'void') return 'Ogiltig'
  if (status === 'failed') return 'Fakturan kunde inte hanteras. Kontakta kundservice.'
  return 'Okänd fakturastatus. Kontakta kundservice.'
}

/** Det kunden ska betala. Utan produktion är det fakturans belopp. */
export function portalInvoiceAmount(invoice: { amount_inc_vat: number | null; amount_to_pay?: number | null }): number | null {
  return invoice.amount_to_pay ?? invoice.amount_inc_vat
}

/** Beloppet i listor: det som är kvar att betala på en delvis krediterad faktura, annars fakturans belopp. */
export function portalInvoiceListAmount(invoice: CreditedInvoice & { amount_inc_vat: number | null; amount_to_pay?: number | null }): number | null {
  if (isCreditUnreadable(invoice)) return null
  return isPartlyCreditedInvoice(invoice) ? invoice.remaining_amount ?? null : portalInvoiceAmount(invoice)
}

/** Inget att betala: fakturan är reglerad med kundens egen produktion. */
export function isSettledByProduction(invoice: { status: string; amount_to_pay?: number | null }): boolean {
  return invoice.amount_to_pay === 0 && !isCancelledOrCreditedInvoice(invoice.status)
}

/** Fakturan är bestridd och inte avslutad på annat sätt. */
export function isDisputedInvoice(invoice: CreditedInvoice & { disputed?: boolean }): boolean {
  return invoice.disputed === true && !isCancelledOrCreditedInvoice(invoice.status)
}

export function portalInvoiceStatusLabel(invoice: CreditedInvoice & { amount_to_pay?: number | null; disputed?: boolean }): string {
  if (isCreditUnreadable(invoice)) return CREDIT_UNREADABLE_LABEL
  if (isPartlyCreditedInvoice(invoice)) return 'Delvis krediterad'
  if (isDisputedInvoice(invoice)) return 'Bestridd'
  return isSettledByProduction(invoice) ? 'Reglerad med produktion' : invoiceStatusLabel(invoice.status)
}

export function portalInvoiceStatusTone(invoice: CreditedInvoice & { disputed?: boolean }): string {
  return isDisputedInvoice(invoice) ? 'border-amber-200 bg-amber-50 text-amber-800' : invoiceStatusTone(invoice.status)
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
