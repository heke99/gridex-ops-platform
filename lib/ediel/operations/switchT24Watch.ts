// J01 / T24: tiderna för de tekniska stegen 1.13–1.19 hämtas från bytets egna meddelanden, och
// en person larmas när 24 timmar är hotade eller har passerat. Gäller från 2026-12-31.
//
// Det systemet självt kan se:
//   1.13 nätföretagets styrkta mottagning av Z03L, enligt dess CONTRL eller APERAK. Vår egen
//        sändtid är aldrig ett bevis på mottagning.
//   1.15 beskedet till oss: när Z04L med samma ärendereferens kom hit.
//   1.16 vårt besked till kunden om just den Z04L: när mejlet lämnades till leverantören.
// Stegen 1.14, 1.17, 1.18 och 1.19 görs hos nätföretaget och syns inte här. Z04L ersätter inget
// av dem. De registreras med källa och står annars som "Uppgift saknas".
//
// Registrerade tider kompletterar. Där systemet har en egen tid gäller den, och en avvikande
// registrering visas. Ett byte räknas som klart i tid bara när alla sju stegen är kända.
//
// T25/J02 (Z04L inom 24 timmar), T05 och KQ7 har egna bevakningar. Den här prövningen skickar
// inget och ändrar varken bytet eller utskicket.
import { RULE_REVIEW_EDITION, reviewRpc, type RuleReviewReceipt, type RuleReviewRecord, type RuleReviewStatus } from '@/lib/ediel/reviews/ruleReviewStore'
import { switchProcessLimit } from '@/lib/ediel/rulebook/r443'
import { observeSwitch } from '@/lib/ediel/operations/switchDeadlines'
import { readSwitchT24Case, stepsOnWorkingDays, T24_STEPS, type SwitchT24Case } from '@/lib/ediel/operations/switchT24Evidence'
import { micros, provenReception, readZ03lEvidence, type Z03lEvidence } from '@/lib/ediel/operations/z03lEvidence'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

/** Driftinställning: så lång tid före fristen varnas en person. Ingen marknadsfrist. */
export const T24_WARNING_MINUTES = 60
const minutes = (count: number) => BigInt(count) * BigInt(60_000_000)

export type SwitchT24Basis = 'receipt_declared' | 'receipt_arrival' | 'confirmation_arrival' | 'customer_mail' | 'registered'
export type SwitchT24Step = {
  step: number
  /** Null: uppgift saknas. */
  at: string | null
  basis: SwitchT24Basis | null
  reference: string | null
  /** En registrerad tid som avviker från det systemet självt har sett, eller som inte är möjlig. */
  deviation: { at: string, reference: string } | null
}
export type SwitchT24Result = 'pending' | 'threatened' | 'passed' | 'late' | 'within' | 'steps_missing' | 'registration_differs' | 'not_assessable'
  | 'reception_not_proven' | 'process_unclear' | 'rejected' | 'withdrawn' | 'not_applicable'
export type SwitchT24Assessment = {
  result: SwitchT24Result
  status: RuleReviewStatus
  /** Slutprövad. Prövas inte om av bevakningen. */
  final: boolean
  /** Bara en registrering kan ändra utfallet. Bevakningen prövar det då bara en gång per dygn. */
  awaitsRegistration: boolean
  limitAt: string | null
  /** Steget som hotar eller har passerat fristen. Ett larm per byte och steg. */
  alarm: { step: number, phase: 'threatened' | 'passed' } | null
  steps: SwitchT24Step[]
}
export type SwitchT24Facts = {
  evidence: Z03lEvidence
  switchRequestId: string | null
  switchStatus: string | null
  /** Null: bytet kan inte knytas till det skickade Z03. */
  process: SwitchT24Case | null
  customerMail: { at: string, reference: string } | null
}

