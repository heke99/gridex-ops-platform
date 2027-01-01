import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { getOpsHealth } from '@/lib/ops/health'
import { internalApiError } from '@/lib/http/apiError'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function clean(value: string | null | undefined) {
  const normalized = String(value ?? '').trim()
  return normalized || null
}

function expectedSecrets() {
  return [process.env.OPS_HEALTH_CRON_SECRET, process.env.CRON_SECRET]
    .map(clean)
    .filter((value): value is string => Boolean(value))
}

function token(request: NextRequest) {
  const authorization = request.headers.get('authorization') ?? ''
  return authorization.toLowerCase().startsWith('bearer ')
    ? clean(authorization.slice('bearer '.length))
    : clean(request.headers.get('x-ops-health-secret')) ?? clean(request.headers.get('x-cron-secret'))
}

function equal(left: string | null, right: string) {
  if (!left) return false
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}

function authorized(request: NextRequest) {
  const candidate = token(request)
  return expectedSecrets().some((secret) => equal(candidate, secret))
}

async function run(request: NextRequest) {
  if (expectedSecrets().length === 0) {
    return NextResponse.json({ ok: false, error: 'Driftkontroll saknar cron-hemlighet.', code: 'ops_health_secret_missing' }, { status: 503 })
  }
  if (!authorized(request)) return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 })

  try {
    const health = await getOpsHealth()
    const blocking = health.rows.filter((row) => row.status === 'blocking')
    const warnings = health.rows.filter((row) => row.status === 'warning')
    const fallback = health.checkVersion === 'v4' || health.checkVersion === 'v3'
    const ok = health.schemaReady && blocking.length === 0 && !fallback
    const status = blocking.length > 0 || !health.schemaReady ? 'blocking' : warnings.length > 0 || fallback ? 'warning' : 'ok'
    // Run receipt for the scheduled job: readable in the deployment's runtime logs
    // (event=ops_health_run). Only check keys and counts, never check details.
    console.info(JSON.stringify({
      event: 'ops_health_run',
      checked_at: new Date().toISOString(),
      http_status: ok ? 200 : 503,
      status,
      schema_ready: health.schemaReady,
      check_version: health.checkVersion,
      fallback,
      blocking_count: blocking.length,
      warning_count: warnings.length,
      blocking_checks: blocking.map((row) => row.check_key),
      warning_checks: warnings.map((row) => row.check_key),
    }))
    return NextResponse.json({
      ok,
      status,
      schema_ready: health.schemaReady,
      check_version: health.checkVersion,
      fallback,
      blocking_count: blocking.length,
      warning_count: warnings.length,
      checks: health.rows,
    }, { status: ok ? 200 : 503 })
  } catch (error) {
    const response = internalApiError({ context: 'ops-health', error, code: 'ops_health_failed', message: 'Driftkontrollen kunde inte köras.' })
    // Samma kvitto även när kontrollen faller, annars går en misslyckad körning inte att skilja från en utebliven.
    console.error(JSON.stringify({
      event: 'ops_health_run',
      checked_at: new Date().toISOString(),
      http_status: response.status,
      status: 'failed',
      code: 'ops_health_failed',
    }))
    return response
  }
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => run(request))
}
export async function POST(request: NextRequest) { return run(request) }
