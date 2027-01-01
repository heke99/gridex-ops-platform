import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
// M-11 (ägarbeslut 2026-12-12): schemalagt jobb som föreslår CRL-källor ur lagrade publika certifikat
// som systemaktören (autentisering: den gemensamma CRON_SECRET, ingen egen hemlighet). Förslagen publiceras först när en verklig behörig användare godkänner dem.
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
  if (!authorizeScheduledRequest({ request, dedicatedSecretEnv: 'CRON_SECRET' })) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const { runCrlSourceProposalJob, supabaseCrlSourceProposalPort } = await import('@/lib/ediel/security/crlSourceProposals')
    const { configuredCrlAllowedHosts } = await import('@/lib/ediel/security/crl/crlRefresh')
    const result = await runCrlSourceProposalJob({ port: supabaseCrlSourceProposalPort(), allowedHosts: configuredCrlAllowedHosts() })
    return NextResponse.json({ ok: result.failed === 0, result }, { status: result.failed === 0 ? 200 : 207 })
  } catch (error) {
    return internalApiError({ context: 'ediel-crl-source-proposals-cron', error, code: 'ediel_crl_source_proposals_failed', message: 'CRL-källor kunde inte föreslås.' })
  }
}

export async function POST(request: NextRequest) {
  return GET(request)
}
