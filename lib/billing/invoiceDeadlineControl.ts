import { reviewFrequency, type EvidenceScope } from '@/lib/billing/invoiceCadence'
import { createDashboardAlert } from '@/lib/analytics/alerts'
import { supabaseService } from '@/lib/supabase/service'
import { addCalendarDays, stockholmDateForInstant } from '@/lib/time/stockholm'

/** Staff get the task this many days before the last day the law allows. */
export const INVOICE_DEADLINE_LEAD_DAYS = 21
const FIRST_WINDOW = '2026-01-01'

export type InvoiceCadenceCandidate = {
  supply_period_id: string; customer_id: string; metering_point_id: string; contract_id: string | null
  delivery_start: string; last_issued_on: string | null; consumer: boolean
}
export type InvoiceCadenceDeadline = { supply_period_id: string; window_start: string; last_day: string }

const later = (a: string, b: string) => a > b ? a : b

/**
 * Deliveries that need an invoice soon. The window starts with the latest issued invoice, or with the delivery when none
 * exists, and lasts three months. Gridex records only remotely read metering points; manual reading would allow twelve (förordning 2023:242 7 §; from 2027
 * förordning 2026:1522 12 kap.). The interval itself is decided by reviewFrequency in invoiceCadence.ts.
 */
export function invoiceCadenceDeadlines(companyId: string, today: string, candidates: readonly InvoiceCadenceCandidate[]): InvoiceCadenceDeadline[] {
  return candidates.flatMap(row => {
    const start = later(later(row.delivery_start, row.last_issued_on ?? row.delivery_start), FIRST_WINDOW)
    const scope: EvidenceScope = { role: 'DDQ', issuer: companyId, company: companyId, customer: row.customer_id,
      contract: row.contract_id ?? row.supply_period_id, point: row.metering_point_id, environment: 'production' }
    const review = reviewFrequency(scope, today, {
      scope, source: 'customer_supply_periods', assessedOn: today, remote: true, consumer: row.consumer,
      ek: false, monthlyOffered: false, monthlyChosen: false, requested: false, electronicInvoice: false,
      invoiceWindow: start, usageWindow: start, internet: false, maximumFrequencyVerified: false,
    }, [])
    if (!review?.invoice.untilExclusive) return []
    const lastDay = addCalendarDays(review.invoice.untilExclusive, -1)
    return today >= addCalendarDays(lastDay, -INVOICE_DEADLINE_LEAD_DAYS) ? [{ supply_period_id: row.supply_period_id, window_start: start, last_day: lastDay }] : []
  })
}

/** Daily, per company: opens one staff task per statutory invoice deadline that is near or has passed. Never invoices. */
export async function runInvoiceDeadlineControl(input: { companyId: string; now?: Date }): Promise<{ created: number }> {
  if (!input.companyId?.trim()) throw new Error('Ogiltigt bolag')
  const today = stockholmDateForInstant((input.now ?? new Date()).toISOString())
  const read = await supabaseService.rpc('gridex_invoice_cadence_candidates_v1', { p_company_id: input.companyId, p_today: today })
  if (read.error) throw read.error
  if (!Array.isArray(read.data)) throw new Error('Ogiltigt svar från fakturakontrollen.')
  const deadlines = invoiceCadenceDeadlines(input.companyId, today, read.data as InvoiceCadenceCandidate[])
  const { data, error } = await supabaseService.rpc('gridex_open_invoice_deadline_tasks_v1', { p_company_id: input.companyId, p_today: today, p_cadence: deadlines })
  if (error) throw error
  if (!Number.isSafeInteger(data)) throw new Error('Ogiltigt svar från fakturakontrollen.')
  return { created: Number(data) }
}

/** Meter values that passed their last day in today's metering control are shown to staff; the same alert is updated, not repeated. */
export async function alertOverdueMeterValues(input: { companyId: string; overdue: number; measurementDay: string }): Promise<void> {
  if (!(input.overdue > 0)) return
  await createDashboardAlert({
    companyId: input.companyId, alertType: 'metering_values_overdue', severity: 'warning', source: 'metering_daily_control',
    title: 'Mätvärden är försenade',
    message: `${input.overdue} ${input.overdue === 1 ? 'mätserie har' : 'mätserier har'} passerat sista dagen för slutliga värden vid kontrollen av ${input.measurementDay}. `
      + 'Kontakta nätbolaget; utan värdena kan kunderna inte faktureras i tid.',
  })
}
