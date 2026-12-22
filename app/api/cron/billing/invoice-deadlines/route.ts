import { type NextRequest, NextResponse } from 'next/server'
import { isAnalyticsCronAuthorized, listAnalyticsCompanyIds } from '@/lib/analytics/cron'
import { analyticsCronFailure, analyticsCronResponse, runAnalyticsCompanyBatch } from '@/lib/analytics/cronBatch'
import { sendMissingCreditNoteEmails } from '@/lib/billing/creditNoteEmail'
import { runInvoiceDeadlineControl } from '@/lib/billing/invoiceDeadlineControl'
import { settleLeftManualInvoiceLines } from '@/lib/billing/manualInvoiceLines'
import { saveMissingInvoiceCopies } from '@/lib/customer-portal/invoicePdfCopyResponse'
import { stockholmHourForInstant } from '@/lib/time/stockholm'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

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
    const { results, failed } = await runAnalyticsCompanyBatch(job, companies, async (companyId) => {
      await runInvoiceDeadlineControl({ companyId, now })
      await settleLeftManualInvoiceLines(companyId, now)
      await sendMissingCreditNoteEmails(companyId, now)
      const copies = await saveMissingInvoiceCopies(companyId, now)
      return { invoiceCopiesNotSaved: copies.failed }
    })
    return analyticsCronResponse({ checked: results.length, failed })
  } catch (error) {
    return analyticsCronFailure(job, error)
  }
}
