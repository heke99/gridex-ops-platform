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

function failed(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  const count = record.failed ?? record.failedCount
  return (
    record.ok === false ||
    record.success === false ||
    record.interrupted === true ||
    (typeof count === 'number' && count > 0) ||
    (Array.isArray(count) && count.length > 0) ||
    (Array.isArray(record.errors) && record.errors.length > 0)
  )
}

async function completed(response: Response) {
  if (!response.ok || response.status === 207) return false
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body) || failed(body)) return false
  const result = 'result' in body ? body.result : null
  return Array.isArray(result) ? !result.some(failed) : !failed(result)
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

export async function observeScheduledJob<T extends Response>(request: NextRequest, run: () => Promise<T>): Promise<T> {
  const path = scheduledPath(request)
  if (!path) return run()
  const startedAt = new Date().toISOString()
  let ok = false
  try {
    const response = await run()
    ok = await completed(response).catch(() => false)
    return response
  } finally {
    await record(path, startedAt, ok)
  }
}
