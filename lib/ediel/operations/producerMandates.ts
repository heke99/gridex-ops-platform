// B.Q20 / R09 (R44.3 rad 286), ägarbeslut 2026-12-21: ombud för elproducenter.
//
// Ett registrerat producentmandat ger ett ärende under manuell handläggning när en ansökan
// om start eller avslut görs. reviewApplication (lib/ediel/rulebook/applicationReview.ts)
// avgör utfallet. Mandatet gör inte bolaget till DGI: Z13 och Z18 är fortsatt spärrade utan
// styrkt DGI-roll, och ingenting skickas härifrån. Källan definierar inte nätföretagets
// process, så ärendet drivs genom kontakt med nätföretaget och avgörs av en person.
import { z } from 'zod'
import { reviewRulesFor, rulesForSubject, type ReviewRules } from '@/lib/ediel/reviews/reviewRules'
import { actOnRuleReview, openRuleReviews, recordRuleReview, reviewRpc, type OpenRuleReview, type RuleReviewReceipt } from '@/lib/ediel/reviews/ruleReviewStore'
import { resolveCanonicalTenantEdielIdentity, tenantHasMarketRole } from '@/lib/ediel/tenant/tenantEdielIdentity'
import { currentStockholmCalendarDate, strictIsoDate } from '@/lib/time/stockholm'

const RULE = 'B.Q20'
const APPLICATION = 'producer_application'
const END_WATCH = 'producer_mandate_end'
const uuid = z.string().uuid()
const day = z.string().refine(value => { try { return strictIsoDate(value) === value } catch { return false } })
const operation = z.enum(['start', 'end'])

export const producerMandateSchema = z.strictObject({
  environment: z.enum(['test', 'production']), producerCustomerId: uuid, meteringPointId: uuid,
  operations: z.array(operation).nonempty(), scopeDescription: z.string().trim().min(3).max(500),
  documentReference: z.string().trim().min(1).max(300), documentId: uuid.nullable(), validFrom: day, validTo: day.nullable(),
})
const basisSchema = z.object({
  mandateId: uuid, environment: z.enum(['test', 'production']), producerCustomerId: uuid, meteringPointId: uuid,
  operations: z.array(operation), documentReference: z.string(), validFrom: z.string(), validTo: z.string().nullable(),
  pointReference: z.string().nullable(), gridOwnerEdielId: z.string().nullable(),
  state: z.enum(['valid', 'not_yet_valid', 'expired', 'revoked', 'wrong_party', 'not_production_point', 'legal_party_missing']),
})
type Basis = z.infer<typeof basisSchema>
type Operation = z.infer<typeof operation>

async function call(name: string, args: Record<string, unknown>) {
  const { data, error } = await reviewRpc(name, args)
  if (error) throw error
  return data
}

export async function registerProducerMandate(input: { companyId: string, actorUserId: string, mandate: unknown }): Promise<string> {
  const mandate = producerMandateSchema.parse(input.mandate)
  const data = await call('gridex_producer_mandate_register_v1', { p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_input: mandate })
  return uuid.parse((data as { id?: unknown } | null)?.id)
}

async function readBasis(companyId: string, mandateId: string, on: string): Promise<Basis> {
  const data = await call('gridex_producer_mandate_basis_v1', { p_company_id: companyId, p_mandate_id: mandateId, p_on: on })
  if (!data) throw new Error('producer_mandate_not_found')
  return basisSchema.parse(data)
}

