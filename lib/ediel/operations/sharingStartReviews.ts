// Sak.S07 (R44.3 rad 247 R14 och 280 R03; r4456 SV.10, R5.04): energidelning med en begärd start
// utanför fönstret i lib/ediel/energySharing/startWindow.ts. En start före anmälan räcker inte.
//
// Frågan registreras när anmälan registreras, när en Z13S hålls för Sak.S07 och av det
// schemalagda jobbet. reviewApplication avgör. Begärt datum, undertyp, verifikation och
// mottagningstid låses i ärendet, som har en ansvarig och ligger kvar tills en person har
// avgjort det med hänvisning till ett uttryckligt besked. En öppen fråga vars start ligger i
// fönstret avslutas av jobbet. Ingenting skickas och inget datum ändras.
import { z } from 'zod'
import { wireEdielCapability } from '@/lib/ediel/core/futureCapabilityPolicy'
import { actOnRuleReview, recordRuleReview, reviewRpc, type RuleReviewReceipt } from '@/lib/ediel/reviews/ruleReviewStore'
import { rulesForSubject } from '@/lib/ediel/reviews/reviewRules'
import { resolveCanonicalTenantEdielIdentity, tenantHasMarketRole } from '@/lib/ediel/tenant/tenantEdielIdentity'
import { instantMicros } from '@/lib/time/instantMicros'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

const RULE = 'Sak.S07'
export const SHARING_START_SUBJECT = 'sharing_start'
const uuid = z.string().uuid()
const environment = z.enum(['test', 'production'])
const requestSchema = z.object({
  requestId: uuid, reference: z.string(), principal: z.string(), counterpart: z.string(), requestedStart: z.string().regex(/^\d{12}$/),
  subtype: z.string(), edition: z.string(), measurementMethod: z.string(), environment, status: z.string(), sentAt: z.string().nullable(),
  preparedAt: z.string(), preparedBy: uuid,
})
const basisSchema = z.object({
  companyId: uuid, caseId: uuid, customerId: uuid.nullable(), caseStatus: z.string(), purpose: z.string(), notifiedAt: z.string(),
  sharingStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), confirmedAt: z.string().nullable(), createdBy: uuid,
  pointReference: z.string(), meteringPointId: uuid.nullable(), meteringMethod: z.string().nullable(), gridOwnerEdielId: z.string().nullable(),
  networkStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), environment, requests: z.array(requestSchema),
  reviews: z.record(z.string(), z.object({ documentation: z.record(z.string(), z.unknown()), lockedFacts: z.record(z.string(), z.unknown()) })),
})
type Basis = z.infer<typeof basisSchema>
type Request = z.infer<typeof requestSchema>

/** Styrkt mottagning hos nätföretaget (K02), registrerad av handläggaren med källa. */
export const receiptFactSchema = z.strictObject({
  k02: z.string().refine(value => /(?:Z|[+-]\d\d:\d\d)$/.test(value) && instantMicros(value) !== null), reference: z.string().trim().min(1).max(300),
})

async function readBasis(companyId: string, caseId: string): Promise<Basis | null> {
  const { data, error } = await reviewRpc('gridex_sharing_start_basis_v1', { p_company_id: companyId, p_case_id: caseId })
  if (error) throw error
  return data === null || data === undefined ? null : basisSchema.parse(data)
}

type Known = Basis['reviews'][string]
type Question = { subjectKey: string, day: string, f302: string, subtype: string, edition: string, quarter: boolean, principal: string | null, counterpart: string,
  reference: string, verification: string, environment: 'test' | 'production', responsible: string, requestId: string | null }

/** Vad som begärs: en förberedd Z13S, eller själva anmälan när ingen begäran finns ännu. */
function questions(basis: Basis): Question[] {
  const s19 = (day: string) => wireEdielCapability({ messageCode: 'Z13', subtypeOrReasonCode: 'S19', referenceDate: day }) === 'energy_sharing'
  const verification = `energy_sharing_case:${basis.caseId}`
  const fromRequest = (request: Request): Question => ({
    subjectKey: `${basis.caseId}:${request.requestId}`, day: stockholmDateForInstant(request.sentAt ?? request.preparedAt), f302: request.requestedStart,
    subtype: request.subtype, edition: request.edition, quarter: request.measurementMethod === 'Z04', principal: request.principal, counterpart: request.counterpart,
    reference: request.reference, verification, environment: request.environment, responsible: request.preparedBy, requestId: request.requestId,
  })
  const requests = basis.requests.map(fromRequest)
  // Anmälans egen fråga prövas om så länge den finns, även när en begäran har förberetts.
  if (!basis.sharingStartDate || (requests.length && !basis.reviews[basis.caseId])) return requests
  const day = stockholmDateForInstant(basis.notifiedAt)
  return [...requests, {
    subjectKey: basis.caseId, day, f302: `${basis.sharingStartDate.replaceAll('-', '')}0000`, subtype: s19(day) ? 'S19' : 'S17', edition: s19(day) ? 'P27' : 'P26',
    quarter: basis.meteringMethod === 'Z04', principal: null, counterpart: basis.gridOwnerEdielId ?? '', reference: basis.caseId, verification,
    environment: basis.environment, responsible: basis.createdBy, requestId: null,
  }]
}

