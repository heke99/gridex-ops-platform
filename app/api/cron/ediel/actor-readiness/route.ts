import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
// This cron route triggers actor readiness and the durable certificate refresh recovery path.
import { isUuid } from '@/lib/validation/uuid'
import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { internalApiError } from '@/lib/http/apiError'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// Steg 4: Ediel-cronerna har ett uttryckligt tak. Brevlådans lease (EDIEL_INBOUND_MAILBOX_LEASE_SECONDS,
// högst maxDuration - 60 s) är kortare och förnyas med hjärtslag.
export const maxDuration = 300

function isAuthorized(request: NextRequest): boolean {
  // Surrounding whitespace is not part of a secret, as in every other cron
  // route (lib/automation/scheduledAuth.ts): compare trimmed values only.
  const configuredSecrets = [process.env.EDIEL_ACTOR_READINESS_CRON_SECRET, process.env.EDIEL_INBOUND_CRON_SECRET, process.env.CRON_SECRET]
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

function parseMode(value: string | null): 'full' | 'certificates' | 'apply' | 'route_profiles' | 'gates' {
  if (value === 'certificates' || value === 'apply' || value === 'full' || value === 'route_profiles' || value === 'gates') return value
  return 'full'
}

export async function POST(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }

  const mode = parseMode(request.nextUrl.searchParams.get('mode'))

  try {
    // Hälsocronen för grindarna (rättningsplanen steg 4): självtestet skriver
    // beviset och varje bolags beredskap skrivs, med automationsaktören prövad
    // per bolag.
    if (mode === 'gates') {
      const gates = await import('@/lib/ediel/capabilityGates')
      return NextResponse.json({ ok: true, mode, result: { capability_gates: await gates.runEdielCapabilityHealth('production') } })
    }
    const operations = await import('@/lib/ediel/operations/actorAutoReadiness')
    const certificateRecovery = mode === 'full' || mode === 'certificates'
      ? await import('@/lib/ediel/certificates/scheduledRefreshRecovery')
          .then((module) => module.runScheduledCertificateRefreshRecovery({ limit: 50 }))
      : null

    if ((mode === 'full' || mode === 'certificates') && (certificateRecovery?.ok !== true || certificateRecovery.failed !== 0)) {
      return NextResponse.json({ ok: false, mode, code: 'certificate_recovery_incomplete' }, { status: 503 })
    }
    const readinessResult = mode === 'certificates'
      ? await operations.refreshActorCertificateStatuses('certificate_refresh')
      : mode === 'apply'
        ? await operations.applyActorAutoSendReadiness()
        : mode === 'route_profiles'
          ? await operations.refreshRouteProfileProductionReadiness()
          : await operations.runFullActorAutoReadiness()

    const ok = mode === 'route_profiles'
      ? 'errors' in readinessResult && Array.isArray(readinessResult.errors) && readinessResult.errors.length === 0
      : 'ok' in readinessResult && readinessResult.ok === true
    const lookup = 'external_certificate_lookup' in readinessResult ? readinessResult.external_certificate_lookup : null
    const lookupOk = mode !== 'certificates' || (lookup && typeof lookup === 'object' && 'failed' in lookup && lookup.failed === 0)
    const runOk = (mode !== 'apply' && mode !== 'certificates')
      || ('run_id' in readinessResult && isUuid(readinessResult.run_id))
    if (!ok || !lookupOk || !runOk) return NextResponse.json({ ok: false, mode, code: 'actor_readiness_incomplete' }, { status: 503 })
    return NextResponse.json({
      ok,
      mode,
      result: {
        certificate_refresh_recovery: certificateRecovery,
        actor_readiness: readinessResult,
      },
    })
  } catch (error) {
    return internalApiError({ context: 'actor-readiness-cron', error, code: 'actor_readiness_failed', message: 'Aktörsreadiness kunde inte köras.' })
  }
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => POST(request))
}
