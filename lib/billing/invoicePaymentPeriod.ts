import { addCalendarDays, stockholmDateForInstant, strictIsoDate } from '@/lib/time/stockholm'

/**
 * Owner decision 2026-12-03: the customer's payment period is counted from the day the invoice is actually sent.
 * Every invoice gets at least 20 days. Consumer invoices (Elhandel 2025 K, point 4.1) fall due no earlier than the
 * 28th of the due month: when send date + term lands before the 28th, the due date moves to the 28th of that month.
 * A longer agreed term always wins because the later date is kept. The database twin is
 * public.gridex_invoice_required_due_date_v1 (20261203100400) and both must agree.
 * A documented deviation for the customer (public.invoice_due_day_deviations, 20261203100600) skips only the move to
 * the 28th; the 20-day minimum from the send date always holds (twin: gridex_invoice_required_due_date_v2).
 */
export const INVOICE_MINIMUM_PAYMENT_DAYS = 20
export const CONSUMER_EARLIEST_DUE_DAY_OF_MONTH = 28

/** Only an explicit business customer uses the business rule; unknown or other types get the stricter consumer rule. */
export function isConsumerInvoiceCustomer(customer: { customer_type?: unknown } | null | undefined): boolean {
  return customer?.customer_type !== 'business'
}

function calendarDay(value: unknown): value is string {
  try { return strictIsoDate(value) === value } catch { return false }
}

export function requiredInvoiceDueDate(input: {
  sendDate: string
  paymentDays: number
  consumer: boolean
  /** An active documented deviation from the 28th main rule applies to this customer on the send date. */
  documentedDeviation?: boolean
}): string {
  if (!calendarDay(input.sendDate) || !Number.isSafeInteger(input.paymentDays) || input.paymentDays < 0) {
    throw new Error('Förfallodagen kan inte beräknas utan giltigt utskicksdatum och betalvillkor.')
  }
  const due = addCalendarDays(input.sendDate, Math.max(input.paymentDays, INVOICE_MINIMUM_PAYMENT_DAYS))
  strictIsoDate(due)
  if (!input.consumer || input.documentedDeviation === true || Number(due.slice(8, 10)) >= CONSUMER_EARLIEST_DUE_DAY_OF_MONTH) return due
  return `${due.slice(0, 8)}${CONSUMER_EARLIEST_DUE_DAY_OF_MONTH}`
}

export type InvoiceDueDateRule = 'business_term' | 'consumer_earliest_28th' | 'consumer_documented_deviation'

/**
 * Checks a due date recorded by the database at send against the same rule here. A recorded deviation may only
 * remove the move to the 28th; any other difference (or a date under 20 days) is refused.
 */
export function verifiedRecordedDueDate(input: {
  sendDate: string
  paymentDays: number
  consumer: boolean
  recorded: { dueDate?: unknown; rule?: unknown; sendDate?: unknown } | null | undefined
}): string {
  const rule = input.recorded?.rule
  const documentedDeviation = rule === 'consumer_documented_deviation'
  const expectedRule: InvoiceDueDateRule = !input.consumer ? 'business_term' : documentedDeviation ? rule : 'consumer_earliest_28th'
  const expected = requiredInvoiceDueDate({ ...input, documentedDeviation })
  if (input.recorded?.sendDate !== input.sendDate || rule !== expectedRule || input.recorded?.dueDate !== expected) {
    throw new Error('Förfallodagen som registrerades vid utskicket stämmer inte med betalningsvillkoren.')
  }
  return expected
}

/** Whole calendar days from send date to due date, for providers that take a payment condition in days. */
export function paymentPeriodDays(sendDate: string, dueDate: string): number {
  if (!calendarDay(sendDate) || !calendarDay(dueDate)) {
    throw new Error('Betalningstiden kräver giltiga kalenderdatum.')
  }
  return Math.round((Date.parse(`${dueDate}T00:00:00Z`) - Date.parse(`${sendDate}T00:00:00Z`)) / 86_400_000)
}

export const INVOICE_PAYMENT_PERIOD_TOO_SHORT = 'invoice_payment_period_too_short'

/** Reads the required due date the database attaches to invoice_payment_period_too_short. */
export function paymentPeriodTooShortMessage(error: { message?: string; details?: string | null } | null | undefined): string | null {
  if (error?.message !== INVOICE_PAYMENT_PERIOD_TOO_SHORT) return null
  let required: string | null = null
  try {
    const parsed = JSON.parse(error.details ?? '') as { requiredDueDate?: unknown }
    if (calendarDay(parsed.requiredDueDate)) required = parsed.requiredDueDate
  } catch { /* the stable message below still blocks the approval */ }
  return required
    ? `Fakturans betalningstid är kortare än den som gäller. Förfallodagen måste vara tidigast ${required} om fakturan skickas i dag. Uppdatera utkastet och attestera igen.`
    : 'Fakturans betalningstid är kortare än den som gäller. Uppdatera utkastet och attestera igen.'
}

/**
 * Databasen sparar fakturaperiodens slut som dagen efter den sista dagen (november: 2026-11-01 till
 * 2026-12-01). Kunden, handläggaren och fakturapartnern ska se den sista dagen (2026-11-30).
 * Allt som visar eller skriver ut perioden går genom den här funktionen; sparade rader ändras inte.
 */
export function invoicePeriodLastDay(end: string | null | undefined): string | null {
  if (!end) return null
  const day = /^\d{4}-\d{2}-\d{2}$/.test(end) ? end : null
  if (day) return addCalendarDays(day, -1)
  const instant = new Date(end)
  return Number.isNaN(instant.getTime()) ? end : stockholmDateForInstant(new Date(instant.getTime() - 1))
}
