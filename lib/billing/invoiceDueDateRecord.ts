import { supabaseService } from '@/lib/supabase/service'
import { verifiedRecordedDueDate } from '@/lib/billing/invoicePaymentPeriod'

/**
 * Owner decision 2026-12-03: records the due-date rule applied at send (incl. any documented deviation from the 28th
 * main rule) on the company's own invoice and returns the recorded due date, checked against the same rule here.
 */
export async function recordInvoiceDueDateAtSend(input: {
  companyId: string
  invoiceId: string
  sendDate: string
  paymentDays: number
  consumer: boolean
}): Promise<string> {
  const { data, error } = await supabaseService.rpc('gridex_freeze_invoice_due_date_v1', {
    p_company: input.companyId,
    p_invoice: input.invoiceId,
    p_send_date: input.sendDate,
    p_payment_days: input.paymentDays,
    p_consumer: input.consumer,
  })
  if (error) throw error
  return verifiedRecordedDueDate({ ...input, recorded: data as Record<string, unknown> | null })
}
