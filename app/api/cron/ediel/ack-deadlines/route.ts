import { observeScheduledJob } from '@/lib/ops/scheduledJobReceipt'
// R44.3 rad 188 (R-ALLM-X-063): kvittensklockorna sveps varje minut. Kritisk nivå inträffar
// fem minuter före svarsfristen. Ett svep var femte minut kan därför avisera först när fristen
// går ut. Aviseringen skrivs av databasen i samma transaktion som nivåbytet, så det
// samtidiga svepet i customer-operations-cronen ger ingen dubblett.
import { NextRequest, NextResponse } from 'next/server'
import { authorizeScheduledRequest } from '@/lib/automation/scheduledAuth'
import { validateAutomationUserConfig } from '@/lib/customer-operations/automationConfig'
import { checkAckDeadlines } from '@/lib/ediel/sla/checkAckDeadlines'
import { sweepActorTestWatch } from '@/lib/ediel/sla/actorTestWatch'
import { advanceWithdrawalWatches } from '@/lib/ediel/sla/withdrawalWatch'
import { sweepHeldAreaReplies } from '@/lib/ediel/lastResort/areaRetry'
import { internalApiError } from '@/lib/http/apiError'
import { serverErrorCode } from '@/lib/logging/serverErrorCode'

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
  // NY.68: ärenden om hållna meddelanden, kod 110 och tvåveckorsgränsen. De behöver inte automationskontot och körs först.
  const actorTests = await sweepActorTestWatch().catch((error: unknown) => {
    console.error('[ediel-ack-deadlines] actor test watch failed', { code: serverErrorCode(error) })
    return null
  })
  try {
    const actor = await validateAutomationUserConfig()
    if (!actor.ok || !actor.userId) {
      console.error('[ediel-ack-deadlines] automation user configuration invalid', { issue: actor.issue })
      return NextResponse.json({ ok: false, code: 'ediel_ack_deadlines_not_monitored', issue: actor.issue }, { status: 503 })
    }
    const result = await checkAckDeadlines({ actorUserId: actor.userId, limit: 200 })
    // Rad 230 (PROV.A27): bevakningarna för osäker leverans prövas mot sina avtalsfrister.
    // Ett fel där får inte dölja kvittensklockornas resultat.
    const withdrawals = await advanceWithdrawalWatches({ limit: 100 }).catch((error: unknown) => {
      console.error('[ediel-ack-deadlines] withdrawal watches failed', { code: serverErrorCode(error) })
      return null
    })
    // 13.1. Kör efter larmen så att ett omprov aldrig fördröjer aviseringen.
    const areas = await sweepHeldAreaReplies(actor.userId).catch(() => null)
    const degraded = !areas || areas.failed > 0 || result.readFailures.length > 0 || Boolean(result.historyFailures?.length) || result.unboundTimers === null || !withdrawals || withdrawals.failed > 0 || !actorTests || actorTests.failed > 0
    return NextResponse.json({ ok: !degraded, result, withdrawals, actorTests, areas }, { status: degraded ? 503 : 200 })
  } catch (error) {
    return internalApiError({ context: 'ediel-ack-deadlines-cron', error, code: 'ediel_ack_deadlines_failed', message: 'Svarsfristerna kunde inte kontrolleras.' })
  }
}

export async function POST(request: NextRequest) {
  return GET(request)
}
