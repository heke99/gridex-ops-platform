import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { readEdielOutboxRunResponse } from '@/lib/ediel/outbox/batchReadResponse'
import { drainEdielOutbox, EDIEL_OUTBOX_SCHEDULED_BUDGET_MS, edielOutboxLanes } from '@/lib/ediel/outbox/drainEdielOutbox'
import { resolveConfiguredEdielAutomationActorId } from '@/lib/ediel/automationActor'
import { serverErrorCode } from '@/lib/logging/serverErrorCode'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// Steg 4: Ediel-cronerna har ett uttryckligt tak. Brevlådans lease (EDIEL_INBOUND_MAILBOX_LEASE_SECONDS,
// högst maxDuration - 60 s) är kortare och förnyas med hjärtslag.
export const maxDuration = 300

type EdielEnvironment = 'test' | 'production'

function clean(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function expectedSecrets(): string[] {
  return [process.env.EDIEL_CRON_SECRET, process.env.CRON_SECRET]
    .map((value) => clean(value))
    .filter((value): value is string => Boolean(value))
}

function requestToken(request: NextRequest): string | null {
  const authorization = request.headers.get('authorization') ?? ''
  if (authorization.toLowerCase().startsWith('bearer ')) {
    return clean(authorization.slice('bearer '.length))
  }

  return clean(request.headers.get('x-ediel-cron-secret')) ?? clean(request.headers.get('x-cron-secret'))
}

function isAuthorized(request: NextRequest): boolean {
  const token = requestToken(request)
  if (!token) return false
  return expectedSecrets().some((secret) => {
    const left = Buffer.from(token)
    const right = Buffer.from(secret)
    return left.length === right.length && timingSafeEqual(left, right)
  })
}

function parseEnvironment(value: string | null): EdielEnvironment | null {
  if (value === 'test' || value === 'production') return value
  return null
}

function parseLimit(value: unknown): number {
  const parsed = Number(value ?? 25)
  if (!Number.isFinite(parsed) || parsed <= 0) return 25
  return Math.min(Math.floor(parsed), 100)
}

async function readPostBody(request: NextRequest): Promise<Record<string, unknown>> {
  return request.json().catch(() => ({} as Record<string, unknown>))
}

async function runOutboxProcessor(request: NextRequest, body: Record<string, unknown> = {}) {
  if (expectedSecrets().length === 0) {
    return NextResponse.json(
      { ok: false, error: 'EDIEL_CRON_SECRET or CRON_SECRET is not configured.' },
      { status: 503 }
    )
  }

  if (!isAuthorized(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized.' }, { status: 401 })
  }

  const searchParams = request.nextUrl.searchParams
  let actorUserId: string
  try {
    actorUserId = await resolveConfiguredEdielAutomationActorId()
  } catch (error) {
    console.error('[ediel-outbox-cron] automation actor configuration failed', { code: serverErrorCode(error) })
    return NextResponse.json({ ok: false, error: 'Ediel-automation saknar giltig systemaktör.', code: 'ediel_automation_actor_missing' }, { status: 503 })
  }
  if (searchParams.has('run_id') || searchParams.has('recent')) {
    if (request.method !== 'GET') {
      return NextResponse.json({ok:false,code:'outbox_run_read_requires_get'},{status:405,headers:{Allow:'GET'}})
    }
    return readEdielOutboxRunResponse(searchParams,actorUserId,null)
  }
  const ignoredCompanyId = clean(String(body.companyId ?? body.company_id ?? '')) ?? clean(searchParams.get('companyId')) ?? clean(searchParams.get('company_id'))
  const environment =
    parseEnvironment(String(body.environment ?? '')) ?? parseEnvironment(searchParams.get('environment'))
  const limit = parseLimit(body.limit ?? searchParams.get('limit'))

  try {
    const result = await drainEdielOutbox({
      actorUserId,
      environment,
      limit,
      budgetMs: EDIEL_OUTBOX_SCHEDULED_BUDGET_MS,
      lanes: edielOutboxLanes(),
    })

    const interrupted = result.stoppedBy === 'dependency_failure'
    return NextResponse.json({
      ok: !interrupted,
      source: 'ediel_outbox_cron',
      environment,
      companyId: null,
      ignoredCompanyOverride: ignoredCompanyId ? 'blocked_on_generic_cron' : null,
      result,
    }, { status: interrupted ? 503 : 200 })
  } catch (error) {
    console.error('[ediel-outbox-cron] Run failed', { code: serverErrorCode(error) })
    return NextResponse.json(
      {
        ok: false,
        error: 'Ediel outbox processing failed.', code: 'ediel_outbox_processing_failed',
      },
      { status: 500 }
    )
  }
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => runOutboxProcessor(request))
}

export async function POST(request: NextRequest) {
  return runOutboxProcessor(request, await readPostBody(request))
}
