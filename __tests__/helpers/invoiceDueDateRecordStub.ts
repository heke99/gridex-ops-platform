import { requiredInvoiceDueDate, verifiedRecordedDueDate } from '@/lib/billing/invoicePaymentPeriod'

// Owner decision 2026-12-03: billing tests that do not exercise documented deviations stub the database record of
// gridex_freeze_invoice_due_date_v1 (20261203100600) as "no deviation" and keep the application-side check.
// The real recording is proven in invoice-consumer-due-day-deviation-sql.test.ts.
export function noDueDayDeviation() {
  return {
    recordInvoiceDueDateAtSend: async (input: { sendDate: string; paymentDays: number; consumer: boolean }) =>
      verifiedRecordedDueDate({ ...input, recorded: {
        sendDate: input.sendDate,
        rule: input.consumer ? 'consumer_earliest_28th' : 'business_term',
        dueDate: requiredInvoiceDueDate(input),
      } }),
  }
}
