// J01 / T24: tiderna för de tekniska stegen 1.13–1.19 hämtas från bytets egna meddelanden, och
// en person larmas när 24 timmar är hotade eller har passerat. Gäller byten som skickas från 2026-12-31.
//
// Så prövas stegen ((EU) 2026/855, tabell III.1):
//   1.13–1.19 ska rymmas inom 24 timmar från att vi lämnar begäran (1.13) (T24, BD-03). Bara när
//        alla sju tider är kända och ryms räknas bytet som klart i tid. Starten är uppskattad:
//        vilket svenskt klockslag som räknas är inte fastställt (VD01-113).
//   1.15 och 1.17 nätföretagets besked till oss och till alla parter: ett sent besked är försenat.
//   1.16 vårt besked till kunden: så snart resultatet finns, om tekniskt möjligt inom 24 timmar.
//        Om det var möjligt avgör en person (VD01-116).
//   1.18 och 1.19 görs inom 24 timmar med framtida giltighet, eller på bytesdagen. Källorna säger
//        olika (VD01-119, GT7-01), så en tid efter 24 timmar avgörs av en person. En bytesdag långt
//        fram ger i sig varken larm eller ärende: då saknas bara uppgiften.
//
// Det systemet självt kan se:
//   1.13 när vi skickade Z03L.
//   1.15 beskedet till oss: när Z04L med samma ärendereferens kom hit.
//   1.16 beskedet till kunden om just den Z04L: när mejlet lämnades till leverantören.
// Övriga steg görs hos nätföretaget. De registreras med källa och står annars som "Uppgift saknas".
//
// En CONTRL eller APERAK visar att nätföretaget hade tagit emot Z03L "senast" då. Den tiden startar
// T25 och KQ7, inte T24. Här används den bara när beskedet kom mer än 24 timmar efter sändningen
// men inom 24 timmar från mottagningen: då avgör en person.
//
// Registrerade tider kompletterar. Där systemet har en egen tid gäller den, och en avvikande
// registrering visas.
//
// T25/J02 (Z04L inom 24 timmar), T05 och KQ7 har egna bevakningar. Den här prövningen skickar
// inget och ändrar varken bytet eller utskicket.
import { RULE_REVIEW_EDITION, reviewRpc, type RuleReviewReceipt, type RuleReviewRecord, type RuleReviewStatus } from '@/lib/ediel/reviews/ruleReviewStore'
import { reviewRulesFor, rulesForSubject, type ReviewRules } from '@/lib/ediel/reviews/reviewRules'
import { readSwitchT24Case, stepsOnWorkingDays, T24_STEPS, type SwitchT24Case } from '@/lib/ediel/operations/switchT24Evidence'
import { switchT24TimeValid } from '@/lib/ediel/operations/switchT24Text'
import { micros, provenReception, readZ03lEvidence, type Z03lEvidence } from '@/lib/ediel/operations/z03lEvidence'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

/** Driftinställning: så lång tid före fristen varnas en person. Ingen marknadsfrist. */
export const T24_WARNING_MINUTES = 60
/** Driftinställning: så länge efter Z04L får kundens mejl vara på väg innan en person får ärendet. */
export const T24_CUSTOMER_MINUTES = 15
/** Egen gräns: en registrerad tid som skiljer högst så här mycket från systemets är samma händelse. */
export const T24_SAME_TIME_MINUTES = 1
const minutes = (count: number) => BigInt(count) * BigInt(60_000_000)
const DAY = minutes(24 * 60)

export type SwitchT24Basis = 'sent' | 'confirmation_arrival' | 'customer_mail' | 'registered'
export type SwitchT24Step = {
  step: number
  /** Null: uppgift saknas. */
  at: string | null
  basis: SwitchT24Basis | null
  reference: string | null
  /** En registrerad tid som avviker från det systemet självt har sett, eller som inte är möjlig. */
  deviation: { at: string, reference: string } | null
}
export type SwitchT24Result = 'pending' | 'threatened' | 'passed' | 'late' | 'within' | 'undetermined' | 'steps_missing'
  | 'parties_late' | 'customer_late' | 'switch_day_undetermined' | 'customer_not_informed' | 'customer_without_email' | 'switch_day_differs' | 'registration_differs' | 'not_assessable'
  | 'process_unclear' | 'rejected' | 'withdrawn' | 'not_applicable' | 'review_failed'
/**
 * Ett larm om nätföretagets besked (steg 15) eller vårt besked till kunden (steg 16). `event` avgör vad som är
 * samma mejl: för ett byte vars Z04L kom i tid skickas högst ett, vilket steg det än gäller.
 */