function buildSteps(facts: SwitchT24Facts, sent: bigint, now: bigint): SwitchT24Step[] {
  const { evidence } = facts
  const reception = provenReception(evidence)
  const answer = confirmationOf(evidence)
  const seen = new Map<number, { at: string, basis: SwitchT24Basis, reference: string }>()
  if (reception) seen.set(13, { at: reception.at, basis: reception.basis, reference: reception.messageId })
  if (answer) seen.set(15, { at: answer.receivedAt, basis: 'confirmation_arrival', reference: answer.id })
  if (facts.customerMail) seen.set(16, { at: facts.customerMail.at, basis: 'customer_mail', reference: facts.customerMail.reference })
  return T24_STEPS.map(step => {
    const own = seen.get(step)
    const system = own && micros(own.at) <= now ? own : null
    const row = facts.process?.registered.find(item => item.step === step)
    const registered = row ? { at: row.occurred_at, reference: row.reference } : null
    // Inget steg kan ligga före sändningen eller i framtiden. Källor med hela minuter godtas.
    const possible = registered !== null && micros(registered.at) <= now && micros(registered.at) + minutes(1) > sent
    const used = system ?? (registered && possible ? { ...registered, basis: 'registered' as const } : null)
    const differs = registered !== null && (!possible || (system !== null && micros(system.at) !== micros(registered.at)))
    return { step, at: used?.at ?? null, basis: used?.basis ?? null, reference: used?.reference ?? null, deviation: differs ? registered : null }
  })
}

const confirmationOf = (evidence: Z03lEvidence) =>
  evidence.confirmations.find(row => evidence.sentAt !== null && micros(row.receivedAt) >= micros(evidence.sentAt)) ?? null

/** Utfallet vid en given tidpunkt. Null när Z03L inte är skickad. */
export function assessSwitchT24(facts: SwitchT24Facts, checkedAt: string): SwitchT24Assessment | null {
  const { evidence, process } = facts
  if (!evidence.sentAt) return null
  const now = micros(checkedAt)
  const steps = buildSteps(facts, micros(evidence.sentAt), now)
  const time = (step: number) => steps.find(item => item.step === step)?.at ?? null
  const started = time(13)
  const limitAt = started ? switchProcessLimit(started) : null
  const outcome = (result: SwitchT24Result, status: RuleReviewStatus, more: Partial<SwitchT24Assessment> = {}): SwitchT24Assessment =>
    ({ result, status, final: false, awaitsRegistration: false, limitAt, alarm: null, steps, ...more })
  const closed = (result: SwitchT24Result) => outcome(result, 'observed', { final: true })

  if (!switchProcessLimit(evidence.sentAt)) return closed('not_applicable')
  // Ett byte vid inflyttning (Z03LK) prövas aldrig automatiskt.
  if (process && (process.request !== 'Z03L' || !process.normal)) return closed('not_applicable')
  if (['cancelled', 'cancelled_before_start'].includes(facts.switchStatus ?? '')) return closed('withdrawn')
  // En begärd återkallelse kan nekas. Bytet bevakas då vidare.
  if (evidence.withdrawn || ['cancellation_requested', 'cancellation_sent'].includes(facts.switchStatus ?? '')) return outcome('withdrawn', 'watch')
  const answered = time(15) !== null
  if (!answered && evidence.receipts.some(row => row.outcome === 'negative' && micros(row.receivedAt) <= now)) return closed('rejected')
  if (!process) return outcome('process_unclear', 'action_required')
  if (!limitAt) {
    // Utan styrkt mottagning finns ingen starttid att räkna från. Kvittensen bevakas för sig.
    const overdue = answered || now > micros(evidence.sentAt) + minutes(24 * 60)
    return outcome('reception_not_proven', overdue ? 'action_required' : 'watch')
  }

  const limit = micros(limitAt)
  // Systemet kan självt se om 1.15 och 1.16 har gjorts.
  const open = steps.find(item => [15, 16].includes(item.step) && !item.at)
  const late = steps.find(item => item.at && micros(item.at) >= limit)
  if (late || (open && now >= limit)) {
    const step = Math.min(late?.step ?? 99, open?.step ?? 99)
    // Tiden räknas utan uppehåll för helg. Arbetsdagsvillkoret prövas av en person när det inte är styrkt.
    const days = [...steps.flatMap(item => item.at ? [{ occurred_at: item.at }] : []), { occurred_at: limitAt }]
    return outcome(open ? 'passed' : 'late', stepsOnWorkingDays(process.workingDaySource, days) ? 'late' : 'action_required',
      { final: !open, alarm: { step, phase: 'passed' } })
  }
  if (open && now >= limit - minutes(T24_WARNING_MINUTES)) {
    return outcome('threatened', 'action_required', { alarm: { step: open.step, phase: 'threatened' } })
  }
  const known = steps.flatMap(item => item.at && item.reference ? [{ step: item.step, at: item.at, reference: item.reference }] : [])
  if (known.length < T24_STEPS.length) {
    return now > limit ? outcome('steps_missing', 'action_required', { awaitsRegistration: true }) : outcome('pending', 'watch')
  }
  if (steps.some(item => item.deviation)) return outcome('registration_differs', 'action_required', { awaitsRegistration: true })
  const observed = observeSwitch(process.scope, {
    rule: 'T24', request: process.request, normal: process.normal,
    workingDayVerified: stepsOnWorkingDays(process.workingDaySource, known.map(item => ({ occurred_at: item.at }))),
    steps: known.map(item => ({ ...process.scope, ...item })),
  })
  return observed.status === 'within' ? closed('within') : outcome('not_assessable', 'action_required', { awaitsRegistration: true })
}

