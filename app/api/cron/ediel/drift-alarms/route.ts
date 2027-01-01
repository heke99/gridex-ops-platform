import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
// Steg 4: driftlarm för Ediel (cron, pollning, köer, kvittensfrist, negativa kvittenser).
import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { isAnalyticsCronAuthorized } from '@/lib/analytics/cron'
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
  const internalDeadline = Date.now() + 100_000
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
    // M-06: läker en avbruten after()-ombearbetning av hållna DGI-E66 (bolagsbundet, avgränsat per körning).
    // Svepet ändrar inte driftkontrollernas HTTP-status: dess problem står i sammanfattningen och
    // larmas genom driftlarmen (held_dgi_e66_sweep).
    const heldDgiE66 = await runHeldDgiE66Sweep(environments)
    // r4456 25.12: filer i de vanliga stegen vars beslut om uppdrag eller energidelning har kommit.
    const releasedE66 = await runDecidedE66Release(environments)
    // R44.3 D43.5/R21: S-lägets bevakning (utlöpta 21-dagarsspärrar, uteblivet Z15S efter eget Z18S).
    // Före 2027-04-01 och utan bolagets P27-bevis görs ingenting; utfallet står i sammanfattningen.
    const sModeEndWatch = await runSModeEndWatchSweep(environments)
    // r4456 SV.10: begäranden om energidelning som har väntat på sin startdag. Utan koppling, bekräftat
    // ärende och bolagets aktivering ger databasen inga rader.
    const energySharingStartDay = await runEnergySharingStartDaySweep(environments)
    // Det interna svepet kräver även analysjobbens ordinarie behörighet.
    // Ett anrop som bara får hantera Ediel kan inte starta en analys.
    let internalJobs = null
    if (requested === 'production' && isAnalyticsCronAuthorized(request)) {
      const { watchInternalJobs } = await import('@/lib/analytics/internalJobs')
      internalJobs = await watchInternalJobs(internalDeadline)
    }
    return NextResponse.json({
      ok: !degraded,
      internalJobs,
      purged,
      purgeError,
      heldDgiE66,
      releasedE66,
      sModeEndWatch,
      energySharingStartDay,
      runs: runs.map(({ alarms, ...run }) => ({ ...run, alarmKinds: alarms.map((alarm) => alarm.kind) })),
    }, { status: degraded ? 503 : 200 })
  } catch (error) {
    return internalApiError({ context: 'ediel-drift-alarms-cron', error, code: 'ediel_drift_alarms_failed', message: 'Driftlarmen kunde inte köras.' })
  }
}

async function runSModeEndWatchSweep(environments: Array<'test' | 'production'>) {
  try {
    const { runDefaultSModeEndWatch } = await import('@/lib/ediel/energySharing/sModeEndWatch')
    return await runDefaultSModeEndWatch(environments)
  } catch (error) {
    // Orsaken stannar i serverloggen; svaret bär bara en felkod.
    console.error('[ediel-drift-alarms] s-mode watch failed', { reason: error instanceof Error ? error.message : 'unknown' })
    return { skipped: null, runs: [], error: 'ediel_smode_watch_failed' }
  }
}

async function runEnergySharingStartDaySweep(environments: Array<'test' | 'production'>) {
  try {
    const { runDefaultEnergySharingStartDay } = await import('@/lib/ediel/energySharing/serviceRequest')
    return await runDefaultEnergySharingStartDay(environments)
  } catch (error) {
    console.error('[ediel-drift-alarms] energy sharing start day failed', { reason: error instanceof Error ? error.message : (error as { code?: string } | null)?.code ?? 'unknown' })
    return { skipped: null, runs: [], error: 'energy_sharing_start_day_failed' }
  }
}

/** Varje väntande fil har ett eget ärende. Ett fel här prövas igen vid nästa körning. */
async function runDecidedE66Release(environments: Array<'test' | 'production'>) {
  const summaries = []
  for (const environment of environments) {
    try {
      const { releaseDecidedE66 } = await import('@/lib/ediel/services/releaseDecidedE66')
      const { resolveConfiguredEdielAutomationActorId } = await import('@/lib/ediel/automationActor')
      summaries.push({ environment, released: await releaseDecidedE66({ environment, companyId: null, actorUserId: await resolveConfiguredEdielAutomationActorId() }) })
    } catch (error) {
      console.error('[ediel-drift-alarms] e66 release failed', { environment, reason: error instanceof Error ? error.message : 'unknown' })
      summaries.push({ environment, error: 'e66_release_failed' })
    }
  }
  return summaries
}

async function runHeldDgiE66Sweep(environments: Array<'test' | 'production'>) {
  const summaries = []
  try {
    const { sweepHeldDgiE66, raiseHeldDgiE66SweepAlarms } = await import('@/lib/ediel/services/heldDgiE66Sweep')
    const { sweepHeldSharingE66 } = await import('@/lib/ediel/services/heldSharingE66Sweep')
    const deadlineMs = Date.now() + HELD_DGI_E66_SWEEP_BUDGET_MS
    for (const environment of environments) {
      const sweep = await sweepHeldDgiE66({ environment, deadlineMs })
      // r4456 25.21: mätvärden som väntade på nätägarens svar om energidelning. Samma larm och samma tidsgräns.
      const sharing = await sweepHeldSharingE66({ environment, deadlineMs })
      const alarms = await raiseHeldDgiE66SweepAlarms(sharing.companyIssues.length || sharing.unavailable
        ? { ...sweep, status: sweep.status === 'failed' ? 'failed' : 'partial', companyIssues: [...sweep.companyIssues, ...sharing.companyIssues] } : sweep)
      const { runs: sweepRuns, ...rest } = sweep
      summaries.push({ ...rest, alarms, energySharing: { heldFound: sharing.heldFound, reprocessed: sharing.reprocessed.length, failed: sharing.companyIssues.length, ...(sharing.unavailable ? { error: 'held_sharing_e66_unavailable' } : {}) }, runs: sweepRuns.map((run) => ({
        companyId: run.companyId, assignmentId: run.assignmentId, decision: run.decision, status: run.result.status,
        reprocessed: run.result.reprocessed.length, failed: run.result.failed.length, claimedElsewhere: run.result.claimedElsewhere.length })) })
    }
  } catch (error) {
    summaries.push({ status: 'failed', reason: error instanceof Error ? error.message : 'held_dgi_e66_sweep_failed' })
  }
  return summaries
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => POST(request))
}
