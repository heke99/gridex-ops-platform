import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
// Ägarbeslut 2026-12-22: larmen mejlas varje minut. En egen cron, så att ett fel i
// kvittensklockorna inte stoppar mejlen och ett fel i mejlen inte stoppar klockorna.
import { NextRequest, NextResponse } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { runAlarmMail } from '@/lib/ediel/operations/alarmMail'
import { internalApiError } from '@/lib/http/apiError'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 55

export async function GET(request: NextRequest) {
  return observeScheduledJob(request, () => executeScheduledJob(request))
}

async function executeScheduledJob(request: NextRequest) {
  if (!authorizeScheduledRequest({ request, dedicatedSecretEnv: 'EDIEL_CRON_SECRET' })) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const result = await runAlarmMail()
    const degraded = result.senderMissing || result.failed > 0
    return NextResponse.json({ ok: !degraded, result }, { status: degraded ? 503 : 200 })
  } catch (error) {
    return internalApiError({ context: 'ediel-alarm-mail-cron', error, code: 'ediel_alarm_mail_failed', message: 'Larmmejlen kunde inte köas.' })
  }
}

export async function POST(request: NextRequest) {
  return GET(request)
}
