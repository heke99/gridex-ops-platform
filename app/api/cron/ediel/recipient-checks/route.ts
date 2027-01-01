import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
// Checks the grid owners' certificates in the published registry, a few per run and one at a time.
import { NextRequest, NextResponse } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { internalApiError } from '@/lib/http/apiError'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => executeScheduledJob(request))
}

async function executeScheduledJob(request: NextRequest) {
  if (!authorizeScheduledRequest({ request, dedicatedSecretEnv: 'EDIEL_CRL_REFRESH_CRON_SECRET' })) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const { runRecipientChecks } = await import('@/lib/ediel/security/publishedRecipientRun')
    return NextResponse.json({ ok: true, result: await runRecipientChecks() })
  } catch (error) {
    return internalApiError({ context: 'ediel-recipient-checks-cron', error, code: 'ediel_recipient_checks_failed', message: 'Nätägarnas certifikat kunde inte kontrolleras.' })
  }
}

export async function POST(request: NextRequest) {
  return GET(request)
}
