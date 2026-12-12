// Steg 4: driftlarm för Ediel (cron, pollning, köer, kvittensfrist, negativa kvittenser).
import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { internalApiError } from '@/lib/http/apiError'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120
// Svepet startar ingen ny ombearbetning efter denna budget, så att körningen ryms i maxDuration.
const HELD_DGI_E66_SWEEP_BUDGET_MS = 60_000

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
    // M-06: läker en avbruten after()-ombearbetning av hållna DGI-E66 (bolagsbundet, avgränsat per körning).
    const { sweepHeldDgiE66 } = await import('@/lib/ediel/services/heldDgiE66Sweep')
    const heldDgiE66 = []
    const sweepDeadlineMs = Date.now() + HELD_DGI_E66_SWEEP_BUDGET_MS
    for (const environment of environments) heldDgiE66.push(await sweepHeldDgiE66({ environment, deadlineMs: sweepDeadlineMs }))
    // A read or write failure is reported, never hidden behind a green run.
    const degraded = purgeError !== null || runs.some((run) => Object.keys(run.unavailable).length > 0 || run.failedWrites > 0)
      || heldDgiE66.some((sweep) => sweep.status === 'failed')
    return NextResponse.json({
      ok: !degraded,
      purged,
      purgeError,
      heldDgiE66: heldDgiE66.map(({ runs: sweepRuns, ...sweep }) => ({ ...sweep, runs: sweepRuns.map((run) => ({
        companyId: run.companyId, assignmentId: run.assignmentId, decision: run.decision, status: run.result.status,
        reprocessed: run.result.reprocessed.length, failed: run.result.failed.length, claimedElsewhere: run.result.claimedElsewhere.length })) })),
      runs: runs.map(({ alarms, ...run }) => ({ ...run, alarmKinds: alarms.map((alarm) => alarm.kind) })),
    }, { status: degraded ? 503 : 200 })
  } catch (error) {
    return internalApiError({ context: 'ediel-drift-alarms-cron', error, code: 'ediel_drift_alarms_failed', message: 'Driftlarmen kunde inte köras.' })
  }
}

export async function GET(request: NextRequest) {
  return POST(request)
}
