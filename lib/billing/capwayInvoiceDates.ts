import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { paymentPeriodDays } from '@/lib/billing/invoicePaymentPeriod'

/**
 * FK-04 (C2): invoice date and due date sent to Capway are Swedish calendar days.
 *
 * The invoice date is the day the invoice is sent in Swedish time, and the due date is exactly the
 * due day recorded at send (`invoice_due_date_rule_records`). Both are written as that calendar day
 * at 12:00 UTC, which is the same calendar day in UTC (what the database reads with left(…, 10)
 * into `customer_invoices.due_date`) and in Swedish time (13:00 or 14:00). A send at 00:30 Swedish
 * time therefore no longer moves either date one day back, and a consumer due date on the 28th stays
 * on the 28th. The exact send instant is kept separately (`sent_at`, `provider_confirmed_at`).
 */
export function swedishCalendarDayAtNoonUtc(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate) || stockholmDateForInstant(`${isoDate}T12:00:00.000Z`) !== isoDate) {
    throw new Error('Fakturadatum kan inte uttryckas som svensk kalenderdag.')
  }
  return `${isoDate}T12:00:00.000Z`
}

export function capwayInvoiceDates(input: { sendInstant: string; sendDate: string; dueDay: string }) {
  if (stockholmDateForInstant(input.sendInstant) !== input.sendDate) {
    throw new Error('Utskicksdagen stämmer inte med svensk tid för utskicket.')
  }
  const paymentDays = paymentPeriodDays(input.sendDate, input.dueDay)
  if (!Number.isInteger(paymentDays) || paymentDays <= 0) throw new Error('Förfallodagen måste ligga efter fakturadatum.')
  return {
    invoiceDate: swedishCalendarDayAtNoonUtc(input.sendDate),
    dueDate: swedishCalendarDayAtNoonUtc(input.dueDay),
    paymentDays,
  }
}
