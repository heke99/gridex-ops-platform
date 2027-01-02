import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { withAutomationLock } from '@/lib/automation/locks'
import { runTestCustomerWipeStorageJob } from '@/lib/gdpr/testCustomerWipeStorageJob'
import { serverErrorCode } from '@/lib/logging/serverErrorCode'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Scheduled via Vercel cron (vercel.json, GET) after the wipe migration has committed; a no-op when the
// queue is empty and idempotent, so it is safe to keep scheduled. POST remains for manual triggering.
// Uses the shared scheduler secret CRON_SECRET (Bearer or x-cron-secret) and the same checks as the
// other /api/cron routes; no route-specific secret.
async function run(request: NextRequest) {
  if (!authorizeScheduledRequest({ request, dedicatedSecretEnv: 'CRON_SECRET', allowVercelCron: true })) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 })
  }
  try {
    const result = await withAutomationLock({
      lockKey: 'maintenance:test-customer-wipe-storage',
      companyId: null,
      ttlSeconds: 600,
      metadata: { source: 'test_customer_wipe_storage' },
      run: () => runTestCustomerWipeStorageJob({ limit: 100 }),
    })
    return NextResponse.json({ ok: true, result })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'automation_already_running') {
      return NextResponse.json({ ok: false, code: error.code }, { status: 409 })
    }
    const traceId = randomUUID()
    console.error('[test-customer-wipe-storage] failed', { traceId, code: serverErrorCode(error) })
    return NextResponse.json({ ok: false, error: 'Lagringsrensningen kunde inte köras.', code: 'test_customer_wipe_storage_failed', trace_id: traceId }, { status: 500 })
  }
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => run(request))
}

export async function POST(request: NextRequest) {
  return run(request)
}
