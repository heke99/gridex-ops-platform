import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
// CRL refresh every minute (A-CRL-HAMTNING, SV.15). Fetches a CDP of a current trust edition
// from three minutes before the saved list's nextUpdate
// (https, or LDAP for EDIEL CA v2/v3 with the signature bound to the named CA)
// with host allowlist, size/time limits and CA signature check; on failure the
// previous snapshot stays current and an alarm event is written. Also reports
// whether the function runtime has the `openssl` binary the trust path needs.
import { NextRequest, NextResponse } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { internalApiError } from '@/lib/http/apiError'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// Per address: fetch timeout 10 s, and one request per address and run.
export const maxDuration = 300

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => executeScheduledJob(request))
}

async function executeScheduledJob(request: NextRequest) {
  if (!authorizeScheduledRequest({ request, dedicatedSecretEnv: 'EDIEL_CRL_REFRESH_CRON_SECRET' })) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const { refreshCrlSources, supabaseCrlSnapshotStore, configuredCrlAllowedHosts } = await import('@/lib/ediel/security/crl/crlRefresh')
    const { ldaptsCrlPort } = await import('@/lib/ediel/security/crl/crlFetch')
    const { opensslRuntimeStatus } = await import('@/lib/ediel/security/opensslRuntime')
    const result = await refreshCrlSources({ store: supabaseCrlSnapshotStore(), allowedHosts: configuredCrlAllowedHosts(), fetch: (url, init) => fetch(url, init), ldap: ldaptsCrlPort })
    const openssl = await opensslRuntimeStatus()
    return NextResponse.json({ ok: openssl.available, result, openssl }, { status: openssl.available ? 200 : 503 })
  } catch (error) {
    return internalApiError({ context: 'ediel-crl-refresh-cron', error, code: 'ediel_crl_refresh_failed', message: 'CRL kunde inte förnyas.' })
  }
}

export async function POST(request: NextRequest) {
  return GET(request)
}
