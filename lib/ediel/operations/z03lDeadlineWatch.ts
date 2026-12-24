// T25 / J02, T05 och KQ7 för skickad Z03L (R44.3 rad 26 och 120). Tre självständiga
// bevakningar med var sitt ankare, sparade per Z03L i ediel_rule_reviews.
//
// Styrkt mottagning: nätföretagets första CONTRL eller APERAK på samma Z03L visar att den
// var mottagen senast när kvittensen skickades (UNB 0017/0019). Går UNB-tiden inte att läsa
// används tiden då kvittensen kom hit. Vår egen sändtid är aldrig ett bevis på mottagning.
// KQ7 räknas från tillgängligheten hos mottagaren och styrks bara av CONTRL: en APERAK kan
// inte styrka sin egen utgångspunkt.
//
// Prövningen är intern. Den skickar inget och ändrar varken bytet eller utskicket.
import { rulesForSubject, reviewRulesFor, type ReviewRules } from '@/lib/ediel/reviews/reviewRules'
import { shiftToBusinessDay } from '@/lib/ediel/rules/calendar/sfs1930_173'
import { recordRuleReview, reviewRpc, RULE_REVIEW_EDITION, type RuleReviewStatus } from '@/lib/ediel/reviews/ruleReviewStore'
import { watchSwitchT24 } from '@/lib/ediel/operations/switchT24Watch'
import { micros, provenReception, readZ03lEvidence, receptionFrom, type Z03lEvidence } from '@/lib/ediel/operations/z03lEvidence'
import { addCalendarDays, stockholmDateForInstant, stockholmLocalToUtc } from '@/lib/time/stockholm'

export { provenReception, readZ03lEvidence, type Z03lEvidence, type Z03lReception } from '@/lib/ediel/operations/z03lEvidence'

/** T05: EIFS 2025:1 11 kap. 6 §. Längden är registrets dagsperiod för samma paragraf. */
function threeDayDeadline(receivedAt: string, rules: ReviewRules) {
  const period = rules.getRule('Z04L-FRIST').perioder.find(item => item.params.enhet === 'kalenderdagar')
  if (!period) throw new Error('t05_period_missing')
  const nominal = addCalendarDays(stockholmDateForInstant(receivedAt), Number(period.params.langd))
  const date = shiftToBusinessDay(nominal)
  const [year, month, day] = addCalendarDays(date, 1).split('-').map(Number)
  return { nominal, date, endsBefore: stockholmLocalToUtc({ year, month, day }).toISOString() }
}

type Finding = { rule: 'T25' | 'T05' | 'KQ7', status: RuleReviewStatus, dueAt: string | null, dueOn: string | null, outcome: Record<string, unknown> }

