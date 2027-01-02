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

// Only inspect known, current-run summaries. Reasons from individual rows may
// contain private data. Compare them in memory, never log or persist them.
function blockedBatch(rows: unknown) {
  if (!Array.isArray(rows) || rows.length === 0) return 0
  const reason = fields(rows[0]).reason
  if (typeof reason !== 'string' || !reason.trim()) return 0
  return rows.every((row) => {
    const part = fields(row)
    const status = part.outcome ?? part.status
    return (status === 'blocked' || status === 'held') && part.reason === reason
  }) ? rows.length : 0
}

function blockedStage(path: string, summary: Record<string, unknown>, result: Record<string, unknown>) {
  const count = blockedBatch(summary.results) || blockedBatch(result.results) || blockedBatch(summary.result)
  if (count) return { stage: 'results', count }
  if (path === '/api/cron/ediel/actor-readiness?mode=full') {
    // The full run can report ok even though no route could be opened.
    // next_run counts outstanding work only. A held provision may have no
    // reason in the unmoved-address list, so don't require that list to exist.
    const routes = fields(fields(result.actor_readiness).gridOwnerRoutes)
    const reasons = Object.entries(fields(routes.heldReasons))
      .filter(([key, n]) => key !== 'next_run' && nonzero(n))
    if (typeof routes.held === 'number' && routes.held > 0 && !routes.opened && !routes.prepared && reasons.length <= 1) {
      return { stage: 'gridOwnerRoutes', count: routes.held }
    }
  }
  if (path !== '/api/cron/ediel/recipient-checks') return null

  // These RPCs provide counts, not reasons. Alert on *any* fully held stage
  // without claiming a shared cause. A contact correction can be committed
  // for the very same owner whose verification was held (migration 680682).
  const registry = fields(summary.registry)
  const rechecked = fields(summary.rechecked)
  for (const [stage, held, progressed] of [
    ['registry', registry.held, registry.verified],
    ['rechecked', rechecked.held, rechecked.switching || rechecked.metering],
    ['recipients', result.held, result.checked || result.unclear],
  ] as const) {
    if (typeof held === 'number' && held > 0 && !progressed) return { stage, count: held }
  }
  return null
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
  const blocked = blockedStage(path, summary, result)
  if (blocked) {
    console.error('gridex_scheduled_job_all_blocked', { path, ...blocked })
    return false
  }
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
