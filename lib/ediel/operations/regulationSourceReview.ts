// R44.3 rad 130 (J12): gäller EIFS 2025:1 fortfarande när Ei:s föreskriftsrätt går över till
// elsystemförordningen den 1 januari 2027?
//
// reviewDelegation avgör. Underlaget är den lagrade källan (rulebook/eifs20251.ts) med Ei:s
// besked om överföringen, och från årsskiftet en ny kontroll mot Ei som en person registrerar.
// Prövningen sparas per bolag och miljö i ediel_rule_reviews. Svaret styr om mätreglerna
// M01–M13 får väljas i lib/metering/meteringDeadlineReviews.ts:
//   före årsskiftet       reglerna gäller och ingen prövning behövs
//   från årsskiftet       reglerna gäller enligt Ei:s besked, och en ny kontroll begärs
//   kontrollen hålls      reglerna väljs inte för mätperioder från årsskiftet
// Kalendern avgör alltså aldrig ensam om föreskriften gäller. Inget skickas.
import { z } from 'zod'
import { reviewRulesFor, type ReviewRules } from '@/lib/ediel/reviews/reviewRules'
import type { reviewDelegation } from '@/lib/ediel/operations/transitions166'
import { actOnRuleReview, recordRuleReview, RULE_REVIEW_EDITION, type RuleReviewReceipt } from '@/lib/ediel/reviews/ruleReviewStore'
import { EIFS_2025_1_SOURCE as SOURCE } from '@/lib/ediel/rulebook/eifs20251'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { instantMicros } from '@/lib/time/instantMicros'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

export const REGULATION_SOURCE_RULE = 'J12'
const SUBJECT = 'regulation_source'
type Environment = 'test' | 'production'

const recheckSchema = z.strictObject({
  checkedAt: z.string().refine(value => /(?:Z|[+-]\d\d:\d\d)$/.test(value) && instantMicros(value) !== null),
  /** Vad som kontrollerades hos Ei, till exempel register och datum. */
  reference: z.string().trim().min(1).max(300),
  /** Var överföringen framgår. null när den inte framgår; då hålls prövningen. */
  transfer: z.string().trim().min(1).max(500).nullable(),
  applicable: z.boolean(),
  amendment: z.enum(['none', 'decided', 'unknown']),
})
export type RegulationRecheck = z.infer<typeof recheckSchema>
type StoredRecheck = { companyId: string, environment: Environment, facts: RegulationRecheck }

export type RegulationSelection = {
  decision: ReturnType<typeof reviewDelegation>
  result: 'before_transfer' | 'regulation_recheck_due' | 'regulation_rechecked' | 'regulation_not_proven'
}

export function selectRegulationSource(input: { companyId: string, environment: Environment, now: string, recheck: StoredRecheck | null },
  rules: ReviewRules = reviewRulesFor(RULE_REVIEW_EDITION)): RegulationSelection {
  const { source: SOURCE, reviewDelegation } = rules
  // Bemyndigandena ska alla ingå i Ei:s uppräkning av det som överförs.
  const covered = SOURCE.authorisations.every(ordinance => (SOURCE.transfer.ordinances as readonly string[]).includes(ordinance))
  const bind = (companyId: string, environment: Environment) => ({ companyId, environment, caseId: REGULATION_SOURCE_RULE, legalPartyId: companyId, objectId: SOURCE.designation })
  const scope = bind(input.companyId, input.environment)
  const stored = reviewDelegation(scope, { checked: { ...scope, at: input.now, reference: SOURCE.sha256 }, regulation: SOURCE.designation,
    transfer: SOURCE.transfer.wording, applicable: covered, amendment: SOURCE.amendment.status })
  if (stored === 'outside') return { decision: stored, result: 'before_transfer' }
  if (input.recheck) {
    const { companyId, environment, facts } = input.recheck
    const decision = reviewDelegation(scope, { checked: { ...bind(companyId, environment), at: facts.checkedAt, reference: facts.reference },
      regulation: SOURCE.designation, transfer: facts.transfer ?? '', applicable: facts.applicable, amendment: facts.amendment })
    // En kontroll som gjordes före årsskiftet ersätter inte den nya kontrollen.
    if (decision !== 'outside') return { decision, result: decision === 'held' ? 'regulation_not_proven' : 'regulation_rechecked' }
  }
  return { decision: stored, result: stored === 'held' ? 'regulation_not_proven' : 'regulation_recheck_due' }
}

/** Får regeln väljas för mätperioden? En hållen prövning stoppar bara perioder från och med
 * överföringen: tidigare perioder bedöms efter föreskriften som den gällde då. */