export function reviewZ03lDeadlines(input: Z03lEvidence, checkedAt: string,
  rules: (rule: Finding['rule']) => ReviewRules = () => reviewRulesFor(RULE_REVIEW_EDITION)): Finding[] {
  const sentAt = input.sentAt
  const reception = provenReception(input)
  const effects = { canSend: false, grantAccess: false }
  const finding = (rule: Finding['rule'], status: RuleReviewStatus, result: string, final: boolean, extra: Partial<Finding> & { facts?: Record<string, unknown> } = {}): Finding => ({
    rule, status, dueAt: extra.dueAt ?? null, dueOn: extra.dueOn ?? null, outcome: { ...effects, result, final, ...extra.facts } })
  if (!sentAt || !reception) {
    // Utan kvittens larmar KQ5-bevakningen. Här finns inget styrkt ankare att räkna från.
    return (['T25', 'T05', 'KQ7'] as const).map(rule => finding(rule, 'watch', 'reception_not_proven', input.withdrawn))
  }
  const rejected = input.receipts.find(row => row.outcome === 'negative')
  const contrl = input.receipts.filter(row => row.family === 'CONTRL').map(row => receptionFrom(sentAt, row)).find(row => row !== null) ?? null
  const answer = input.confirmations.at(0)
  const answeredAt = answer ? receptionFrom(sentAt, answer) : null
  const now = micros(checkedAt)
  // Accepterad: Z04L har kommit, eller utfallet är ännu okänt. Avvisad eller återtagen Z03L har ingen T25.
  const open = answer !== undefined || (!rejected && !input.withdrawn)
  const anchor = { received: reception.at, available: contrl?.at ?? reception.at, accepted: open }
  const answerRules = rules('T25'), ackRules = rules('KQ7')
  const timeline = answerRules.switchTimeline(anchor)
  const ackTimeline = ackRules === answerRules ? timeline : ackRules.switchTimeline(anchor)

  // Nätföretagets skyldighet är att skicka i tid: den uppgivna sändtiden räcker, liksom att
  // svaret faktiskt var här före fristen.
  const inTime = (limit: bigint, inclusive: boolean) => !!answer && !!answeredAt
    && [answer.receivedAt, answeredAt.at].some(at => inclusive ? micros(at) <= limit : micros(at) < limit)
  const reply = answer ? { confirmationMessageId: answer.id, confirmationReceivedAt: answer.receivedAt } : {}
  const business = (rule: 'T25' | 'T05', limit: string | null, inclusive: boolean, extra: Partial<Finding> & { facts?: Record<string, unknown> } = {}): Finding => {
    const facts = { ...extra.facts, ...reply }
    if (!limit) return finding(rule, 'observed', 'not_applicable', true, { facts })
    const due = { ...extra, facts, dueAt: limit }
    if (answer) return inTime(micros(limit), inclusive) ? finding(rule, 'observed', 'on_time', true, due) : finding(rule, 'late', 'late', true, due)
    if (!open) return finding(rule, 'observed', rejected ? 'rejected' : 'withdrawn', true, due)
    const overdue = inclusive ? now > micros(limit) : now >= micros(limit)
    return overdue ? finding(rule, 'late', 'missing', false, due) : finding(rule, 'watch', 'pending', false, due)
  }
  const t05 = threeDayDeadline(reception.at, rules('T05'))

  const ack = input.receipts.find(row => row.family === 'APERAK')
  const ackAt = ack ? receptionFrom(sentAt, ack) : null
  let kq7: Finding
  if (!contrl) {
    // Tillgängligheten hos nätföretaget är inte styrkt, så fristen kan inte räknas.
    kq7 = finding('KQ7', 'watch', 'availability_not_proven', ack !== undefined || !open)
  } else {
    // Rätt utgångspunkt ligger mellan vår sändning och CONTRL. Bara ett utfall som gäller
    // för hela spannet är säkert.
    const limit = micros(ackTimeline.KQ7)
    const earliest = micros(sentAt) + (limit - micros(contrl.at))
    const due = { dueAt: ackTimeline.KQ7, facts: { availabilityMessageId: contrl.messageId, ...(ack ? { aperakMessageId: ack.id } : {}) } }
    if (ackAt) kq7 = micros(ackAt.at) <= earliest ? finding('KQ7', 'observed', 'on_time', true, due)
      : micros(ackAt.at) > limit ? finding('KQ7', 'late', 'late', true, due) : finding('KQ7', 'observed', 'undetermined', true, due)
    else kq7 = now > limit ? finding('KQ7', 'late', 'missing', false, due) : finding('KQ7', 'watch', 'pending', false, due)
  }
  return [
    business('T25', timeline.T25, true),
    business('T05', t05.endsBefore, false, { dueOn: t05.date, facts: { nominalDate: t05.nominal } }),
    kq7,
  ]
}

export type Z03lWatchResult = { reviewed: number, changed: number, late: number, failed: number }

/** Prövar och sparar T25, T05 och KQ7 för varje Z03L som inte är slutprövad. */
export async function watchZ03lDeadlines(input: { checkedAt?: string, limit?: number } = {}): Promise<Z03lWatchResult> {
  const checkedAt = input.checkedAt ?? new Date().toISOString()
  // T24 har egna kandidater och prövas för sig. Ett fel där stoppar inte de här tre, och tvärtom.
  await watchSwitchT24({ ...input, checkedAt }).catch((cause: unknown) => {
    console.warn('[switch-t24] Bevakningen kunde inte köras', cause instanceof Error ? cause.message : (cause as { code?: string } | null)?.code)
  })
  const { data, error } = await reviewRpc('gridex_z03l_deadline_candidates_v1', { p_checked_at: checkedAt, p_limit: input.limit ?? 100 })
  if (error) throw error
  const result: Z03lWatchResult = { reviewed: 0, changed: 0, late: 0, failed: 0 }
  for (const row of (data ?? []) as { company_id: string, request_id: string }[]) {
    try {
      const facts = await readZ03lEvidence(row.company_id, row.request_id)
      if (!facts?.environment || !facts.originalMessageId) { result.failed += 1; continue }
      const reception = provenReception(facts)
      const rules = await rulesForSubject(row.company_id, 'outbound_request', row.request_id)
      for (const finding of reviewZ03lDeadlines(facts, checkedAt, rules)) {
        const saved = await recordRuleReview(row.company_id, null, {
          evaluatedEdition: rules(finding.rule).reference, environment: facts.environment, ruleId: finding.rule, subjectType: 'outbound_request', subjectKey: row.request_id,
          meteringPointId: facts.meteringPointId, status: finding.status, dueAt: finding.dueAt, dueOn: finding.dueOn,
          inputRefs: { originalMessageId: facts.originalMessageId, sentAt: facts.sentAt, reception }, outcome: finding.outcome,
        })
        if (saved.result !== 'unchanged') result.changed += 1
        if (finding.status === 'late') result.late += 1
      }
      result.reviewed += 1
    } catch (cause) {
      // Ett fel på en Z03L stoppar inte de övriga; raden prövas igen vid nästa körning.
      result.failed += 1
      console.warn('[z03l-deadlines] Prövningen kunde inte sparas', row.request_id, cause instanceof Error ? cause.message : (cause as { code?: string } | null)?.code)
    }
  }
  return result
}
