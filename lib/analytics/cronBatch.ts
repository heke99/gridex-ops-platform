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
  // Keep four companies in flight. One long scan must not delay the next
  // company when another worker is already free. Publish in roster order.
  const outcomes: PromiseSettledResult<T>[] = []
  let next = 0
  async function worker() {
    while (next < companyIds.length) {
      const index = next++
      try {
        outcomes[index] = { status: 'fulfilled', value: await step(companyIds[index]) }
      } catch (reason) {
        outcomes[index] = { status: 'rejected', reason }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, companyIds.length) }, worker))
  for (const [index, outcome] of outcomes.entries()) {
    const companyId = companyIds[index]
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