export function regulationApplies(selection: RegulationSelection, ruleId: string, periodStart: string | null,
  rules: ReviewRules = reviewRulesFor(RULE_REVIEW_EDITION)): boolean {
  if (!rules.eifs20251Provision(ruleId) || selection.decision !== 'held') return true
  return periodStart !== null && periodStart < rules.source.transfer.effectiveFrom
}

/** Källhänvisningen som sparas med varje regelprövning som vilar på föreskriften. */
export function regulationReference(ruleId: string, rules: ReviewRules = reviewRulesFor(RULE_REVIEW_EDITION)) {
  const { source: SOURCE } = rules
  const provision = rules.eifs20251Provision(ruleId)
  return provision ? { regulation: { designation: SOURCE.designation, section: provision.section, sha256: SOURCE.sha256 } } : {}
}

async function readRecheck(companyId: string, environment: Environment) {
  const { data, error } = await tenantSelect(companyId, 'ediel_rule_reviews', 'company_id,environment,documentation,rule_edition').eq('rule_id', REGULATION_SOURCE_RULE)
    .eq('subject_type', SUBJECT).eq('subject_key', `${SOURCE.designation}:${environment}`).maybeSingle()
  if (error) throw error
  const row = data as unknown as { company_id: string, environment: Environment, documentation: unknown, rule_edition: string } | null
  const facts = recheckSchema.safeParse(row?.documentation)
  const recheck = row && facts.success ? { companyId: row.company_id, environment: row.environment, facts: facts.data } : null
  return { recheck, rules: reviewRulesFor(row ? row.rule_edition : RULE_REVIEW_EDITION) }
}

async function review(companyId: string, environment: Environment, now: string, actorUserId: string | null) {
  const { recheck, rules } = await readRecheck(companyId, environment)
  const { source: SOURCE } = rules
  const selection = selectRegulationSource({ companyId, environment, now, recheck }, rules)
  const receipt = await recordRuleReview(companyId, actorUserId, {
    evaluatedEdition: rules.reference, environment, ruleId: REGULATION_SOURCE_RULE, subjectType: SUBJECT, subjectKey: `${SOURCE.designation}:${environment}`,
    status: selection.result === 'regulation_rechecked' ? 'observed' : 'action_required',
    inputRefs: { designation: SOURCE.designation, sourceUrl: SOURCE.locator, sourceSha256: SOURCE.sha256, sourceRetrievedAt: SOURCE.retrievedAt,
      transferUrl: SOURCE.transfer.locator, transferFrom: SOURCE.transfer.effectiveFrom, registerSha256: SOURCE.amendment.sha256, registerDate: SOURCE.amendment.registerDate,
      recheck: recheck?.facts ?? null },
    outcome: { result: selection.result, decision: selection.decision, rulesSelected: selection.decision !== 'held', canSend: false, grantAccess: false },
    lockedFacts: { designation: SOURCE.designation },
  })
  return { selection, receipt }
}

export type RegulationReader = (companyId: string, environment: Environment) => Promise<RegulationSelection>

/** Prövar högst en gång per bolag och miljö i samma körning. Före årsskiftet läses inget. */
export function regulationReader(input: { now: string, actorUserId?: string | null }): RegulationReader {
  const known = new Map<string, Promise<RegulationSelection>>()
  return (companyId, environment) => {
    const key = `${companyId}|${environment}`
    const found = known.get(key)
    if (found) return found
    const selection = stockholmDateForInstant(input.now) < SOURCE.transfer.effectiveFrom
      ? Promise.resolve(selectRegulationSource({ companyId, environment, now: input.now, recheck: null }))
      : review(companyId, environment, input.now, input.actorUserId ?? null).then(done => done.selection)
    known.set(key, selection)
    return selection
  }
}

/** Registrerar den nya kontrollen mot Ei och prövar om. Hållna mätregler prövas om vid nästa körning. */
export async function documentRegulationRecheck(input: { companyId: string, actorUserId: string, documentation: unknown, now?: Date
  review: { id: string, company_id: string, environment: Environment, rule_id: string, subject_type: string } }): Promise<RuleReviewReceipt> {
  const { companyId, actorUserId } = input
  if (input.review.company_id !== companyId || input.review.rule_id !== REGULATION_SOURCE_RULE || input.review.subject_type !== SUBJECT) throw new Error('ediel_rule_review_not_found')
  const documentation = recheckSchema.parse(input.documentation), now = (input.now ?? new Date()).toISOString()
  if (stockholmDateForInstant(documentation.checkedAt) < SOURCE.transfer.effectiveFrom || instantMicros(documentation.checkedAt)! > instantMicros(now)!) {
    throw new Error('ediel_rule_review_recheck_time_invalid')
  }
  await actOnRuleReview(companyId, actorUserId, input.review.id, { action: 'document', input: { documentation } })
  return (await review(companyId, input.review.environment, now, actorUserId)).receipt
}
