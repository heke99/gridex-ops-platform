// Hourly CRL refresh (A-CRL-HAMTNING). Fetches each CDP of a current trust edition
// with host allowlist, size/time limits and CA signature check; on failure the
// previous snapshot stays current and an alarm event is written.
import { NextRequest, NextResponse } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { internalApiError } from '@/lib/http/apiError'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  if (!authorizeScheduledRequest({ request, dedicatedSecretEnv: 'EDIEL_CRL_REFRESH_CRON_SECRET' })) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const { refreshCrlSources, supabaseCrlSnapshotStore, configuredCrlAllowedHosts } = await import('@/lib/ediel/security/crl/crlRefresh')
    const result = await refreshCrlSources({ store: supabaseCrlSnapshotStore(), allowedHosts: configuredCrlAllowedHosts(), fetch: (url, init) => fetch(url, init) })
    return NextResponse.json({ ok: true, result })
  } catch (error) {
    return internalApiError({ context: 'ediel-crl-refresh-cron', error, code: 'ediel_crl_refresh_failed', message: 'CRL kunde inte förnyas.' })
  }
}

export async function POST(request: NextRequest) {
  return GET(request)
}