/** Prövar ansökan mot mandatets läge i dag och sparar utfallet. */
async function reviewProducerApplication(companyId: string, actorUserId: string | null, basis: Basis, facts: {
  operation: Operation, requestedOn: string, responsibleUserId: string | null, followUpOn: string | null
}, known?: ReviewRules): Promise<RuleReviewReceipt> {
  // Bolagets egen identitet och roll läses ur aktörsregistret. Saknas den blir utfallet
  // utredning; mandatet kan aldrig ersätta den.
  const identity = await resolveCanonicalTenantEdielIdentity({ companyId, environment: basis.environment }).catch(() => null)
  const reference = `${basis.mandateId}:${facts.operation}:${facts.requestedOn}`
  const scope = {
    tenant: companyId, principal: identity?.legalEdielId ?? '', counterpart: basis.gridOwnerEdielId ?? '',
    point: basis.pointReference ?? '', reference, environment: basis.environment,
  }
  const allowed = basis.state === 'valid' && basis.operations.includes(facts.operation)
  const rules = known ?? (await rulesForSubject(companyId, APPLICATION, reference))(RULE)
  const decision = rules.reviewApplication(scope, {
    kind: 'producer', operation: facts.operation,
    mandate: { scope, basis: 'producer_mandate', source: basis.documentReference, verified: allowed },
    ...(identity && tenantHasMarketRole(identity, 'energy_service_company')
      ? { dgi: { scope, basis: 'dgi_registration', source: `tenant_actor_roles:${identity.legalActorId}`, verified: true } } : {}),
  })
  return recordRuleReview(companyId, actorUserId, {
    evaluatedEdition: rules.reference, environment: basis.environment, ruleId: RULE, subjectType: APPLICATION, subjectKey: reference, meteringPointId: basis.meteringPointId,
    // Även en styrkt DGI-roll går via handläggaren: ansökan skickas aldrig härifrån.
    status: 'action_required', dueOn: facts.followUpOn,
    inputRefs: { mandateId: basis.mandateId, mandateState: basis.state, gridOwnerEdielId: basis.gridOwnerEdielId,
      legalActorId: identity?.legalActorId ?? null, dgiRoleProven: Boolean(identity && tenantHasMarketRole(identity, 'energy_service_company')) },
    outcome: { ...decision, result: allowed ? 'manual_handling' : 'stopped',
      stopReason: allowed ? null : basis.state === 'valid' ? 'operation_not_in_mandate' : basis.state, canSend: false, grantAccess: false },
    lockedFacts: { mandateId: basis.mandateId, operation: facts.operation, requestedOn: facts.requestedOn },
    responsibleUserId: facts.responsibleUserId,
  })
}

/** Bevakar att avslutet hanteras hos nätföretaget när mandatet löper ut, återkallas eller blir ogiltigt. */
async function reviewMandateEnd(companyId: string, actorUserId: string | null, basis: Basis, responsibleUserId: string | null, known?: ReviewRules) {
  const rules = known ?? (await rulesForSubject(companyId, END_WATCH, basis.mandateId))(RULE)
  const ended = basis.state !== 'valid' && basis.state !== 'not_yet_valid'
  return recordRuleReview(companyId, actorUserId, {
    evaluatedEdition: rules.reference, environment: basis.environment, ruleId: RULE, subjectType: END_WATCH, subjectKey: basis.mandateId, meteringPointId: basis.meteringPointId,
    status: ended ? 'action_required' : 'watch', dueOn: basis.validTo,
    inputRefs: { mandateId: basis.mandateId, mandateState: basis.state, gridOwnerEdielId: basis.gridOwnerEdielId },
    outcome: { rule: RULE, watch: 'end', result: ended ? 'end_to_be_handled' : 'mandate_active', canSend: false, grantAccess: false },
    lockedFacts: { mandateId: basis.mandateId }, responsibleUserId,
  })
}

/** Ansökan om start eller avslut. Ett ogiltigt mandat stoppar ansökan och inget ärende skapas. */
export async function applyForProducer(input: {
  companyId: string, actorUserId: string, mandateId: string, operation: string, requestedOn: string, responsibleUserId: string | null, now?: Date
}): Promise<RuleReviewReceipt> {
  const mandateId = uuid.parse(input.mandateId), requested = operation.parse(input.operation), requestedOn = day.parse(input.requestedOn)
  const basis = await readBasis(input.companyId, mandateId, currentStockholmCalendarDate(input.now))
  if (basis.state !== 'valid') throw new Error(`producer_mandate_${basis.state}`)
  if (!basis.operations.includes(requested)) throw new Error('producer_mandate_operation_not_allowed')
  // Mandatet måste gälla även den dag som ansökan avser.
  const onRequestedDay = await readBasis(input.companyId, mandateId, requestedOn)
  if (onRequestedDay.state !== 'valid') throw new Error(`producer_mandate_${onRequestedDay.state}`)
  const responsibleUserId = input.responsibleUserId ?? input.actorUserId
  const receipt = await reviewProducerApplication(input.companyId, input.actorUserId, basis, { operation: requested, requestedOn, responsibleUserId, followUpOn: null })
  if (requested === 'start') await reviewMandateEnd(input.companyId, input.actorUserId, basis, responsibleUserId)
  return receipt
}