export type SwitchT24Alarm = { step: 15 | 16, phase: 'threatened' | 'passed' | 'open', event: 'answer' | 'customer', dueAt: string | null }
export type SwitchT24Assessment = {
  result: SwitchT24Result
  status: RuleReviewStatus
  /** Systemet kan inte se något mer. Bara en ny registrering prövar om. */
  final: boolean
  limitAt: string | null
  alarms: SwitchT24Alarm[]
  /** Allt prövningen gäller just nu. Ett beslut täcker de sakerna. */
  concerns: string[]
  /** Det av `concerns` som kräver en person nu. En ny sak här öppnar ett beslutat ärende. */
  actions: string[]
  switchDate: string | null
  /** Nätföretaget hade tagit emot begäran senast då. En övre gräns, aldrig starttiden. */
  receivedBy: string | null
  steps: SwitchT24Step[]
}
export type SwitchT24Facts = {
  evidence: Z03lEvidence
  switchRequestId: string | null
  switchStatus: string | null
  /** Bekräftad bytesdag, annars den begärda. */
  switchDate: string | null
  /** Null: bytet kan inte knytas till det skickade Z03. */
  process: SwitchT24Case | null
  customerHasEmail: boolean
  customerMail: { at: string, reference: string } | null
}

function buildSteps(facts: SwitchT24Facts, now: bigint): { steps: SwitchT24Step[], received: { at: string, registered: boolean } | null } {
  const { evidence } = facts
  const sentAt = evidence.sentAt!, slack = minutes(T24_SAME_TIME_MINUTES)
  const reception = provenReception(evidence)
  const answer = confirmationOf(evidence)
  const seen = new Map<number, { at: string, basis: SwitchT24Basis, reference: string | null }>([[13, { at: sentAt, basis: 'sent', reference: evidence.originalMessageId }]])
  if (answer) seen.set(15, { at: answer.receivedAt, basis: 'confirmation_arrival', reference: answer.id })
  if (facts.customerMail) seen.set(16, { at: facts.customerMail.at, basis: 'customer_mail', reference: facts.customerMail.reference })
  // En kvittens som kom efter beskedet säger inget om när begäran togs emot.
  const useful = reception && micros(reception.at) <= now && (!answer || micros(reception.at) <= micros(answer.receivedAt))
  let received = useful ? { at: reception.at, registered: false } : null
  const steps = T24_STEPS.map((step): SwitchT24Step => {
    const own = seen.get(step)
    const system = own && micros(own.at) <= now ? own : null
    const row = facts.process?.registered.find(item => item.step === step)
    const registered = row ? { at: row.occurred_at, reference: row.reference } : null
    // Tiden måste finnas i kalendern och kan varken ligga före sändningen eller i framtiden. Källor med hela minuter godtas.
    const possible = registered !== null && switchT24TimeValid(registered.at) && micros(registered.at) <= now && micros(registered.at) + slack >= micros(sentAt)
    let differs = registered !== null && (!possible || (system !== null && !sameTime(system.at, registered.at)))
    if (step === 13 && registered && possible) {
      // Registrerad 1.13 är nätföretagets mottagning. Kvittensen och beskedet är övre gränser för den.
      const bounds = [received?.at, answer && micros(answer.receivedAt) <= now ? answer.receivedAt : null].flatMap(at => at ? [micros(at)] : [])
      differs = bounds.some(bound => micros(registered.at) > bound + slack)
      if (!differs) received = { at: registered.at, registered: true }
    }
    const used = system ?? (registered && possible ? { ...registered, basis: 'registered' as const } : null)
    return { step, at: used?.at ?? null, basis: used?.basis ?? null, reference: used?.reference ?? null, deviation: differs ? registered : null }
  })
  return { steps, received }
}
function sameTime(a: string, b: string) {
  const gap = micros(a) - micros(b)
  return (gap < BigInt(0) ? -gap : gap) <= minutes(T24_SAME_TIME_MINUTES)
}

const confirmationOf = (evidence: Z03lEvidence) =>
  evidence.confirmations.find(row => evidence.sentAt !== null && micros(row.receivedAt) >= micros(evidence.sentAt)) ?? null

type Issue = { key: string, result: SwitchT24Result, status?: RuleReviewStatus, alarm?: SwitchT24Alarm }

