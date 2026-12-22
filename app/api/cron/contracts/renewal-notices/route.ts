import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { withAutomationLock } from '@/lib/automation/locks'
import { runContractRenewalNotices } from '@/lib/contract-renewals/runner'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'

// QB23: the daily run of contract renewal notices (SFS 2026:1281 12 kap. 11 § and 15 §):
// information 90 to 60 days before a renewing contract's binding ends, the optional reminder and
// the confirmation that the contract runs on. One run at a time across all companies. The due list
// is bounded and shared fairly between the companies, and notReached counts what was left for the
// next run. Each notice is isolated inside the run. Fixed-term contracts' 11 § notices are handed to
// staff by the existing producer (/api/internal/customer-operations/cron).

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const DEFAULT_LIMIT = 500

function boundedLimit(value: string | null): number {
  const parsed = Number(value ?? DEFAULT_LIMIT)
  return Number.isFinite(parsed) ? Math.min(Math.max(Math.floor(parsed), 1), 500) : DEFAULT_LIMIT
}

function log(event: string, fields: Record<string, unknown>) {
  console.info(JSON.stringify({ source: 'contract_renewal_notices_cron', event, ...fields }))
}

async function run(request: NextRequest) {
  if (!authorizeScheduledRequest({ request, dedicatedSecretEnv: 'CONTRACT_RENEWAL_NOTICES_CRON_SECRET', allowVercelCron: true })) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 })
  }
  const runId = randomUUID()
  const today = currentStockholmCalendarDate()
  const limit = boundedLimit(request.nextUrl.searchParams.get('limit'))
  try {
    const result = await withAutomationLock({
      lockKey: 'contract-renewal-notices:daily',
      companyId: null,
      ttlSeconds: 900,
      metadata: { source: 'contract_renewal_notices_cron', run_id: runId, today },
      run: () => runContractRenewalNotices({ today, limit }),
    })
    log(result.notReached > 0 ? 'finished_with_notices_not_reached' : 'finished', { runId, today, ...result })
    return NextResponse.json({ ok: result.failed === 0, run_id: runId, today, ...result }, { status: result.failed === 0 ? 200 : 207 })
  } catch (error) {
    if (error && typeof error === 'object' && (error as { code?: unknown }).code === 'automation_already_running') {
      log('skipped', { runId, reason: 'automation_already_running' })
      return NextResponse.json({ ok: true, run_id: runId, skipped: 'automation_already_running' }, { status: 202 })
    }
    log('failed', { runId, code: 'contract_renewal_notices_failed' })
    return NextResponse.json({ ok: false, run_id: runId, code: 'contract_renewal_notices_failed' }, { status: 500 })
  }
}

export async function GET(request: NextRequest) { return run(request) }
export async function POST(request: NextRequest) { return run(request) }