const progress = z.strictObject({
  gridContactedOn: day.nullable(), gridReference: z.string().trim().max(300).nullable(), gridAnsweredOn: day.nullable(),
  /** Handläggarens egen uppföljningsdag. Källan ger ingen frist. */
  followUpOn: day.nullable(),
})
const locked = z.object({ mandateId: uuid, operation, requestedOn: day })

async function reexamine(companyId: string, actorUserId: string | null, review: Pick<OpenRuleReview, 'subject_type' | 'locked_facts' | 'documentation' | 'rule_edition'>, now?: Date) {
  const rules = reviewRulesFor(review.rule_edition)
  const mandateId = uuid.parse(review.locked_facts.mandateId)
  const basis = await readBasis(companyId, mandateId, currentStockholmCalendarDate(now))
  if (review.subject_type === END_WATCH) return reviewMandateEnd(companyId, actorUserId, basis, null, rules)
  const facts = locked.parse(review.locked_facts)
  const followUpOn = day.nullable().catch(null).parse(review.documentation.followUpOn ?? null)
  return reviewProducerApplication(companyId, actorUserId, basis, { ...facts, responsibleUserId: null, followUpOn }, rules)
}

/** Handläggarens anteckning om kontakten med nätföretaget. Mandatet prövas om först. */
export async function recordProducerProgress(input: { companyId: string, actorUserId: string, review: OpenRuleReview, documentation: unknown, now?: Date }) {
  if (input.review.company_id !== input.companyId || input.review.subject_type !== APPLICATION) throw new Error('producer_case_not_found')
  const documentation = progress.parse(input.documentation)
  await reexamine(input.companyId, input.actorUserId, input.review, input.now)
  await actOnRuleReview(input.companyId, input.actorUserId, input.review.id, { action: 'document', input: { documentation } })
  return reexamine(input.companyId, input.actorUserId, { ...input.review, documentation }, input.now)
}

export async function revokeProducerMandate(input: { companyId: string, actorUserId: string, mandateId: string, reference: string, now?: Date }) {
  await call('gridex_producer_mandate_revoke_v1', { p_company_id: input.companyId, p_actor_user_id: input.actorUserId,
    p_mandate_id: uuid.parse(input.mandateId), p_reference: input.reference })
  // Återkallelsen stoppar mandatets öppna ärenden direkt.
  for (const review of await openRuleReviews([RULE], [APPLICATION, END_WATCH], 500, input.companyId)) {
    if (review.locked_facts.mandateId === input.mandateId) await reexamine(input.companyId, input.actorUserId, review, input.now)
  }
}

/** Schemalagd omprövning: ett mandat som löpt ut eller fått fel part stoppar ärendet. */
export async function reexamineProducerCases(input: { limit?: number, now?: Date } = {}) {
  const result = { reviewed: 0, changed: 0, failed: 0 }
  for (const review of await openRuleReviews([RULE], [APPLICATION, END_WATCH], input.limit ?? 100)) {
    try {
      if ((await reexamine(review.company_id, null, review, input.now)).result !== 'unchanged') result.changed += 1
      result.reviewed += 1
    } catch (error) {
      result.failed += 1
      console.warn('[producer-mandates] Omprövningen kunde inte sparas', review.id, error instanceof Error ? error.message : (error as { code?: string } | null)?.code)
    }
  }
  return result
}
