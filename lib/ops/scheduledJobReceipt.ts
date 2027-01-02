import type { NextRequest } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import vercel from '@/vercel.json'

const jobs = new Set(vercel.crons.map((job) => job.path))

// The user agent distinguishes a scheduled call from a manual retry. It is
// never a credential. The route itself still authorizes the operation.
function scheduledPath(request: NextRequest) {
  if (
    request.method !== 'GET' ||
    request.headers.get('user-agent') !== 'vercel-cron/1.0' ||
    !authorizeScheduledRequest({ request, dedicatedSecretEnv: 'CRON_SECRET' })
  )
    return null
  const url = new URL(request.url)
  const path = url.pathname + url.search
  return jobs.has(path) ? path : null
}

// Inspect only the summaries produced by the jobs. Business records, earlier
// incidents and free text may contain unrelated errors or earlier statuses.
function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function nonzero(value: unknown) {
  return value === true || (typeof value === 'number' && value > 0) || (Array.isArray(value) && value.length > 0)
}

function failed(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(failed)
  const part = fields(value)
  return (
    part.ok === false ||
    part.success === false ||
    part.interrupted === true ||
    part.status === 'failed' ||
    part.status === 'partial' ||
    part.outcome === 'failed' ||
    part.outcome === 'partial' ||
    Boolean(part.error) ||
    nonzero(part.errors) ||
    nonzero(part.failed) ||
    nonzero(part.failedCount) ||
    nonzero(part.failedWrites) ||
    part.skipped === 'automation_actor_missing'
  )
}

async function completed(path: string, response: Response) {
  if (!response.ok || response.status === 207) return false
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body) || failed(body)) return false
  const summary = fields(body)
  if (failed(summary.result)) return false
  const result = fields(summary.result)
  switch (path.split('?')[0]) {
    case '/api/internal/webhooks/dispatch': {
      const data = fields(summary.data)
      return !failed(data.fanout) && !failed(data.deliveries) && !nonzero(fields(data.deliveries).deliveryUncertain)
    }
    case '/api/cron/ediel/drift-alarms': {
      const sweeps = [
        summary.sModeEndWatch,
        summary.energySharingStartDay,
        summary.internalJobs,
        ...(Array.isArray(summary.heldDgiE66) ? summary.heldDgiE66 : []),
        ...(Array.isArray(summary.releasedE66) ? summary.releasedE66 : []),
      ]
      return sweeps.every((sweep) => {
        const part = fields(sweep)
        return !failed(part) && !failed(part.runs) && !failed(part.tasks) && !failed(part.energySharing)
      })
    }
    case '/api/internal/inbound-mail/cron': {
      const debug = fields(result.debug)
      return (
        !nonzero(result.failedJobs) &&
        !failed(result.results) &&
        !failed(result.overdueTasks) &&
        !nonzero(fields(result.overdueTasks).unavailable) &&
        !failed(debug.customerOperationJobs) &&
        !debug.configurationError &&
        !nonzero(debug.autoProcessErrors) &&
        !failed(debug.errorsByMailbox) &&
        debug.e66RequestRetryStatus !== 'error'
      )
    }
    case '/api/cron/ediel/recipient-checks':
      // Registerstegen stoppar aldrig certifikatkontrollen, men ett steg som föll är inte ett lyckat jobb.
      return (
        fields(summary.registry).stopped !== 'failed' &&
        fields(summary.rechecked).stopped !== 'failed' &&
        result.stopped !== 'lost' &&
        result.stopped !== 'unclear' &&
        !nonzero(result.unclear)
      )
    default:
      return true
  }
}

async function record(path: string, startedAt: string, ok: boolean) {
  try {
    const { supabaseService } = await import('@/lib/supabase/service')
    const { error } = await supabaseService.rpc(
      'gridex_record_scheduled_outcome_v1' as never,
      {
        p_job: path,
        p_started_at: startedAt,
        p_ok: ok,
      } as never,
    )
    if (!error) return
  } catch {
    // A missing receipt is itself visible in Systemstatus. Never retry
    // the business operation or log the response, headers or error text.
  }
  console.warn('[scheduled-job] receipt_unavailable', { path })
}

export async function observeScheduledJob<T extends Response>(
  request: NextRequest,
  run: (markPartial: () => void) => Promise<T>,
): Promise<T> {
  const path = scheduledPath(request)
  if (!path) return run(() => {})
  const startedAt = new Date().toISOString()
  let ok = false
  try {
    let partial = false
    const response = await run(() => {
      partial = true
    })
    ok = !partial && (await completed(path, response).catch(() => false))
    return response
  } finally {
    await record(path, startedAt, ok)
  }
}
