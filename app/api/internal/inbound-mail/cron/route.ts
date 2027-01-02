import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
// app/api/internal/inbound-mail/cron/route.ts
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { resolveConfiguredEdielAutomationActorId } from '@/lib/ediel/automationActor'
import { e66RequestRetryEnabled } from '@/lib/inbound-mail/e66Steps'
import { serverErrorCode } from '@/lib/logging/serverErrorCode'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// Steg 4: Ediel-cronerna har ett uttryckligt tak. Brevlådans lease (EDIEL_INBOUND_MAILBOX_LEASE_SECONDS,
// högst maxDuration - 60 s) är kortare och förnyas med hjärtslag.
export const maxDuration = 300

function isAuthorized(request: NextRequest): boolean {
  // Surrounding whitespace is not part of a secret, as in every other cron
  // route (lib/automation/scheduledAuth.ts): compare trimmed values only.
  const configuredSecrets = [process.env.EDIEL_INBOUND_CRON_SECRET, process.env.CRON_SECRET]
    .map((secret) => String(secret ?? '').trim())
    .filter(Boolean)
  if (!configuredSecrets.length) return false

  const authorization = request.headers.get('authorization') ?? ''
  const bearer = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length).trim() : null
  const headerSecret = request.headers.get('x-cron-secret')?.trim() ?? null

  return [bearer, headerSecret].some((candidate) => {
    if (!candidate) return false
    const left = Buffer.from(candidate)
    return configuredSecrets.some((secret) => {
      const right = Buffer.from(secret)
      return left.length === right.length && timingSafeEqual(left, right)
    })
  })
}

function parseEnvironment(value: string | null): 'test' | 'production' {
  if (value === 'test' || value === 'production') return value
  throw new Error('environment måste vara test eller production.')
}

function safeInboundErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '')
  if (/mailbox.*missing|mailbox.*not.*found|no active mailbox/i.test(message)) return 'mailbox_config_missing'
  if (/credential|password|username|secret|imap.*env/i.test(message)) return 'imap_credentials_missing'
  if (/authentication|login|AUTHENTICATIONFAILED|Invalid credentials/i.test(message)) return 'imap_login_failed'
  if (/ECONN|ETIMEDOUT|ENOTFOUND|imap.*connect|socket/i.test(message)) return 'imap_connection_failed'
  if (/smime|cms|decrypt|certificate|pfx/i.test(message)) return 'smime_decrypt_failed'
  if (/parse|edifact|payload/i.test(message)) return 'inbound_payload_parse_failed'
  return 'inbound_mail_processing_failed'
}

export async function POST(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }

  if (request.nextUrl.searchParams.get('company_id') || request.nextUrl.searchParams.get('companyId')) {
    return NextResponse.json({ ok: false, error: 'company_id overrides är inte tillåtna för shared mailbox-cron.' }, { status: 400 })
  }

  let environment: 'test' | 'production'
  try {
    environment = parseEnvironment(request.nextUrl.searchParams.get('environment'))
  } catch {
    return NextResponse.json({ ok: false, error: 'environment måste vara test eller production.', code: 'invalid_environment' }, { status: 400 })
  }

  const mailboxId = request.nextUrl.searchParams.get('mailbox_id') ?? request.nextUrl.searchParams.get('mailboxId')
  const debugForceAllowed = request.headers.get('x-gridex-internal-debug') === 'true'
  const force = debugForceAllowed && ['1', 'true', 'yes'].includes((request.nextUrl.searchParams.get('force') ?? '').toLowerCase())

  let actorUserId: string
  try {
    actorUserId = await resolveConfiguredEdielAutomationActorId()
  } catch (error) {
    console.error('[inbound-mail-cron] automation actor configuration failed', { code: serverErrorCode(error) })
    return NextResponse.json({ ok: false, error: 'Ediel-automation saknar giltig systemaktör.', code: 'ediel_automation_actor_missing' }, { status: 503 })
  }

  try {
    const { runInboundEdielMailEngine } = await import('@/lib/inbound-mail/edielMailboxPoller')
    const result = await runInboundEdielMailEngine({
      environment,
      mailboxId,
      force,
      sharedOnly: !mailboxId,
      allowMissingMailboxConfig: true,
      reportDisabledTestMailbox: environment === 'test' && mailboxId === null && !force,
      resumeDurableE66: true,
      resumeDurableE66RequestRetry: e66RequestRetryEnabled(),
      actorUserId,
    })
    // Only mailbox polling is disabled. Other queues still run and their
    // failures must still reach the scheduled job observer.
    if (result.debug?.mailboxStatus === 'disabled') {
      return NextResponse.json({ ok: true, mailboxStatus: 'disabled', reason: 'test_mailbox_not_configured', result })
    }
    return NextResponse.json({ ok: true, result })
  } catch (error) {
    const traceId = randomUUID()
    const code = safeInboundErrorCode(error)
    console.error('[inbound-mail-cron] Run failed', { traceId, environment, code, errorCode: serverErrorCode(error) })
    return NextResponse.json(
      { ok: false, error: 'Inbound mail engine failed.', code, trace_id: traceId, environment, mailbox_id: mailboxId ?? null },
      { status: 500 }
    )
  }
}

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => POST(request))
}