async function review(basis: Basis, question: Question, actorUserId: string | null, known: Known | null): Promise<RuleReviewReceipt | null> {
  const start = `${question.f302.slice(0, 4)}-${question.f302.slice(4, 6)}-${question.f302.slice(6, 8)}`
  // Bara en start utanför fönstret är en fråga. En öppen fråga prövas alltid om.
  const rules = (await rulesForSubject(basis.companyId, SHARING_START_SUBJECT, question.subjectKey))(RULE)
  const window = rules.energySharingStartWindow({ start, day: question.day, networkStart: basis.networkStart })
  if (!known && window.result !== 'outside') return null
  const identity = await resolveCanonicalTenantEdielIdentity({ companyId: basis.companyId, environment: question.environment }).catch(() => null)
  const receipt = receiptFactSchema.safeParse(known?.documentation)
  const k02 = receipt.success ? receipt.data.k02 : typeof known?.lockedFacts.k02 === 'string' ? known.lockedFacts.k02 : null
  const decision = rules.reviewApplication({
    tenant: basis.companyId, principal: question.principal ?? identity?.legalEdielId ?? '', counterpart: question.counterpart,
    point: basis.pointReference, reference: question.reference, environment: question.environment,
  }, {
    kind: 'Z13S', k02: k02 ?? '', day: question.day, f302: question.f302, subtype: question.subtype, edition: question.edition,
    // DGI-rollen kommer ur aktörsregistret. En förberedd Z13S kräver redan styrkt roll.
    role: question.requestId || (identity && tenantHasMarketRole(identity, 'energy_service_company')) ? 'DGI' : 'unproven',
    quarter: question.quarter, purpose: basis.purpose.startsWith('energidelning') ? 'energy_sharing' : basis.purpose, verification: question.verification,
    networkStart: basis.networkStart,
  })
  const caseClosed = ['avvisad', 'avslutad'].includes(basis.caseStatus)
  const closed = caseClosed || window.result !== 'outside'
  return recordRuleReview(basis.companyId, actorUserId, {
    evaluatedEdition: rules.reference, environment: question.environment, ruleId: RULE, subjectType: SHARING_START_SUBJECT, subjectKey: question.subjectKey, meteringPointId: basis.meteringPointId,
    status: closed ? 'observed' : 'action_required', dueAt: decision.deadline?.due ?? null,
    inputRefs: { energySharingCaseId: basis.caseId, requestId: question.requestId, notifiedAt: basis.notifiedAt, confirmedAt: basis.confirmedAt,
      legalActorId: identity?.legalActorId ?? null, receiptReference: receipt.success ? receipt.data.reference : null },
    outcome: { ...decision, result: caseClosed ? 'case_closed' : closed ? 'start_within_window' : 'earlier_start_question', final: closed, earliestStart: window.earliest, deadlineReason: k02 ? null : 'k02_not_proven',
      sendBlocked: !closed, automaticChangeBlocked: true, canSend: false, grantAccess: false },
    // Ändras aldrig: begärt datum, undertyp, verifikation, händelsedag och styrkt K02.
    lockedFacts: { requestedStart: question.f302, subtype: question.subtype, verification: question.verification, eventDay: question.day, ...(k02 ? { k02 } : {}) },
    responsibleUserId: question.responsible,
  })
}

/** Prövar ärendets startfråga och sparar den. Tomt svar betyder att det inte finns någon fråga. */
export async function reviewSharingStart(input: { companyId: string, caseId: string, actorUserId: string | null }): Promise<RuleReviewReceipt[]> {
  const basis = await readBasis(input.companyId, uuid.parse(input.caseId))
  if (!basis) throw new Error('sharing_start_case_not_found')
  const receipts: RuleReviewReceipt[] = []
  for (const question of questions(basis)) {
    const receipt = await review(basis, question, input.actorUserId, basis.reviews[question.subjectKey] ?? null)
    if (receipt) receipts.push(receipt)
  }
  return receipts
}

/** Registrerar styrkt mottagning (K02). KQ7 räknas från den och startar aldrig om. */
export async function documentSharingStartReceipt(input: { companyId: string, actorUserId: string, documentation: unknown
  review: { id: string, company_id: string, rule_id: string, subject_type: string, subject_key: string } }) {
  if (input.review.company_id !== input.companyId || input.review.rule_id !== RULE || input.review.subject_type !== SHARING_START_SUBJECT) throw new Error('ediel_rule_review_not_found')
  const documentation = receiptFactSchema.parse(input.documentation)
  await actOnRuleReview(input.companyId, input.actorUserId, input.review.id, { action: 'document', input: { documentation } })
  return reviewSharingStart({ companyId: input.companyId, caseId: input.review.subject_key.split(':')[0], actorUserId: input.actorUserId })
}

/** Schemalagt: registrerar nya frågor och prövar om öppna. Ett fel stoppar inte de övriga. */
export async function sweepSharingStarts(input: { limit?: number } = {}) {
  const { data, error } = await reviewRpc('gridex_sharing_start_candidates_v1', { p_limit: input.limit ?? 100 })
  if (error) throw error
  const result = { reviewed: 0, changed: 0, failed: 0 }
  for (const row of (data ?? []) as { company_id: string, case_id: string }[]) {
    try {
      const receipts = await reviewSharingStart({ companyId: row.company_id, caseId: row.case_id, actorUserId: null })
      result.reviewed += receipts.length
      result.changed += receipts.filter(receipt => receipt.result !== 'unchanged').length
    } catch (cause) {
      result.failed += 1
      console.warn('[sharing-start] Frågan kunde inte prövas', row.case_id, cause instanceof Error ? cause.message : (cause as { code?: string } | null)?.code)
    }
  }
  return result
}

/** Spärr före Z13: en oavgjord fråga om samma kund och samma startdatum håller begäran. */
export async function sharingStartQuestionOpen(input: { companyId: string, customerId: string, startDate: string }): Promise<boolean> {
  const { data, error } = await reviewRpc('gridex_sharing_start_question_open_v1', { p_company_id: input.companyId, p_customer_id: input.customerId, p_start_date: input.startDate })
  if (error) throw error
  if (typeof data !== 'boolean') throw new Error('sharing_start_question_result_invalid')
  return data
}