/** Utfallet vid en given tidpunkt. Null när Z03L inte är skickad. */
export function assessSwitchT24(facts: SwitchT24Facts, checkedAt: string, rules: ReviewRules = reviewRulesFor(RULE_REVIEW_EDITION)): SwitchT24Assessment | null {
  const { evidence, process } = facts
  if (!evidence.sentAt) return null
  const now = micros(checkedAt), sent = micros(evidence.sentAt)
  const { steps, received } = buildSteps(facts, now)
  const known = (step: number) => { const item = steps.find(row => row.step === step); return item?.at ? { ...item, at: item.at, time: micros(item.at) } : null }
  const checked = known(14), answered = known(15), informed = known(16), notified = known(17), registered = known(18), updated = known(19)
  const limitAt = rules.switchProcessLimit(evidence.sentAt)
  const outcome = (result: SwitchT24Result, status: RuleReviewStatus, more: Partial<SwitchT24Assessment> = {}): SwitchT24Assessment =>
    ({ result, status, final: false, limitAt, alarms: [], concerns: [], actions: [], switchDate: facts.switchDate, receivedBy: received?.at ?? null, steps, ...more })
  const closed = (result: SwitchT24Result) => outcome(result, 'observed', { final: true })

  if (!limitAt) return closed('not_applicable')
  // Ett byte vid inflyttning (Z03LK) prövas aldrig automatiskt.
  if (process && (process.request !== 'Z03L' || !process.normal)) return closed('not_applicable')
  if (['cancelled', 'cancelled_before_start'].includes(facts.switchStatus ?? '')) return closed('withdrawn')
  // En begärd återkallelse kan nekas. Bytet bevakas då vidare.
  if (evidence.withdrawn || ['cancellation_requested', 'cancellation_sent'].includes(facts.switchStatus ?? '')) return outcome('withdrawn', 'watch')
  if (!answered && evidence.receipts.some(row => row.outcome === 'negative' && micros(row.receivedAt) >= sent && micros(row.receivedAt) <= now)) return closed('rejected')
  if (!process) return outcome('process_unclear', 'action_required', { concerns: ['process'], actions: ['process'] })

  // Det viktigaste står först och blir ärendets utfall.
  const issues: Issue[] = []
  const waiting: string[] = []
  const limit = micros(limitAt)
  // Tiden räknas utan uppehåll för helg. Arbetsdagsvillkoret prövas av en person när det inte är styrkt.
  const late = (): RuleReviewStatus => stepsOnWorkingDays(process.workingDaySource,
    [evidence.sentAt, checked?.at, answered?.at, notified?.at, limitAt].flatMap(at => at ? [{ occurred_at: at }] : [])) ? 'late' : 'action_required'
  const alarm = (phase: 'threatened' | 'passed'): SwitchT24Alarm => ({ step: 15, phase, event: 'answer', dueAt: limitAt })
  // Från sändningen är tiden för sen. Håller den från mottagningen avgör en person.
  const unsettled = (time: bigint) => received !== null && time <= micros(received.at) + DAY
  if (!answered) {
    if (now > limit) issues.push({ key: 'passed:15', result: 'passed', status: late(), alarm: alarm('passed') })
    else if (now >= limit - minutes(T24_WARNING_MINUTES)) issues.push({ key: 'before:15', result: 'threatened', alarm: alarm('threatened') })
    else waiting.push('before:15')
  } else if (answered.time > limit) {
    const open = unsettled(answered.time)
    issues.push({ key: `${open ? 'undetermined' : 'late:15'}:${answered.at}`, result: open ? 'undetermined' : 'late',
      status: open ? 'action_required' : late(), alarm: alarm('passed') })
  }
  if (notified && notified.time > limit) {
    const open = unsettled(notified.time)
    issues.push({ key: `${open ? 'undetermined' : 'late'}:17:${notified.at}`, result: open ? 'undetermined' : 'parties_late', status: open ? 'action_required' : late() })
  }
  // Är bytet redan sent eller oavgjort ger de villkorade stegen inget eget skäl.
  const settled = issues.length > 0
  for (const item of steps) {
    if (item.deviation) issues.push({ key: `differs:${item.step}:${item.deviation.at}`, result: 'registration_differs' })
  }
  const slack = minutes(T24_SAME_TIME_MINUTES)
  const wrongOrder = checked && ((answered && checked.time > answered.time + slack) || (received?.registered && checked.time + slack < micros(received.at)))
  // Minutens tolerans får aldrig dölja ett steg efter fristen.
  const checkedTooLate = checked && answered && checked.time > limit && answered.time <= limit
  if (wrongOrder || checkedTooLate) issues.push({ key: `order:${[received?.at, checked.at, answered?.at].map(at => at ?? '').join(':')}`, result: 'not_assessable' })
  if (answered && informed && informed.time + slack < answered.time) issues.push({ key: `order:16:${informed.at}`, result: 'not_assessable' })
  for (const step of [notified, registered, updated]) {
    if (step && checked && step.time + slack < checked.time) issues.push({ key: `order:${step.step}:${step.at}`, result: 'not_assessable' })
  }
  if (updated && updated.time > limit && facts.switchDate && stockholmDateForInstant(updated.at) !== facts.switchDate) {
    issues.push({ key: `day:${updated.at}:${facts.switchDate}`, result: 'switch_day_differs' })
  } else if (!settled) {
    const open = [registered, updated].flatMap(step => step && step.time > limit ? [`${step.step}:${step.at}`] : [])
    if (open.length) issues.push({ key: `undetermined:${open.join(':')}`, result: 'switch_day_undetermined' })
  }
  // Samma nyckel som när beskedet uteblev: ett beslut om kundens besked täcker också att det kom sent.
  if (!settled && answered && informed && informed.time > limit) issues.push({ key: 'customer', result: 'customer_late' })
  if (answered && !informed) {
    // Mejlet får vara på väg en stund. Finns en adress väntar larmet dessutom tills fristen närmar sig.
    const mailed = answered.time + minutes(T24_CUSTOMER_MINUTES)
    const warned = limit - minutes(T24_WARNING_MINUTES)
    if (!facts.customerHasEmail && now >= mailed) issues.push({ key: 'customer', result: 'customer_without_email' })
    else if (facts.customerHasEmail && now >= mailed && now >= warned) {
      issues.push({ key: 'customer', result: 'customer_not_informed',
        alarm: { step: 16, phase: 'open', event: answered.time <= limit ? 'answer' : 'customer', dueAt: limitAt } })
    } else waiting.push('customer')
  }

  const actions = issues.map(item => item.key)
  // När beskedet och kundens mejl är kända finns inget mer som systemet kan se.
  const final = answered !== null && informed !== null
  const common = { actions, concerns: [...actions, ...waiting], alarms: issues.flatMap(item => item.alarm ? [item.alarm] : []), final }
  const first = issues.at(0)
  if (first) return outcome(first.result, first.status ?? 'action_required', common)
  if (!final) return outcome('pending', 'watch', common)
  // Nätföretagets egna steg syns inte här. Det blir inget ärende, men räknas aldrig som uppfyllt.
  return outcome(steps.every(item => item.at) ? 'within' : 'steps_missing', 'observed', common)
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
  const none = { switchStatus: null, switchDate: null, process: null, customerHasEmail: false, customerMail: null }
  if (!switchRequestId) return { evidence, switchRequestId, ...none }
  const found = await tenantSelect(companyId, 'supplier_switch_requests', 'id,status,customer_id,confirmed_start_date,requested_start_date').eq('id', switchRequestId).maybeSingle()
  if (found.error) throw found.error
  const request = found.data as unknown as { status: string | null, customer_id: string, confirmed_start_date: string | null, requested_start_date: string | null } | null
  if (!request) return { evidence, switchRequestId, ...none }
  // Bara om en adress finns lämnar funktionen, aldrig adressen. Därför maskas läsningen inte för skyddade kunder.
  const customer = await tenantSelect(companyId, 'customers', 'id,email').eq('id', request.customer_id).maybeSingle()
  if (customer.error) throw customer.error
  return {
    evidence, switchRequestId, switchStatus: request.status, switchDate: request.confirmed_start_date ?? request.requested_start_date,
    process: await readSwitchT24Case(companyId, switchRequestId, evidence.originalMessageId),
    customerHasEmail: Boolean((customer.data as unknown as { email: string | null } | null)?.email?.trim()),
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
  if (!companyId || !requestId) return null
  const facts = await readSwitchT24Facts(companyId, requestId)
  return facts ? assessSwitchT24(facts, checkedAt, (await rulesForSubject(companyId, 'outbound_request', requestId))('T24')) : null
}

const resultCode = (result: SwitchT24Result) => `switch_24h_${result}`

/**
 * Prövar och sparar T24 för ett skickat Z03. Samma underlag två gånger ändrar inget. Ett beslutat
 * ärende öppnas av databasen bara när `actions` har något som beslutet inte täckte: en tid
 * som visar försening, en ny avvikelse, eller att en frist som bara var hotad har passerat.
 */
async function reviewRequest(companyId: string, requestId: string, checkedAt: string, actorUserId: string | null) {
  const facts = await readSwitchT24Facts(companyId, requestId)
  const rules = (await rulesForSubject(companyId, 'outbound_request', requestId))('T24')
  const assessed = facts && assessSwitchT24(facts, checkedAt, rules)
  if (!facts?.evidence.environment || !assessed) return null
  const { limitAt, steps } = assessed
  // Bara en löpande eller passerad frist har klockslag. Övriga sorteras efter dem, på dagen.
  const running = limitAt !== null && !steps.find(item => item.step === 15)?.at
  const review: RuleReviewRecord & { ruleEdition: string } = {
    ruleEdition: RULE_REVIEW_EDITION, evaluatedEdition: rules.reference,
    environment: facts.evidence.environment, ruleId: 'T24', subjectType: 'outbound_request', subjectKey: requestId,
    meteringPointId: facts.evidence.meteringPointId, status: assessed.status,
    dueAt: running ? limitAt : null, dueOn: !running && limitAt ? stockholmDateForInstant(limitAt) : null,
    // Alla fakta. Databasen öppnar ett beslutat ärende bara när något av dem är nytt.
    inputRefs: { originalMessageId: facts.evidence.originalMessageId, sentAt: facts.evidence.sentAt, receivedBy: assessed.receivedBy, switchRequestId: facts.switchRequestId,
      switchDate: assessed.switchDate, limitPassed: assessed.alarms.some(item => item.phase === 'passed'),
      request: facts.process?.request ?? null, withdrawn: assessed.result === 'withdrawn', customerHasEmail: facts.customerHasEmail,
      steps: steps.filter(item => item.at || item.deviation).map(({ step, at, reference, deviation }) => ({ step, at, reference, deviation })) },
    outcome: { canSend: false, grantAccess: false, result: resultCode(assessed.result), final: assessed.final, limitAt, alarms: assessed.alarms,
      concerns: assessed.concerns, actions: assessed.actions, switchDate: assessed.switchDate, startEstimated: true, receivedBy: assessed.receivedBy, steps,
      missingSteps: steps.filter(item => !item.at).map(item => item.step) },
  }
  const { data, error } = await reviewRpc('gridex_switch_t24_record_v1', { p_company_id: companyId, p_actor_user_id: actorUserId, p_review: review })
  if (error) throw error
  const receipt = data as RuleReviewReceipt | null
  if (!receipt?.id || !['created', 'changed', 'unchanged'].includes(receipt.result)) throw new Error('ediel_rule_review_result_invalid')
  return { assessed, changed: receipt.result !== 'unchanged' }
}

/** Prövar bytet på nytt direkt efter en registrering. */
export async function reviewSwitchT24(companyId: string, switchRequestId: string, actorUserId: string | null, checkedAt = new Date().toISOString()) {
  const requestId = await requestOfSwitch(companyId, switchRequestId)
  return requestId ? (await reviewRequest(companyId, requestId, checkedAt, actorUserId))?.assessed ?? null : null
}

export type SwitchT24WatchResult = { reviewed: number, changed: number, alarms: number, failed: number }

/** Prövar varje skickat Z03 som systemet kan se mer om, eller som har fått en ny registrering. Körs med T25-bevakningen. */
export async function watchSwitchT24(input: { checkedAt?: string, limit?: number } = {}): Promise<SwitchT24WatchResult> {
  const checkedAt = input.checkedAt ?? new Date().toISOString()
  const { data, error } = await reviewRpc('gridex_switch_t24_candidates_v1', { p_checked_at: checkedAt, p_limit: input.limit ?? 100 })
  if (error) throw error
  const result: SwitchT24WatchResult = { reviewed: 0, changed: 0, alarms: 0, failed: 0 }
  for (const row of (data ?? []) as { company_id: string, request_id: string }[]) {
    try {
      const saved = await reviewRequest(row.company_id, row.request_id, checkedAt, null)
      if (!saved) throw new Error('switch_t24_evidence_incomplete')
      result.reviewed += 1
      if (saved.changed) result.changed += 1
      if (saved.assessed.alarms.length) result.alarms += 1
    } catch (cause) {
      // Ett fel på ett byte stoppar inte de övriga. En person får ärendet, och bytet ställer sig sist i kön.
      result.failed += 1
      console.warn('[switch-t24] Prövningen kunde inte sparas', row.request_id, cause instanceof Error ? cause.message : (cause as { code?: string } | null)?.code)
      const failed = await reviewRpc('gridex_switch_t24_failed_v1', { p_company_id: row.company_id, p_request_id: row.request_id, p_rule_edition: RULE_REVIEW_EDITION })
      if (failed.error) console.warn('[switch-t24] Felet kunde inte sparas som ärende', row.request_id, failed.error.message)
    }
  }
  return result
}
