import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { runMonthlyBillingAutomation } from '@/lib/billing/monthlyAutomation'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { serverErrorCode } from '@/lib/logging/serverErrorCode'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

function clean(value: string | null | undefined) {
  const text = String(value ?? '').trim()
  return text || null
}

function authorized(request: NextRequest) {
  return authorizeScheduledRequest({
    request,
    dedicatedSecretEnv: 'BILLING_AUTOMATION_CRON_SECRET',
    allowVercelCron: true,
  })
}

async function run(request: NextRequest) {
  // Efter fyra minuter startar inget nytt bolag. Det som inte hanns med står först nästa gång.
  const startBefore = Date.now() + 240_000
  if (!authorized(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 })
  }
  try {
    const result = await runMonthlyBillingAutomation({
      startBefore,
      companyId: clean(request.nextUrl.searchParams.get('company_id')),
      billingMonth: clean(request.nextUrl.searchParams.get('billing_month')) ?? clean(request.nextUrl.searchParams.get('month')),
    })
    // Ett bolag som var upptaget, inte hanns med eller föll ska synas i svaret, inte bara i en lista under 200.
    const ok = result.failed === 0 && result.busy === 0 && result.postponed === 0
    if (!ok) console.warn('[billing-monthly-cron] incomplete', { billingMonth: result.billingMonth, failed: result.failed, busy: result.busy, postponed: result.postponed })
    return NextResponse.json({ ...result, ok, mode: 'prepare_only', approval_required: true },
      { status: result.failed > 0 ? 503 : ok ? 200 : 207 })
  } catch (error) {
    const traceId = randomUUID()
    console.error('[billing-monthly-cron] failed', { traceId, code: serverErrorCode(error) })
    return NextResponse.json(
      { ok: false, error: 'Månatlig fakturaförberedelse kunde inte köras just nu.', code: 'billing_monthly_automation_failed', trace_id: traceId },
      { status: 500 },
    )
  }
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => run(request))
}
export async function POST(request: NextRequest) { return run(request) }
