// Steg 4: driftlarm för Ediel (cron, pollning, köer, kvittensfrist, negativa kvittenser).
import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { internalApiError } from '@/lib/http/apiError'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

function isAuthorized(request: NextRequest): boolean {
  const configuredSecrets = [process.env.EDIEL_CRON_SECRET, process.env.CRON_SECRET]
    .map((secret) => String(secret ?? '').trim())
    .filter(Boolean)
  if (!configuredSecrets.length) return false

  const authorization = request.headers.get('authorization') ?? ''
  const bearer = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length).trim() : null
  const headerSecret = request.headers.get('x-cron-secret')?.trim() ?? null

  return [bearer, headerSecret].some((candidate) => {
    if (!candidate) return false
    const left = Buffer.from(candidate)
    return configuredSecrets.some((secret) => {
      const right = Buffer.from(secret)
      return left.length === right.length && timingSafeEqual(left, right)
    })
  })
}

export async function POST(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }
  const requested = request.nextUrl.searchParams.get('environment')
  if (requested !== null && requested !== 'test' && requested !== 'production') {
    return NextResponse.json({ ok: false, error: 'environment måste vara test eller production.' }, { status: 400 })
  }
  const environments: Array<'test' | 'production'> = requested ? [requested] : ['production', 'test']
  try {
    const { runEdielDriftAlarms } = await import('@/lib/ediel/ops/driftAlarms')
    const runs = []
    for (const environment of environments) runs.push(await runEdielDriftAlarms({ environment }))
    // Gallring of operational logs, always inside the floor/ceiling bounds.
    const { purgeEdielOperationalLogs } = await import('@/lib/ediel/retention/operationalLogRetention')
    let purged: Record<string, number> | null = null
    let purgeError: string | null = null
    try { purged = await purgeEdielOperationalLogs() } catch (error) { purgeError = error instanceof Error ? error.message : 'ediel_retention_purge_failed' }
    // A read or write failure is reported, never hidden behind a green run.
    const degraded = purgeError !== null || runs.some((run) => Object.keys(run.unavailable).length > 0 || run.failedWrites > 0)
    return NextResponse.json({
      ok: !degraded,
      purged,
      purgeError,
      runs: runs.map(({ alarms, ...run }) => ({ ...run, alarmKinds: alarms.map((alarm) => alarm.kind) })),
    }, { status: degraded ? 503 : 200 })
  } catch (error) {
    return internalApiError({ context: 'ediel-drift-alarms-cron', error, code: 'ediel_drift_alarms_failed', message: 'Driftlarmen kunde inte köras.' })
  }
}

export async function GET(request: NextRequest) {
  return POST(request)
}
