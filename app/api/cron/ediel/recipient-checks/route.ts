import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
// Settles the grid owners against the latest registry file. Then checks their certificates in the
// published registry, a few per run and one at a time.
import { NextRequest, NextResponse } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { internalApiError } from '@/lib/http/apiError'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300
// No new registry call after this, so that the certificate checks also get their time.
const REGISTRY_LIMIT_MS = 90_000

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => executeScheduledJob(request))
}

async function executeScheduledJob(request: NextRequest) {
  if (!authorizeScheduledRequest({ request, dedicatedSecretEnv: 'EDIEL_CRL_REFRESH_CRON_SECRET' })) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }
  const started = Date.now()
  try {
    const { runRecipientChecks } = await import('@/lib/ediel/security/publishedRecipientRun')
    const { settleRegistryGridOwners } = await import('@/lib/actor-registry/settleRegistryGridOwners')
    const { recheckRegistryGridOwners } = await import('@/lib/actor-registry/recheckRegistryGridOwners')
    // A failure here must not stop the certificate checks. The next run tries again.
    const registry = await settleRegistryGridOwners(null, started + REGISTRY_LIMIT_MS).catch((error: unknown) => {
      console.error('[ediel-settle-registry-grid-owners]', error instanceof Error ? error.message : 'failed')
      return { stopped: 'failed' }
    })
    const rechecked = await recheckRegistryGridOwners(null, started + REGISTRY_LIMIT_MS).catch((error: unknown) => {
      console.error('[ediel-recheck-registry-grid-owners]', error instanceof Error ? error.message : 'failed')
      return { stopped: 'failed' }
    })
    const result = await runRecipientChecks(null, started)
    // The job watch raises the alarm on this answer. The next run tries again.
    const ok = result.stopped !== 'check_unavailable'
    return NextResponse.json({ ok, registry, rechecked, result }, { status: ok ? 200 : 503 })
  } catch (error) {
    return internalApiError({ context: 'ediel-recipient-checks-cron', error, code: 'ediel_recipient_checks_failed', message: 'Nätägarnas certifikat kunde inte kontrolleras.' })
  }
}

export async function POST(request: NextRequest) {
  return GET(request)
}
