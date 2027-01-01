import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'

export type AnalyticsCronFailure = { companyId: string; code: string; trace_id: string }

function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(code) ? code : 'analytics_company_step_failed'
}

/**
 * JOBS-02: runs one scheduled analytics job per tenant in roster order. A failing
 * tenant is logged with a trace id and reported; it never stops later tenants.
 * Error details stay in the server log, never in the cron response.
 */
export async function runAnalyticsCompanyBatch<T extends Record<string, unknown>>(
  job: string,
  companyIds: string[],
  step: (companyId: string) => Promise<T>,
): Promise<{ results: Array<{ companyId: string } & T>; failed: AnalyticsCronFailure[] }> {
  const results: Array<{ companyId: string } & T> = []
  const failed: AnalyticsCronFailure[] = []
  // The daily scan uses at most four concurrent requests per company.
  // Limit each group to four companies and retain roster order in the receipt.
  for (let offset = 0; offset < companyIds.length; offset += 4) {
    const group = companyIds.slice(offset, offset + 4)
    const outcomes = await Promise.allSettled(group.map(async companyId => step(companyId)))
    for (const [index, outcome] of outcomes.entries()) {
      const companyId = group[index]
      if (outcome.status === 'fulfilled') {
        results.push({ companyId, ...outcome.value })
        continue
      }
      const error: unknown = outcome.reason
      const failure = { companyId, code: errorCode(error), trace_id: randomUUID() }
      console.error('[analytics-cron] company step failed', {
        event: 'analytics_cron_company_failed',
        job,
        companyId,
        code: failure.code,
        trace_id: failure.trace_id,
        error: error instanceof Error ? error.message : (error as { message?: unknown } | null)?.message ?? String(error),
      })
      failed.push(failure)
    }
  }
  return { results, failed }
}

/** Common response for the analytics cron family: 500 while any tenant failed. */
export function analyticsCronResponse(body: Record<string, unknown> & { failed: AnalyticsCronFailure[] }) {
  const incomplete = body.failed.length > 0
  return NextResponse.json(
    { ...body, ok: !incomplete, ...(incomplete ? { code: 'analytics_cron_incomplete' } : {}) },
    { status: incomplete ? 500 : 200 },
  )
}

/** A failure before any tenant work (roster read) is a traced 500, not an unhandled error. */
export function analyticsCronFailure(job: string, error: unknown) {
  const traceId = randomUUID()
  console.error('[analytics-cron] run failed', {
    event: 'analytics_cron_failed',
    job,
    code: errorCode(error),
    trace_id: traceId,
    error: error instanceof Error ? error.message : (error as { message?: unknown } | null)?.message ?? String(error),
  })
  return NextResponse.json({ ok: false, error: 'Analyskörningen kunde inte starta.', code: 'analytics_cron_failed', trace_id: traceId }, { status: 500 })
}
