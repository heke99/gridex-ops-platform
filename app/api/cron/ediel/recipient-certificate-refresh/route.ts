import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
// Daily proactive refresh of receiver encryption certificates that expire within 30 days.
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
    const { refreshExpiringRecipientCertificates } = await import('@/lib/ediel/certificates/proactiveRecipientRefresh')
    return NextResponse.json({ ok: true, result: await refreshExpiringRecipientCertificates() })
  } catch (error) {
    return internalApiError({ context: 'ediel-recipient-certificate-refresh-cron', error, code: 'ediel_recipient_certificate_refresh_failed', message: 'Mottagarcertifikat kunde inte förnyas.' })
  }
}

export async function POST(request: NextRequest) {
  return GET(request)
}
