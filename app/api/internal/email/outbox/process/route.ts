import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { processTenantEmailOutbox } from '@/lib/email/emailOutbox'
import { preparePendingWithdrawalConfirmations } from '@/lib/email/withdrawalConfirmation'
import { supabaseService } from '@/lib/supabase/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

/** Så länge får den schemalagda körningen börja på ett nytt parti. */
const DRAIN_BUDGET_MS = 120_000

function clean(value: string | null | undefined): string | null {
  const trimmed = String(value ?? '').trim()
  return trimmed.length > 0 ? trimmed : null
}

function expectedSecrets(): string[] {
  return [process.env.EMAIL_OUTBOX_CRON_SECRET, process.env.CRON_SECRET]
    .map((value) => clean(value))
    .filter((value): value is string => Boolean(value))
}

function sameSecret(candidate: string | null, expected: string): boolean {
  if (!candidate) return false
  const left = Buffer.from(candidate)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

function requestToken(request: NextRequest): string | null {
  const authorization = request.headers.get('authorization') ?? ''
  if (authorization.toLowerCase().startsWith('bearer ')) return clean(authorization.slice('bearer '.length))
  return clean(request.headers.get('x-email-cron-secret')) ?? clean(request.headers.get('x-cron-secret'))
}

function isAuthorized(request: NextRequest) {
  const token = requestToken(request)
  return expectedSecrets().some((secret) => sameSecret(token, secret))
}

function parseLimit(value: string | null) {
  const parsed = Number(value ?? 25)
  if (!Number.isFinite(parsed) || parsed <= 0) return 25
  return Math.min(Math.floor(parsed), 100)
}

async function readJson(request: NextRequest): Promise<Record<string, unknown>> {
  return request.json().catch(() => ({}))
}

async function logRun(payload: Record<string, unknown>) {
  await supabaseService.from('tenant_email_outbox_runs').insert(payload).then(({ error }) => {
    if (error && !['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) {
      console.warn('[tenant-email-outbox-cron] Could not write run log', error.message)
    }
  })
}

type OutboxResult = Awaited<ReturnType<typeof processTenantEmailOutbox>>

/**
 * 25.31: en lång kö skickades med 25 brev var femte minut, så brev nummer 500 väntade över en och en halv timme.
 * Nu tas nästa parti direkt så länge hela förra partiet gick iväg. Breven skickas fortfarande ett i taget, i samma
 * takt mot leverantören, och minsta fel eller överhoppat brev avslutar körningen som förut.
 */
async function drainOutbox(companyId: string | null, limit: number, drain: boolean): Promise<OutboxResult> {
  const startedAt = Date.now()
  const total = await processTenantEmailOutbox({ companyId, limit })
  let last = total
  while (drain && last.sent === limit && last.errors.length === 0 && Date.now() - startedAt < DRAIN_BUDGET_MS) {
    try {
      last = await processTenantEmailOutbox({ companyId, limit })
    } catch (error) {
      // De tidigare partierna är skickade och ska synas i körningsloggen.
      const traceId = randomUUID()
      console.error('[tenant-email-outbox-cron] Next batch failed', { traceId, error })
      total.errors.push({ id: 'next_batch', error: `email_outbox_next_batch_failed trace_id=${traceId}` })
      break
    }
    for (const key of ['scanned', 'claimed', 'sent', 'retried', 'failed', 'skipped'] as const) total[key] += last[key]
    total.errors.push(...last.errors)
  }
  return total
}

async function run(request: NextRequest, body: Record<string, unknown> = {}, markPartial?: () => void) {
  if (expectedSecrets().length === 0) {
    await logRun({ status: 'blocked', error_message: 'Email outbox cron secret is not configured.', metadata: { reason: 'missing_secret' } })
    return NextResponse.json({ ok: false, error: 'E-postkön är inte konfigurerad.' }, { status: 503 })
  }

  if (!isAuthorized(request)) {
    await logRun({ status: 'blocked', error_message: 'Unauthorized.', metadata: { reason: 'unauthorized' } })
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 })
  }

  const searchParams = request.nextUrl.searchParams
  const companyId = clean(String(body.companyId ?? body.company_id ?? '')) ?? clean(searchParams.get('companyId')) ?? clean(searchParams.get('company_id'))
  const requestedLimit = body.limit ?? searchParams.get('limit')
  const limit = parseLimit(String(requestedLimit ?? '25'))

  try {
    let withdrawalConfirmations
    let withdrawalConfirmationTraceId: string | null = null
    try {
      withdrawalConfirmations = await preparePendingWithdrawalConfirmations({ companyId, limit })
    } catch (error) {
      // JOBS-05: the outbox still drains, but the failure is traceable.
      withdrawalConfirmations = null
      withdrawalConfirmationTraceId = randomUUID()
      const code = (error as { code?: unknown } | null)?.code
      console.error('[tenant-email-outbox-cron] withdrawal confirmation preparation failed', {
        event: 'withdrawal_confirmation_prepare_failed',
        trace_id: withdrawalConfirmationTraceId,
        company_id: companyId ?? null,
        code: typeof code === 'string' ? code : null,
        message: error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? error),
      })
    }
    const result = await drainOutbox(companyId, limit, requestedLimit === null || requestedLimit === undefined)
    const partial = result.errors.length > 0 || !withdrawalConfirmations || withdrawalConfirmations.deferred > 0
    if (partial) markPartial?.()
    await logRun({
      company_id: companyId ?? null,
      status: partial ? 'completed_with_errors' : 'completed',
      scanned: result.scanned,
      claimed: result.claimed,
      sent: result.sent,
      retried: result.retried,
      failed: result.failed,
      skipped: result.skipped,
      metadata: {
        source: 'tenant_email_outbox_cron', result, withdrawalConfirmations,
        ...(withdrawalConfirmationTraceId ? { withdrawal_confirmation_trace_id: withdrawalConfirmationTraceId } : {}),
      },
    })
    return NextResponse.json({ ok: true, source: 'tenant_email_outbox_cron', companyId: companyId ?? null, result })
  } catch (error) {
    const traceId = randomUUID()
    console.error('[tenant-email-outbox-cron] Run failed', { traceId, error })
    await logRun({ company_id: companyId ?? null, status: 'failed', error_message: `trace_id=${traceId}`, metadata: { trace_id: traceId } })
    return NextResponse.json({ ok: false, error: 'E-postkön kunde inte köras just nu.', code: 'email_outbox_processing_failed', trace_id: traceId }, { status: 500 })
  }
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, (markPartial) => run(request, {}, markPartial))
}

export async function POST(request: NextRequest) {
  return run(request, await readJson(request))
}
