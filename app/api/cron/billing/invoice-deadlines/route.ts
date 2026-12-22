import { type NextRequest, NextResponse } from 'next/server'
import { isAnalyticsCronAuthorized, listAnalyticsCompanyIds } from '@/lib/analytics/cron'
import { analyticsCronFailure, analyticsCronResponse, runAnalyticsCompanyBatch } from '@/lib/analytics/cronBatch'
import { sendMissingCreditNoteEmails } from '@/lib/billing/creditNoteEmail'
import { alertRefundsNearLastDay, openCreditRefundTasks } from '@/lib/billing/customerRefunds'
import { runInvoiceDeadlineControl } from '@/lib/billing/invoiceDeadlineControl'
import { settleLeftManualInvoiceLines } from '@/lib/billing/manualInvoiceLines'
import { saveMissingInvoiceCopies } from '@/lib/customer-portal/invoicePdfCopyResponse'
import { stockholmHourForInstant } from '@/lib/time/stockholm'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

/** No new mail or copy is started after this long, so that the run fits in maxDuration. What is left is taken the next day. */
const EXTRA_WORK_BUDGET_MS = 240_000

export async function GET(request: NextRequest) {
  if (!isAnalyticsCronAuthorized(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }

  // Vercel schedules in UTC. Only one invocation falls in the local hour the staff tasks are created.
  const now = new Date()
  if (stockholmHourForInstant(now) !== 9) return NextResponse.json({ ok: true, skipped: true })

  const job = 'billing/invoice-deadlines'
  try {
    const companies = await listAnalyticsCompanyIds()
    // The statutory deadlines of every company come first; nothing slower may keep one of them from being checked.
    const deadlines = await runAnalyticsCompanyBatch(job, companies, async (companyId) => { await runInvoiceDeadlineControl({ companyId, now }); return {} })
    const failed = [...deadlines.failed]
    const stopAt = now.getTime() + EXTRA_WORK_BUDGET_MS
    // A new company starts each day, so that the same ones are not always last when the time runs out.
    const first = companies.length ? Math.floor(now.getTime() / 86_400_000) % companies.length : 0
    const order = [...companies.slice(first), ...companies.slice(0, first)]
    let postponed = 0
    let invoiceCopiesNotSaved = 0
    const steps = [
      ['manual-lines', async (companyId: string) => { await settleLeftManualInvoiceLines(companyId, now) }],
      ['refunds', async (companyId: string) => { await openCreditRefundTasks(companyId); await alertRefundsNearLastDay(companyId, now) }],
      ['mail', async (companyId: string) => { await sendMissingCreditNoteEmails(companyId, now, stopAt) }],
      ['copies', async (companyId: string) => { invoiceCopiesNotSaved += (await saveMissingInvoiceCopies(companyId, now, stopAt)).failed }],
    ] as const
    for (const [name, step] of steps) {
      const run = await runAnalyticsCompanyBatch(`${job}/${name}`, order, async (companyId) => {
        if (Date.now() >= stopAt) postponed += 1
        else await step(companyId)
        return {}
      })
      failed.push(...run.failed)
    }
    return analyticsCronResponse({ checked: deadlines.results.length, postponed, invoiceCopiesNotSaved, failed })
  } catch (error) {
    return analyticsCronFailure(job, error)
  }
}