/** Kundens besked om bytet för en viss Z04L. Bara ett mejl som har lämnats till leverantören räknas. */
async function readCustomerMail(companyId: string, confirmationId: string | null): Promise<SwitchT24Facts['customerMail']> {
  if (!confirmationId) return null
  const { data, error } = await tenantSelect(companyId, 'communication_logs', 'id,sent_at').eq('event_key', 'switch.confirmed')
    .eq('metadata->>source_event_id', `ediel:${confirmationId}:supplier_switch_accepted`).eq('metadata->>recipient_role', 'customer')
    .in('status', ['sent', 'delivered', 'complained']).not('sent_at', 'is', null).order('sent_at', { ascending: true }).limit(1)
  if (error) throw error
  const row = ((data ?? []) as unknown as { id: string, sent_at: string }[]).at(0)
  return row ? { at: row.sent_at, reference: row.id } : null
}

/** Underlaget för ett skickat Z03 i bolaget, eller null när det inte finns. Läser bara. */
async function readSwitchT24Facts(companyId: string, requestId: string): Promise<SwitchT24Facts | null> {
  const evidence = await readZ03lEvidence(companyId, requestId)
  if (!evidence?.originalMessageId || !evidence.environment) return null
  const original = await tenantSelect(companyId, 'ediel_messages', 'id,switch_request_id').eq('id', evidence.originalMessageId).maybeSingle()
  if (original.error) throw original.error
  const switchRequestId = (original.data as unknown as { switch_request_id: string | null } | null)?.switch_request_id ?? null
  if (!switchRequestId) return { evidence, switchRequestId, switchStatus: null, process: null, customerMail: null }
  const found = await tenantSelect(companyId, 'supplier_switch_requests', 'id,status').eq('id', switchRequestId).maybeSingle()
  if (found.error) throw found.error
  return {
    evidence, switchRequestId, switchStatus: (found.data as unknown as { status: string | null } | null)?.status ?? null,
    process: await readSwitchT24Case(companyId, switchRequestId, evidence.originalMessageId),
    customerMail: await readCustomerMail(companyId, confirmationOf(evidence)?.id ?? null),
  }
}

/** Det skickade Z03 som gäller för bytesärendet. */
async function requestOfSwitch(companyId: string, switchRequestId: string): Promise<string | null> {
  const found = await tenantSelect(companyId, 'supplier_switch_requests', 'id,outbound_z03_message_id').eq('id', switchRequestId).maybeSingle()
  if (found.error) throw found.error
  const messageId = (found.data as unknown as { outbound_z03_message_id: string | null } | null)?.outbound_z03_message_id
  if (!messageId) return null
  const message = await tenantSelect(companyId, 'ediel_messages', 'id,outbound_request_id').eq('id', messageId).maybeSingle()
  if (message.error) throw message.error
  return (message.data as unknown as { outbound_request_id: string | null } | null)?.outbound_request_id ?? null
}

/** Bytets tider och utfall just nu, för bytessidan. Null när ingen Z03L är skickad. Sparar inget. */
export async function readSwitchT24Timeline(companyId: string | null, switchRequestId: string, checkedAt = new Date().toISOString()): Promise<SwitchT24Assessment | null> {
  const requestId = companyId ? await requestOfSwitch(companyId, switchRequestId) : null
  const facts = companyId && requestId ? await readSwitchT24Facts(companyId, requestId) : null
  return facts ? assessSwitchT24(facts, checkedAt) : null
}

/** Utfall som en ny registrering kan ge och som en person behöver ta ställning till även efter ett beslut. */
const REOPENS_DECIDED: readonly SwitchT24Result[] = ['late', 'registration_differs', 'not_assessable']
const resultCode = (result: SwitchT24Result) => `switch_24h_${result}`

