import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { getCompanyProductionReadiness } from '@/lib/ediel/productionReadiness'
import { syncVerifiedGridOwnerRoutes } from '@/lib/ediel/verifiedGridOwnerRoutes'
import { retryPendingProductionApprovals } from '@/lib/ediel/productionAttestation'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { processCompanyProvisioningJobs } from '@/lib/tenant/provisioningWorker'
import { serverErrorCode } from '@/lib/logging/serverErrorCode'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function clean(value: string | null | undefined) {
  const normalized = String(value ?? '').trim()
  return normalized || null
}

function authorized(request: NextRequest) {
  const expected = [process.env.TENANT_PROVISIONING_CRON_SECRET, process.env.CRON_SECRET]
    .map(clean)
    .filter((value): value is string => Boolean(value))
  if (expected.length === 0) return false
  const authorization = request.headers.get('authorization') ?? ''
  const token = authorization.toLowerCase().startsWith('bearer ')
    ? clean(authorization.slice('bearer '.length))
    : clean(request.headers.get('x-cron-secret'))
  return Boolean(token && expected.some((secret) => {
    const left = Buffer.from(token)
    const right = Buffer.from(secret)
    return left.length === right.length && timingSafeEqual(left, right)
  }))
}

async function run(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 })
  }
  try {
    const requested = Number(request.nextUrl.searchParams.get('limit') ?? 20)
    const result = await processCompanyProvisioningJobs({
      evaluateReadiness: getCompanyProductionReadiness,
      workerId: `tenant-provisioning:${randomUUID()}`,
      limit: Number.isFinite(requested) ? requested : 20,
    })
    // Bolag som en superadmin har godkänt och som väntade på en uppgift aktiveras när den finns.
    const productionApprovals = await retryPendingProductionApprovals().catch((error: unknown) => {
      console.error('[tenant-provisioning-cron] production approvals failed', { code: serverErrorCode(error) })
      return null
    })
    const verifiedGridOwnerRoutes = await syncVerifiedGridOwnerRoutes().catch(() => {
      console.error('[tenant-provisioning-cron] verified routes could not be checked')
      return null
    })
    const ok = result.failed === 0 && productionApprovals?.failed === 0 && verifiedGridOwnerRoutes?.failed === 0
    return NextResponse.json({ ok, result, productionApprovals, verifiedGridOwnerRoutes }, { status: ok ? 200 : 503 })
  } catch (error) {
    const traceId = randomUUID()
    console.error('[tenant-provisioning-cron] failed', { traceId, code: serverErrorCode(error) })
    return NextResponse.json({
      ok: false,
      code: 'tenant_provisioning_failed',
      error: 'Tenantprovisioneringen kunde inte köras.',
      trace_id: traceId,
    }, { status: 500 })
  }
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => run(request))
}

export async function POST(request: NextRequest) {
  return run(request)
}