/**
 * Prövar och sparar T24 för ett skickat Z03. Samma underlag två gånger ändrar inget.
 * En beslutad prövning skrivs aldrig om av bevakningen, inte heller när tiden har gått eller
 * beräkningen har ändrats. Den öppnas bara när någon registrerar ett steg som ger ett nytt utfall
 * som kräver åtgärd.
 */
async function reviewRequest(companyId: string, requestId: string, checkedAt: string, registeredBy: { actorUserId: string | null } | null) {
  const facts = await readSwitchT24Facts(companyId, requestId)
  const assessed = facts && assessSwitchT24(facts, checkedAt)
  if (!facts?.evidence.environment || !assessed) return null
  // Prövningar som bara väntar på en registrering får dag i stället för klockslag. De sorteras
  // då efter dem där en frist löper eller har passerat.
  const { limitAt, awaitsRegistration } = assessed
  const review: RuleReviewRecord & { ruleEdition: string } = {
    ruleEdition: RULE_REVIEW_EDITION,
    environment: facts.evidence.environment, ruleId: 'T24', subjectType: 'outbound_request', subjectKey: requestId,
    meteringPointId: facts.evidence.meteringPointId, status: assessed.status,
    dueAt: awaitsRegistration ? null : limitAt, dueOn: awaitsRegistration && limitAt ? stockholmDateForInstant(limitAt) : null,
    inputRefs: { originalMessageId: facts.evidence.originalMessageId, sentAt: facts.evidence.sentAt, switchRequestId: facts.switchRequestId },
    outcome: { canSend: false, grantAccess: false, result: resultCode(assessed.result), final: assessed.final, awaitsRegistration, limitAt,
      alarm: assessed.alarm, steps: assessed.steps, missingSteps: assessed.steps.filter(item => !item.at).map(item => item.step) },
  }
  const { data, error } = await reviewRpc('gridex_switch_t24_record_v1', { p_company_id: companyId, p_actor_user_id: registeredBy?.actorUserId ?? null,
    p_review: review, p_may_reopen: registeredBy !== null && REOPENS_DECIDED.includes(assessed.result) })
  if (error) throw error
  const receipt = data as RuleReviewReceipt | null
  if (!receipt?.id || !['created', 'changed', 'unchanged'].includes(receipt.result)) throw new Error('ediel_rule_review_result_invalid')
  return { assessed, changed: receipt.result !== 'unchanged' }
}

/** Prövar bytet på nytt direkt efter en registrering. */
export async function reviewSwitchT24(companyId: string, switchRequestId: string, actorUserId: string | null, checkedAt = new Date().toISOString()) {
  const requestId = await requestOfSwitch(companyId, switchRequestId)
  return requestId ? (await reviewRequest(companyId, requestId, checkedAt, { actorUserId }))?.assessed ?? null : null
}

export type SwitchT24WatchResult = { reviewed: number, changed: number, alarms: number, failed: number }

/** Prövar varje skickat Z03 från 2026-12-31 som inte är slutprövat. Körs med T25-bevakningen. */
export async function watchSwitchT24(input: { checkedAt?: string, limit?: number } = {}): Promise<SwitchT24WatchResult> {
  const checkedAt = input.checkedAt ?? new Date().toISOString()
  const { data, error } = await reviewRpc('gridex_switch_t24_candidates_v1', { p_checked_at: checkedAt, p_limit: input.limit ?? 100 })
  if (error) throw error
  const result: SwitchT24WatchResult = { reviewed: 0, changed: 0, alarms: 0, failed: 0 }
  for (const row of (data ?? []) as { company_id: string, request_id: string }[]) {
    try {
      const saved = await reviewRequest(row.company_id, row.request_id, checkedAt, null)
      if (!saved) { result.failed += 1; continue }
      result.reviewed += 1
      if (saved.changed) result.changed += 1
      if (saved.assessed.alarm) result.alarms += 1
    } catch (cause) {
      // Ett fel på ett byte stoppar inte de övriga; det prövas igen vid nästa körning.
      result.failed += 1
      console.warn('[switch-t24] Prövningen kunde inte sparas', row.request_id, cause instanceof Error ? cause.message : (cause as { code?: string } | null)?.code)
    }
  }
  return result
}
