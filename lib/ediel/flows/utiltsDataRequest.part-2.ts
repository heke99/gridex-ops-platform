import { addE66SeriesBasis, type E66BasisUnclear, type ReadE66SeriesBasis } from '@/lib/ediel/utilts/e66SeriesBasis'
import { needsSeparatePeakReview, separatePeakReviewPair } from '@/lib/ediel/utilts/consumptionSinks'
import { createAckTimersForMessage } from '@/lib/ediel/sla/createAckTimers'
import { isSingleSeriesRejection, preparePointDeliveryMembers, withPointRejections } from '@/lib/inbound-mail/preparePointDelivery'
import { prepareMixedDurableE66 } from '@/lib/inbound-mail/prepareMixedDurableE66'
import { SAME_MAIL_DEADLINE } from '@/lib/inbound-mail/interchangeReferenceReuse'
import { isUnassignedE66Issue } from '@/lib/ediel/utilts/periodicReasonGuide'
import { E66_SG11_TIMESTAMP_REVIEW } from '@/lib/ediel/utilts/e66ObservationTimestampDiagnostic'
import { MISSING_PEAK_REVIEW } from '@/lib/ediel/utilts/quantityPrecision'
import { segmentComposite, segmentElementCount, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { observationTimezone } from '@/lib/ediel/utilts/canonicalObservationScope'
import { localEdifactDateTimeToUtc } from '@/lib/ediel/utilts/timezone'
import { canonicalUtiltsDecimal } from '@/lib/ediel/utilts/exactDecimal'
import { supabaseService } from '@/lib/supabase/service'
import { E66RequestDeferred, submitPolledE66Request, type PolledE66RequestScope } from '@/lib/inbound-mail/e66RequestRetry'
import {assertEdielTenantActor} from '@/lib/ediel/services/authorization'
// Extracted from utiltsDataRequest.ts; keep public imports on the facade module.
// Utgående E73 byggs bara i utiltsSupplierRequest (steg 11: kopiorna av
// prepareAndQueueUtiltsE73/E66 som låg här är borttagna).
import { applyCertifiedUtiltsAckPolicy, verifyUtiltsTestRunForAckOverride } from '@/lib/ediel/rulebook/utiltsAckPolicy'
import { e66Sg11ReviewEnabled, openE66NotStoredCase } from '@/lib/inbound-mail/e66Steps'
import { draftDurableE66Contrl, type DurableE66Contrl } from '@/lib/ediel/flows/durableE66Contrl'
import { captureOwnedE66TechnicalSyntax } from '@/lib/ediel/ack/durableE66TechnicalRejection'
import type { CanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import {readCanonicalPeriodicReasonAuthority,takeInitialUtiltsRuntime,readCanonicalUtiltsIssuerIdentityAuthority,type CanonicalRuntimeDecision} from '@/lib/ediel/core/runtimeDecision'
import {holdCanonicalEvidenceGateBlocked,initialCanonicalUtiltsDecision,recordFinalCanonicalUtiltsDecision} from './utiltsCanonicalValidation'
import { withUtiltsFinalDecision } from './utiltsFinalDecisionResult'
import { E66_INVALID_REGISTRATION_DATE_ISSUE, projectUtiltsRuntimeFacts, runUtiltsRuntimeForMessage, utiltsE66Sg11FormatReviewCandidate, utiltsE66Sg11FormatReviewRequired } from '@/lib/ediel/utiltsEngine'
import { qualifyReceivedUtiltsStructure } from '@/lib/ediel/utilts/qualifyReceivedStructure'
import { readReceivedStructuralSources } from '@/lib/ediel/utilts/receivedStructuralSources'
import { readAndRecordDurableReceivedSources } from '@/lib/ediel/utilts/receivedSourceLedger'
import { matUtiltsDokumentIdUnik } from '@/lib/ediel/utilts/dokumentIdHistorik'
import { scheduleUtiltsCodeReview } from '@/lib/ediel/utilts/scheduleCodeReview'
import { recordRuntimeRuleLog } from '@/lib/ediel/measurement/loggMatning'
import { utiltsRegelTidpunkt } from '@/lib/ediel/utilts/registerKontroll'
import { noteUtiltsNotSaved } from './utiltsNotSaved'
import { createEdielMessageEvent, getEdielMessageById, linkEdielMessage, updateEdielMessageStatus } from '@/lib/ediel/db'

import { ensureActorUserId } from '@/lib/ediel/flows/shared'
import { syncGridOwnerDataRequestReceivedFromEdiel } from '@/lib/cis/db'

import type { EdielMessageRow } from '@/lib/ediel/types'
import { findActiveMeteringPermissionForUtiltsMessage } from '@/lib/onboarding/inboundEdielLinking'




import { validateUtiltsPersistenceResults, buildUtiltsTransactionPersistencePayload, persistUtiltsTransactionResults, storedUtiltsConsumptionVersionState, prepareUtiltsPersistenceRpcArguments, resolveUtiltsTransactionId, storedUtiltsConsumption } from '@/lib/ediel/utilts/transactionPersistence'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'
import { E66SupplyRead } from '@/lib/ediel/utilts/e66SupplyPeriod'
import { createUtiltsRepliesAfterStore } from '@/lib/ediel/utilts/utiltsReplyAfterStore'


import type { InboundUtiltsCanonicalLinks, UtiltsProcessResult } from './utiltsDataRequest.part-1'
import { type E66RequestCorrelationReview, e66SeriesPeriods, allUtiltsTransactionMeteringPointsMatched, createUtiltsRuntimeAcks, ensureJson, linkInboundUtiltsMessageCanonically, markDataRequestOutboundAcknowledged, persistUtiltsSourceLink, matchUtiltsTransactionsForTenant, maybeCreateBillingUnderlay, maybeIngestMeteringValue, resolveUtiltsRuntimeTestCaseCode, sourceRequestsApplicationAcknowledgement, stringOrNull } from './utiltsDataRequest.part-1'
export type DurableE66RequestBasis = {
  requestId: string
  normalizedMeteringPayload: Record<string, unknown>
  utiltsRuntime: {
    validation: ReturnType<typeof runUtiltsRuntimeForMessage>['validation']
    ackPlan: ReturnType<typeof runUtiltsRuntimeForMessage>['ackPlan']
    testCaseCode: Awaited<ReturnType<typeof resolveUtiltsRuntimeTestCaseCode>>
  }
  billingUnderlayCandidate: ReturnType<typeof e66BillingUnderlayCandidate>
}

function e66BillingUnderlayCandidate(requestScope: string | null, created: boolean) {
  if (requestScope !== 'billing_underlay') return null
  return {
    status: created ? 'created' : 'not_created',
    reason: created
      ? 'billing_underlay_created_from_inbound_utilts'
      : 'missing_customer_or_quantity_or_existing_underlay',
  }
}

function e66RequestPayload(
  normalizedMeteringPayload: DurableE66RequestBasis['normalizedMeteringPayload'],
  utiltsRuntime: DurableE66RequestBasis['utiltsRuntime'],
  requestScope: string | null,
  underlayCreated: boolean,
) {
  return {
    normalizedMeteringPayload, utiltsRuntime,
    billingUnderlayCandidate: e66BillingUnderlayCandidate(requestScope, underlayCreated),
  }
}

async function holdE66Sg11FormatReview(input: {
  actorUserId: string
  message: EdielMessageRow
  initialDecision: CanonicalRuntimeDecision
  runtime: ReturnType<typeof runUtiltsRuntimeForMessage>
  holdDurable?: () => Promise<void>
  finalDecision: FinalDecisionSink
}): Promise<UtiltsProcessResult> {
  const { actorUserId, message, runtime } = input
  input.finalDecision.decision = (await recordFinalCanonicalUtiltsDecision({ original: message, validated: message, initialDecision: input.initialDecision, runtime })).decision
  input.finalDecision.companyId = message.company_id; input.finalDecision.messageId = message.id
  if (input.holdDurable) {
    if (runtime.ackPlan.shouldSendContrl && runtime.ackPlan.contrlOutcome === 'positive') {
      await captureOwnedE66TechnicalSyntax(message, actorUserId)
    }
    await input.holdDurable()
  } else {
    const {data,error} = await supabaseService.rpc('gridex_persist_utilts_consumption_v1', {
      p_company_id: message.company_id, p_environment: message.environment, p_source_message_id: message.id,
      p_message_code: 'E66', p_raw_payload: message.raw_payload ?? '', p_actor_user_id: actorUserId,
      p_transactions: { operation: 'hold_sg11_format_review' },
    })
    if (error) throw new Error(`e66_sg11_format_review_failed:${error.message}`)
    const receipt = ensureJson(data)
    if (receipt.kind !== 'sg11_format_review' || receipt.sourceId !== message.id ||
        typeof receipt.replayed !== 'boolean' || ensureJson(receipt.diagnostic).reason !== E66_SG11_TIMESTAMP_REVIEW) {
      throw new Error('e66_sg11_format_review_receipt_invalid')
    }
  }
  return { message, matchedDataRequest: null, ackIds: [], internalReviewRequired: true,
    outboundRequestId: null, ingestedMeterValueId: null, ingestedMeterValueIds: [], billingUnderlayId: null }
}

/** Keep the two physical SG8s independent. In particular a time on the
 * energy quantity cannot establish the time of the missing peak. */
function matchesPeakReviewWire(
  facts: ReturnType<typeof runUtiltsRuntimeForMessage>['facts'],
  raw: string | null,
  count: 1 | 2,
): boolean {
  const [tx] = facts.utiltsObservedTransactions ?? []
  if (!raw || !/^23-(DDQ|DGI)-E66-(S|T)$/.test(facts.applicationReference ?? '') ||
      facts.utiltsObservedTransactions?.length !== 1 || tx.transactionId !== facts.transactions[0].transactionId ||
      tx.observations.length !== count || facts.quantities.length !== count || facts.transactions[0].quantities.length !== count) return false
  const wire = tokenizeEdifact(raw)
  const { una } = wire
  const sequences = new Set<string>()
  let peak = false
  let energy = false
  for (const obs of tx.observations) {
    if (!obs.observationId?.trim() || sequences.has(obs.observationId) || obs.quantities.length !== 1) return false
    sequences.add(obs.observationId)
    const [qty] = obs.quantities
    if (qty.components.length !== 2 || segmentElementCount(qty, una) !== 1) return false
    const dates = obs.segments.filter(segment => segment.tag === 'DTM' &&
      (segment.index > qty.segmentIndex || segmentComposite(segment, 1, una)[0] === '597'))
    if (dates.length > 1 || dates.some(date => date.index !== qty.segmentIndex + 1 ||
        segmentComposite(date, 1, una)[0] !== '597')) return false
    if (qty.qualifier === '42' && qty.value === 'NULL') {
      if (dates.length) {
        const [, stamp, format, ...rest] = segmentComposite(dates[0], 1, una)
        const zone = observationTimezone(wire)
        if (!zone || segmentElementCount(dates[0], una) !== 1 || format !== '203' || rest.length ||
            !/^\d{12}$/.test(stamp)) return false
        const local = stamp.slice(0, 4) + '-' + stamp.slice(4, 6) + '-' + stamp.slice(6, 8) +
          'T' + stamp.slice(8, 10) + ':' + stamp.slice(10)
        if (!localEdifactDateTimeToUtc(local, zone)) return false
      }
      peak = true
    } else if (qty.qualifier === '136' && qty.value && qty.value.length <= 35) {
      try { canonicalUtiltsDecimal(qty.value, una.decimalMark) } catch { return false }
      energy = true
    }
  }
  return peak && (count === 1 || energy)
}

/** Both queue holds cover the whole source. Only the final owner of a
 * single physical IDE with no other rejection or hold may select one. */
function singleMissingPeakReview(
  runtime: ReturnType<typeof runUtiltsRuntimeForMessage>,
  decision: CanonicalRuntimeDecision,
  raw: string | null,
): { transactionId: string; kind: 'peak' | 'peak_energy' } | null {
  const { facts, validation, transactionDispositions, ackPlan } = runtime
  const members = decision.utiltsTransactionValidation?.transactions
  if (facts.messageCode !== 'E66' || facts.transactions.length !== 1 ||
      transactionDispositions.length !== 1 || members?.length !== 1) return null
  const [tx] = facts.transactions
  const [item] = transactionDispositions
  const [member] = members
  if (!tx.transactionId || tx.transactionId.length > 35 || member.transactionIndex !== 0 ||
      ![item, member].every(row => row.transactionId === tx.transactionId &&
        row.disposition === 'internal_review' && row.responseType === 'none' &&
        row.issueCodes.length === 1 && row.issueCodes[0] === MISSING_PEAK_REVIEW)) return null
  if (!validation.syntaxOk || validation.classification !== 'internal_review' ||
      validation.issues.some(issue => issue.severity === 'error') ||
      !validation.issues.some(issue => issue.code === MISSING_PEAK_REVIEW &&
        issue.severity === 'warning' && issue.referenceNumber === tx.transactionId)) return null
  if (!decision.validationReport.rulePackEvidence || decision.validationReport.failureDisposition ||
      decision.syntaxDecision !== 'accepted' || decision.applicationDecision !== 'manual_review' ||
      decision.functionalDecision !== 'manual_review' || decision.issues.some(issue => issue.severity === 'error') ||
      decision.responsePlan.some(reply => reply.family !== 'CONTRL' || reply.outcome !== 'positive')) return null
  if (ackPlan.contrlOutcome === 'negative' || ackPlan.shouldSendAperak || ackPlan.aperakOutcome !== null ||
      ackPlan.aperakApplicationErrors.length || ackPlan.aperakSourceTextUnavailable || ackPlan.utiltsHeaderRejection ||
      ackPlan.shouldSendUtiltsErr || ackPlan.utiltsErrCodes.length || ackPlan.utiltsErrDetails.length) return null
  if (facts.quantities.length === 1 && tx.quantities.length === 1 && tx.quantities[0].qualifier === '42' &&
      tx.quantities[0].value === null && matchesPeakReviewWire(facts, raw, 1)) return { transactionId: tx.transactionId, kind: 'peak' }
  return matchesPeakReviewWire(facts, raw, 2) ? { transactionId: tx.transactionId, kind: 'peak_energy' } : null
}

type FinalDecisionSink = { decision?: CanonicalRuntimeDecision; companyId?: string | null; messageId?: string }
type ProcessInboundUtiltsParams = Parameters<typeof processInboundUtiltsMessageOnce>[0]

/** Steg 8 (PR-F): the result carries this invocation's final canonical decision
 * (readUtiltsFinalDecision), so callers read it instead of evaluating again. */
export async function processInboundUtiltsMessage(params: ProcessInboundUtiltsParams): Promise<UtiltsProcessResult> {
  const finalDecision: FinalDecisionSink = {}
  const result = await processInboundUtiltsMessageOnce(params, finalDecision).catch(async (error: unknown) => {
    if (params.checkContrlTime && error === SAME_MAIL_DEADLINE) throw error
    await noteUtiltsNotSaved({ actorUserId: params.actorUserId, edielMessageId: params.edielMessageId, error, retried: !!params.commitDurableE66Qualification })
    throw error
  })
  return withUtiltsFinalDecision(result, finalDecision.decision,
    { companyId: finalDecision.companyId, messageId: finalDecision.messageId })
}

async function processInboundUtiltsMessageOnce(params: {
  actorUserId: string
  edielMessageId: string
  testCaseCode?: string | null
  canonicalPolicy?: CanonicalEdielPolicy | null
  canonicalDecision?: CanonicalRuntimeDecision | null
  polledE66RequestScope?: PolledE66RequestScope
  confirmDurableE66IssuerReview?: () => Promise<void>
  holdDurableE66Sg11FormatReview?: () => Promise<void>
  holdDurableE66MissingPeakReview?: (assessmentId: string, transactionId: string) => Promise<void>
  holdDurableE66SeparatePeakReview?: (
    assessmentId: string, transactionId: string, energyTransactionId: string,
    transactions: ReturnType<typeof prepareUtiltsPersistenceRpcArguments>['p_transactions'],
  ) => Promise<string | null>
  holdDurableE66PeakEnergyReview?: (assessmentId: string, transactionId: string) => Promise<void>
  commitDurableE66MixedQualification?: (
    command: ReturnType<typeof prepareUtiltsPersistenceRpcArguments>, assessmentId: string,
  ) => Promise<void>
  holdDurableE66PrelinkedMixed?: (assessmentId: string) => Promise<void>
  reviewDurableE66Points?: (missing: string[], readErrors: string[], ordinaryPoints: boolean) => Promise<boolean>
  mayContinuePointDelivery?: () => boolean
  commitDurableE66PointDelivery?: (
    command: ReturnType<typeof prepareUtiltsPersistenceRpcArguments>, assessmentId: string, positiveRequested: boolean,
  ) => Promise<{ finish: () => Promise<void>; checkpoint: () => Promise<void>; replies: ReadonlySet<string>; until: number } | null>
  /** The file waits for a decision about the assignment or the energy sharing. */
  holdDurableE66ServiceDecision?: () => Promise<void>
  holdDurableE66RequestReview?: (review: E66RequestCorrelationReview) => Promise<void>
  commitDurableE66Qualification?: (
    command: ReturnType<typeof prepareUtiltsPersistenceRpcArguments> & { matchedRequestBasis?: DurableE66RequestBasis },
  ) => Promise<void>
  /** The emergency stop is on: only CONTRL is drafted. */
  contrlOnly?: boolean
  checkContrlTime?: () => void
  readDurableE66SeriesBasis?: ReadE66SeriesBasis
  holdDurableE66BasisReview?: (cause: E66BasisUnclear) => Promise<void>
  noteDurableE66RequestDeviation?: (reason: NonNullable<InboundUtiltsCanonicalLinks['requestDeviation']>) => Promise<void>
  tryDurableE66TechnicalRejection?: (message: EdielMessageRow, reuse?: DurableE66Contrl['reuse']) => Promise<string | null>
  persistDurableE66RegistrationRejection?: (command: ReturnType<typeof prepareUtiltsPersistenceRpcArguments>) => Promise<unknown>
}, finalDecision: FinalDecisionSink): Promise<UtiltsProcessResult> {
  const actorUserId = ensureActorUserId(params.actorUserId)
  const message = await getEdielMessageById(params.edielMessageId)

  if (!message) throw new Error('Ediel-meddelande hittades inte')
  if (message.message_family !== 'UTILTS') {
    throw new Error(`Meddelande ${message.id} är inte UTILTS.`)
  }

  if(!message.company_id) throw new Error('UTILTS-meddelandet saknar tenantkoppling.')
  // Internal callers can reach this entry directly. Keep S07 on the same
  // non-billing path as the public dispatcher, including genuine rejections.
  // Never run an E66 callback, match a permission or link a request for S07.
  if (message.message_code === 'S07') {
    const expectedS07Source = {
      id: message.id, company_id: message.company_id, environment: message.environment, raw_payload: message.raw_payload,
    }
    const { processInboundUtiltsMessageByCanonicalPolicy } = await import('./utiltsInboundPolicyProcessor')
    return processInboundUtiltsMessageByCanonicalPolicy({
      actorUserId, edielMessageId: params.edielMessageId, testCaseCode: params.testCaseCode,
      canonicalPolicy: params.canonicalPolicy, canonicalDecision: params.canonicalDecision, expectedS07Source,
    })
  }
  const technicallyRejected = (ackId: string): UtiltsProcessResult => ({
    message, matchedDataRequest: null, ackIds: [ackId], internalReviewRequired: false,
    outboundRequestId: null, ingestedMeterValueId: null, ingestedMeterValueIds: [], billingUnderlayId: null,
  })
  const technicalAckId = await params.tryDurableE66TechnicalRejection?.(message)
  if (technicalAckId) return technicallyRejected(technicalAckId)
  params.checkContrlTime?.()
  await assertEdielTenantActor({companyId:message.company_id,actorUserId,permission:'metering.write'})
  // CONTRL first: it is due also when the content is held, rejected or fails below.
  let durableContrl: DurableE66Contrl | null = null
  if (params.commitDurableE66Qualification && message.message_code === 'E66') {
    durableContrl = await draftDurableE66Contrl(message, actorUserId, params.checkContrlTime)
    params.checkContrlTime?.()
    const reusedAckId = durableContrl.reuse ? await params.tryDurableE66TechnicalRejection?.(message, durableContrl.reuse) : null
    if (reusedAckId) return technicallyRejected(reusedAckId)
    if (params.contrlOnly) return { message, matchedDataRequest: null, ackIds: [], internalReviewRequired: true }
  }

  const runtimeTestCaseCode = await resolveUtiltsRuntimeTestCaseCode({
    sourceMessage: message,
    explicitTestCaseCode: params.testCaseCode ?? null,
  })

  // Matching/permission logic uses a parse-only fact projection. The one final ACK
  // decision runs after canonical business matching, because live/test must use the
  // same production rule: object identity/processability is validated before
  // period/observation-count checks. Steg 8 (PR-E): a decision resolved here defers
  // its runtime, so this invocation evaluates the source once, below. A retained
  // decision from the caller's own invocation is used as given.
  const initialDecision=await initialCanonicalUtiltsDecision(message,params.canonicalDecision,params.canonicalPolicy,{deferRuntime:true})
  if (await holdCanonicalEvidenceGateBlocked({actorUserId,message,initialDecision})) {
    return {message,matchedDataRequest:null,ackIds:[],internalReviewRequired:true,outboundRequestId:null,ingestedMeterValueId:null,ingestedMeterValueIds:[],billingUnderlayId:null}
  }
  const canonicalPolicy = initialDecision.policy
  if (!canonicalPolicy || canonicalPolicy.family !== 'UTILTS' || canonicalPolicy.code !== message.message_code || canonicalPolicy.direction !== 'inbound') {
    throw new Error(`utilts_inbound_policy_context_mismatch:${message.id}`)
  }
  const periodicReasonAuthority=readCanonicalPeriodicReasonAuthority({decision:initialDecision,message})??undefined
  const issuerIdentityAuthority=readCanonicalUtiltsIssuerIdentityAuthority({decision:initialDecision,message})??undefined
  // G2-S02-AVTAL / G2-UTILTS-DOKID-UNIK: the logg-rule prefetches are made once, in the
  // initial canonical decision (runtimeDecision), before the one runtime evaluation.
  // Steg 8: the SG11 hold is decided on the unmatched source before any matching,
  // E73 or permission read, as before. With a deferred decision (PR-E) the one
  // evaluation of an SG11 candidate is the reviewed evaluation of the unmatched
  // source; a held source records its sealed final decision from it. A retained
  // non-deferred decision's own runtime still answers the question without a new
  // evaluation. A non-held source gets one final evaluation, on the matched message.
  // The single evaluator of this path: the SG11 review of the unmatched source
  // and the final evaluation of the matched message are mutually exclusive per
  // invocation, except for an SG11 candidate the review does not hold (below).
  const evaluate = (source: EdielMessageRow, holdSg11FormatReview?: true) =>
    runUtiltsRuntimeForMessage(source, { canonicalPolicy, issuerIdentityAuthority, periodicReasonAuthority, ...(holdSg11FormatReview ? { holdSg11FormatReview } : {}) })
  if (e66Sg11ReviewEnabled() && utiltsE66Sg11FormatReviewCandidate(message, canonicalPolicy)) {
    const initialRuntime = takeInitialUtiltsRuntime({ decision: initialDecision, message, policy: canonicalPolicy })
    if (!initialRuntime || utiltsE66Sg11FormatReviewRequired(message, initialRuntime, canonicalPolicy)) {
      const reviewed = evaluate(message, true)
      if (reviewed.validation.issues.some(issue => issue.code === E66_SG11_TIMESTAMP_REVIEW)) {
        return await holdE66Sg11FormatReview({ actorUserId, message, initialDecision, runtime: reviewed,
          holdDurable: params.holdDurableE66Sg11FormatReview, finalDecision })
      }
    }
  }
  // Business matching reads the pure fact projection (parsed facts and normalized
  // payload only; no validation, not counted, not sealed).
  const projection = projectUtiltsRuntimeFacts(message, { canonicalPolicy })
  const pointReadErrors: string[] = []
  const pointDelivery = Boolean(params.commitDurableE66PointDelivery) && message.message_code === 'E66' && projection.facts.transactions.length > 1
  const pause = () => pointDelivery && params.mayContinuePointDelivery?.() === false
  const deferred = { message, matchedDataRequest: null, ackIds: [] }
  const supplyPaused = Symbol('e66_supply_paused')
  const supply = pointDelivery ? new E66SupplyRead(() => { if (pause()) throw supplyPaused }) : undefined
  const interrupted = (cause: unknown) => {
    if (cause === supplyPaused) return null
    throw cause
  }
  const transactionMatches = await matchUtiltsTransactionsForTenant({
    mayReadPoints: params.mayContinuePointDelivery,
    onPointReadError: params.reviewDurableE66Points ? point => pointReadErrors.push(point) : undefined,
    message,
    facts: projection.facts,
  })
  // A partial registry read must not become a missing point or a national rejection.
  if (!transactionMatches || pause()) return deferred
  // Each series of a file with several is decided, stored and answered on its own.
  const severalSeries = Boolean(params.commitDurableE66PointDelivery) && message.message_code === 'E66' && transactionMatches.length > 1
  let ordinaryPoints = false
  if (params.reviewDurableE66Points && message.message_code === 'E66') {
    const missing = transactionMatches.flatMap(t => t.matchStatus === 'unmatched' && t.externalMeteringPointId
      ? [t.externalMeteringPointId] : [])
    ordinaryPoints = severalSeries && missing.length > 0 && !pointReadErrors.length
    if (missing.length && await params.reviewDurableE66Points(missing, pointReadErrors, ordinaryPoints)) {
      return { message, matchedDataRequest: null, ackIds: [], internalReviewRequired: true }
    }
  }
  const provisionalNormalizedPayload = {
    ...projection.normalizedPayload,
    utiltsTransactionMatches: transactionMatches,
  }
  const classifyMixed = Boolean(params.commitDurableE66MixedQualification) && message.message_code === 'E66' &&
    projection.facts.transactions.length > 1
  // Read only: the source link is stored after the final evaluation, before effects.
  const canonicalLinks = await linkInboundUtiltsMessageCanonically({
    actorUserId,
    message,
    supply,
    transactionMatches,
    projection,
    persistSourceLink: false,
    ...(params.commitDurableE66PointDelivery ? { severalSeries: true } : {}),
    ...(params.noteDurableE66RequestDeviation && !classifyMixed ? { receiveWithoutRequest: true } : {}),
  }).catch(interrupted)
  if (!canonicalLinks || pause()) return deferred
  // The values are received and answered as usual, and the deviation is recorded internally.
  const { requestDeviation } = canonicalLinks
  if (requestDeviation) await params.noteDurableE66RequestDeviation?.(requestDeviation)
  const linkedRequestId = requestDeviation ? null : message.grid_owner_data_request_id

  if (params.readDurableE66SeriesBasis && message.message_code === 'E66' && message.company_id) {
    await addE66SeriesBasis({
      companyId: message.company_id, actorUserId: params.actorUserId, environment: message.environment === 'production' ? 'production' : 'test',
      service: message.application_reference?.startsWith('23-DGI-') === true, matches: transactionMatches,
      facts: projection.facts, periods: e66SeriesPeriods(projection), read: params.readDurableE66SeriesBasis,
      mayRead: params.mayContinuePointDelivery,
    })
    // An interrupted reading must not become an approval.
    if (pause()) return deferred
  }

  // A file that answers our own request is bound to it series by series. A file
  // with one series keeps its existing owner.
  const answersSeveral = Boolean(canonicalLinks.matchedDataRequest && canonicalLinks.requestedTransactions?.length &&
    (!linkedRequestId || linkedRequestId === canonicalLinks.matchedDataRequest.id))

  const permissionProbeMessage: EdielMessageRow = {
    ...message,
    customer_id: canonicalLinks.siteAndCustomer?.customerId ?? canonicalLinks.matchedDataRequest?.customer_id ?? message.customer_id,
    site_id: canonicalLinks.siteAndCustomer?.siteId ?? canonicalLinks.matchedDataRequest?.site_id ?? message.site_id,
    metering_point_id: canonicalLinks.meteringPointId ?? canonicalLinks.matchedDataRequest?.metering_point_id ?? message.metering_point_id,
    grid_owner_id: canonicalLinks.siteAndCustomer?.gridOwnerId ?? canonicalLinks.matchedDataRequest?.grid_owner_id ?? message.grid_owner_id,
    grid_owner_data_request_id: classifyMixed ? linkedRequestId : canonicalLinks.requestReview
      ? null
      : canonicalLinks.matchedDataRequest?.id ?? linkedRequestId,
    parsed_payload: {
      ...(message.parsed_payload ?? {}),
      normalizedMeteringPayload: provisionalNormalizedPayload,
      utiltsRuntimeFacts: projection.facts,
      utiltsRuntimeTestCaseCode: runtimeTestCaseCode,
      utiltsTransactionMatches: transactionMatches,
    },
  }

  const matchedPermission = !canonicalLinks.matchedDataRequest
    ? await findActiveMeteringPermissionForUtiltsMessage(permissionProbeMessage)
    : null

  const runtimeSourceMessage: EdielMessageRow = {
    ...permissionProbeMessage,
    customer_id: permissionProbeMessage.customer_id ?? matchedPermission?.customer_id ?? null,
    site_id: permissionProbeMessage.site_id ?? matchedPermission?.site_id ?? null,
    metering_point_id: permissionProbeMessage.metering_point_id ?? matchedPermission?.metering_point_id ?? null,
    grid_owner_id: permissionProbeMessage.grid_owner_id ?? matchedPermission?.grid_owner_id ?? null,
    business_match_status:
      permissionProbeMessage.metering_point_id || canonicalLinks.matchedDataRequest || matchedPermission || allUtiltsTransactionMeteringPointsMatched(transactionMatches)
        ? 'matched'
        : permissionProbeMessage.business_match_status,
  }

  const finalRuntime = evaluate(runtimeSourceMessage)
  if (pause()) return deferred
  // The source link is stored only after the SG11 hold decision and before effects.
  const deferLink = severalSeries && !answersSeveral && (ordinaryPoints || !canonicalLinks.requestReview)
  if (!classifyMixed && !deferLink) await persistUtiltsSourceLink({ actorUserId, message, links: canonicalLinks })

  const structuralQualification = await qualifyReceivedUtiltsStructure({
    message: runtimeSourceMessage, canonicalPolicy,issuerIdentityAuthority,periodicReasonAuthority,
    runtime: finalRuntime,
  })
  const runtime = structuralQualification.runtime
  // G2-UTILTS-DOKID-UNIK (läge logg): bara en strukturellt kvalificerad källa läser avsändarens
  // dokument-id-historik i det egna bolaget. Ett återanvänt id mäts som en händelse; kvittensen ändras inte.
  const dokumentIdBedomd = runtime.validation.ok && !structuralQualification.hasInternalReview && !structuralQualification.hasNationalMismatch
  const dokumentIdMatning = dokumentIdBedomd ? await matUtiltsDokumentIdUnik(message, utiltsRegelTidpunkt(message)) : []
  if (dokumentIdMatning.length) await createEdielMessageEvent({ actorUserId: actorUserId, edielMessageId: message.id, eventType: 'validated', eventStatus: 'warning',
      message: 'Dokument-id (fält 203) har redan använts av avsändaren (UTILTS-MOTT-203-UNIK, läge logg).', payload: { regelMatning: dokumentIdMatning } })
  // Logg-utfallen sparas per bolag (ediel_rule_log_measurements). Sparandet kastar aldrig och styr inget.
  await recordRuntimeRuleLog(message, runtime, { bedomda: dokumentIdBedomd ? ['UTILTS-MOTT-203-UNIK'] : [], underkanda: dokumentIdMatning })
  scheduleUtiltsCodeReview(message)
  let canonicalAssessmentId: string
  try {
    const { decision, receipt } = await recordFinalCanonicalUtiltsDecision({original:message,validated:runtimeSourceMessage,initialDecision,runtime})
    finalDecision.decision = decision; finalDecision.companyId = message.company_id; finalDecision.messageId = message.id
    canonicalAssessmentId = receipt.assessmentId
  }
  catch (error) {
    // The legal receiver (NAD+MR, field 208) could not be resolved when the
    // source was received: no own identity can sign a reply and no rule basis
    // can be captured. Hold it for manual review: no ACK, consumption or effect.
    if (!legalReceiverUnresolved(error)) throw error
    await createEdielMessageEvent({actorUserId,edielMessageId:message.id,eventType:'validated',eventStatus:'warning',
      message:'Mottagarens juridiska identitet (fält 208) kunde inte fastställas. Meddelandet hålls för manuell granskning utan kvittens eller affärseffekt.',
      payload:{reason:'ediel_inbound_legal_context_required',manualReviewRequired:true}})
    return {message,matchedDataRequest:canonicalLinks.matchedDataRequest,ackIds:[],internalReviewRequired:true,outboundRequestId:null,ingestedMeterValueId:null,ingestedMeterValueIds:[],billingUnderlayId:null}
  }
  const structuralDecisionRequired = structuralQualification.hasInternalReview || structuralQualification.hasNationalMismatch
  // Test-centre fixtures apply only to a verified test run; production keeps the canonical plan.
  const verifiedTestRun = structuralDecisionRequired ? null : await verifyUtiltsTestRunForAckOverride({ message, testCaseCode: runtimeTestCaseCode })
  const ackPlan = structuralDecisionRequired ? runtime.ackPlan : applyCertifiedUtiltsAckPolicy({
    runtime, message, testCaseCode: runtimeTestCaseCode, verifiedTestRun,
  })
  let transactionDispositions = runtime.transactionDispositions
  let transactionPersistenceResults: Awaited<ReturnType<typeof persistUtiltsTransactionResults>> = []
  const normalizedPayload = {
    ...runtime.normalizedPayload,
    utiltsTransactionMatches: transactionMatches,
    receivedStructureQualification: structuralQualification.evidence,
    utiltsTransactionDispositions: transactionDispositions,
    utiltsTransactionPersistenceResults: transactionPersistenceResults,
    receivedStructuralSources: await readReceivedStructuralSources({ message: runtimeSourceMessage, transactionMatches }),
    durableReceivedSourceInventory: await readAndRecordDurableReceivedSources(runtimeSourceMessage),
  }
  const companyId = stringOrNull(runtimeSourceMessage.company_id)
  const messageCode = stringOrNull(runtime.facts.messageCode)
  const rejectRegistration =
    runtime.validation.classification === 'application_rejected' &&
    ackPlan.contrlOutcome !== 'negative' && !ackPlan.shouldSendUtiltsErr &&
    transactionDispositions.length === 1 &&
    transactionDispositions[0].disposition === 'guide_rejected' &&
    transactionDispositions[0].responseType === 'negative_aperak' &&
    ((transactionDispositions[0].issueCodes.length === 1 &&
      ['UTILTS_ISSUER_MESSAGE_REFERENCE_DUPLICATE','UTILTS_ISSUER_TRANSACTION_REFERENCE_DUPLICATE']
        .includes(transactionDispositions[0].issueCodes[0])) ||
      transactionDispositions[0].issueCodes.includes(E66_INVALID_REGISTRATION_DATE_ISSUE) ||
      (transactionDispositions[0].issueCodes.includes('UTILTS_TIMEZONE_INVALID') &&
        ackPlan.utiltsHeaderRejection?.applicationErrors.some(issue => issue.ercCode === '42' && issue.fieldCode === '206')))

  const rejectDeliveryEnd = ackPlan.contrlOutcome !== 'negative' && ackPlan.shouldSendUtiltsErr &&
    transactionDispositions.length === 1 && transactionDispositions[0].disposition === 'processability_rejected' &&
    transactionDispositions[0].responseType === 'utilts_err' && transactionDispositions[0].issueCodes.length === 1 &&
    transactionDispositions[0].issueCodes[0] === 'UTILTS_E66_DELIVERY_END_AFTER_REGISTRATION' &&
    ackPlan.utiltsErrCodes.length === 1 && ackPlan.utiltsErrCodes[0] === 'E50'
  const rejectUnknownPoint = ackPlan.contrlOutcome !== 'negative' && ackPlan.shouldSendUtiltsErr &&
    transactionDispositions.length === 1 && transactionDispositions[0].disposition === 'processability_rejected' &&
    transactionDispositions[0].responseType === 'utilts_err' && transactionDispositions[0].issueCodes.length === 1 &&
    transactionDispositions[0].issueCodes[0] === 'UTILTS_E66_UNKNOWN_METERING_POINT' &&
    transactionMatches.length === 1 && transactionMatches[0].matchStatus === 'unmatched' &&
    ackPlan.utiltsErrCodes.length === 1 && ackPlan.utiltsErrCodes[0] === 'E10'
  // An energy service company has no assignment for the point (E10), the product (E29) or the period (E50).
  const rejectUnassigned = ackPlan.contrlOutcome !== 'negative' && ackPlan.shouldSendUtiltsErr &&
    transactionDispositions.length === 1 && transactionDispositions[0].disposition === 'processability_rejected' &&
    transactionDispositions[0].responseType === 'utilts_err' && transactionDispositions[0].issueCodes.length === 1 &&
    isUnassignedE66Issue(transactionDispositions[0].issueCodes[0]) && ackPlan.utiltsErrCodes.length === 1
  // A file with one series is answered for every other error too, exactly like a series of a larger file.
  const ownReplies = rejectRegistration || rejectDeliveryEnd || rejectUnknownPoint || rejectUnassigned
  const rejectSeries = !ownReplies && isSingleSeriesRejection(ackPlan, transactionDispositions)
  const persistRegistrationRejection = messageCode === 'E66' && !structuralDecisionRequired &&
    (ownReplies || rejectSeries) ? params.persistDurableE66RegistrationRejection : undefined
  if (messageCode === 'E66' && params.holdDurableE66ServiceDecision && ackPlan.contrlOutcome !== 'negative' &&
      runtime.validation.issues.some(issue => issue.code === 'UTILTS_PERIODIC_REASON_SOURCE_UNAVAILABLE')) {
    await params.holdDurableE66ServiceDecision()
    return { message, matchedDataRequest: null, ackIds: [], internalReviewRequired: true }
  }
  // A series that would be accepted needs a clear sender and supply. A proven error is still answered.
  const unclear = messageCode === 'E66' && !structuralDecisionRequired && ackPlan.contrlOutcome !== 'negative'
    ? transactionMatches.find(({ transactionReference, basisUnclear }) => basisUnclear &&
        transactionDispositions.some(row => row.transactionId === transactionReference && row.disposition === 'accepted'))?.basisUnclear : undefined
  if (unclear && params.holdDurableE66BasisReview) {
    await params.holdDurableE66BasisReview(unclear)
    return { message, matchedDataRequest: null, ackIds: [], internalReviewRequired: true }
  }
  const requestReview = canonicalLinks.requestReview
  // The review keeps the CONTRL that was drafted first. Dispatch belongs to the
  // transport step, as for durable syntax rejections.
  const preparePeakReviewAck = async (companyId: string) => {
    const positive = ackPlan.shouldSendContrl && ackPlan.contrlOutcome === 'positive'
    if (positive && !durableContrl?.ack) throw new Error(durableContrl?.withheld === 'syntax'
      ? 'e66_peak_review_syntax_unqualified' : `e66_peak_review_interchange_${durableContrl?.withheld ?? 'scope'}`)
    if (!message.message_received_at) throw new Error('e66_peak_review_ingress_required')
    // The clocks are established before the claim is released, anchored to the original ingress.
    if (!positive) await createAckTimersForMessage({ actorUserId, message })
    const ack = positive ? durableContrl?.ack : null
    if (!ack) return []
    if (!ack.id || ack.company_id !== companyId || ack.environment !== message.environment ||
        ack.direction !== 'outbound' || ack.related_message_id !== message.id ||
        ack.message_family !== 'CONTRL' || ack.ack_outcome !== 'positive' || !ack.raw_payload) {
      throw new Error('e66_peak_review_ack_unqualified')
    }
    return [ack.id]
  }
  const prepareCurrentContracts = (requestedTransactions?: ReadonlySet<string>) => {
    const dataRequest = canonicalLinks.matchedDataRequest
    const fallback = {
      customerId: canonicalLinks.siteAndCustomer?.customerId ?? dataRequest?.customer_id ?? matchedPermission?.customer_id ?? null,
      siteId: canonicalLinks.siteAndCustomer?.siteId ?? dataRequest?.site_id ?? matchedPermission?.site_id ?? null,
      meteringPointId: canonicalLinks.meteringPointId ?? dataRequest?.metering_point_id ?? matchedPermission?.metering_point_id ?? null,
      gridOwnerId: canonicalLinks.siteAndCustomer?.gridOwnerId ?? dataRequest?.grid_owner_id ?? matchedPermission?.grid_owner_id ?? null,
    }
    return prepareUtiltsConsumptionContracts({ message: runtimeSourceMessage, runtime, policy: canonicalPolicy,
      matches: transactionMatches, dataRequest, sentRequestPeriod: canonicalLinks.sentRequestPeriod, fallback, allowConsumption: true,
      pointOwnersRead: pointDelivery && Boolean(params.reviewDurableE66Points) && projection.facts.messageCode === 'E66' && !pointReadErrors.length,
      requestedTransactions, supply }).catch(interrupted)
  }
  // Two positive IDEs are not a partially rejected delivery. Preserve the
  // entire source for AV10 review until its independent effects are resolved.
  if (params.commitDurableE66Qualification && params.holdDurableE66SeparatePeakReview &&
      companyId && messageCode === 'E66' && message.raw_payload && !requestReview &&
      canonicalLinks.matchedDataRequest && canonicalLinks.sentRequestPeriod &&
      (!answersSeveral || canonicalLinks.requestedTransactions?.length === transactionDispositions.length) &&
      !structuralDecisionRequired && runtime.validation.ok && !ackPlan.shouldSendUtiltsErr &&
      ackPlan.contrlOutcome !== 'negative' && ackPlan.aperakOutcome === 'positive' &&
      transactionDispositions.length === 2 && transactionDispositions.every(tx =>
        tx.disposition === 'accepted' && tx.responseType === 'positive_aperak' && !tx.issueCodes.length)) {
    const prepared = await prepareCurrentContracts()
    if (!prepared || pause()) return deferred
    const pair = separatePeakReviewPair(message.raw_payload, prepared)
    if (pair) {
      // The queue owns the physical IDEs and the independent energy observation.
      if (message.id !== params.edielMessageId || runtimeSourceMessage.id !== message.id ||
          companyId !== message.company_id || runtimeSourceMessage.environment !== message.environment ||
          message.direction !== 'inbound' || message.message_code !== 'E66') {
        throw new Error('e66_peak_review_scope_required')
      }
      const command = prepareUtiltsPersistenceRpcArguments({
        actorUserId, companyId, environment: runtimeSourceMessage.environment, sourceMessageId: runtimeSourceMessage.id,
        messageCode, rawPayload: runtimeSourceMessage.raw_payload ?? '', contracts: prepared,
        transactions: buildUtiltsTransactionPersistencePayload({
          messageCode, transactions: runtime.facts.transactions, rawPayload: runtimeSourceMessage.raw_payload,
          dispositions: transactionDispositions, matches: transactionMatches,
        }),
      })
      const ackIds = await preparePeakReviewAck(companyId)
      const id = await params.holdDurableE66SeparatePeakReview(
        canonicalAssessmentId, pair.transactionId, pair.energyTransactionId, command.p_transactions,
      )
      // Both validated receipts require review, including a hold without a meter value.
      const { holdE66PeakDecision } = await import('@/lib/ediel/inboundBusinessDecision')
      await holdE66PeakDecision(message)
      return {
        message, matchedDataRequest: canonicalLinks.matchedDataRequest, ackIds, internalReviewRequired: true,
        separatePeakReview: id ? 'energy_recorded' : 'held',
        ingestedMeterValueId: id, ingestedMeterValueIds: id ? [id] : [], billingUnderlayId: null,
      }
    }
  }
  // Without a verified link for each series a file with several needs a person.
  const answersOwnRequest = Boolean(params.commitDurableE66PointDelivery &&
    (canonicalLinks.matchedDataRequest || linkedRequestId))
  const deliveryMembers = severalSeries ? preparePointDeliveryMembers(runtime, ackPlan, structuralDecisionRequired) : null
  // A rejection never depends on the request. An accepted series needs a certain link, or no reference at all.
  const deliverPoints = Boolean(companyId && deliveryMembers && (deliveryMembers.every(row => row.disposition !== 'accepted') ||
    (!requestReview && (answersSeveral || (!canonicalLinks.matchedDataRequest && !linkedRequestId)))))
  if (deferLink && !ordinaryPoints && !deliverPoints) await persistUtiltsSourceLink({ actorUserId, message, links: canonicalLinks })
  if (severalSeries && !deliverPoints && deliveryMembers && requestReview && params.holdDurableE66RequestReview) {
    await params.holdDurableE66RequestReview(requestReview)
    return { message, matchedDataRequest: null, ackIds: [], internalReviewRequired: true }
  }
  if (ordinaryPoints && !deliverPoints) {
    const missing = transactionMatches.flatMap(t => t.matchStatus === 'unmatched' && t.externalMeteringPointId
      ? [t.externalMeteringPointId] : [])
    if (await params.reviewDurableE66Points?.(missing, pointReadErrors, false)) {
      return { message, matchedDataRequest: null, ackIds: [], internalReviewRequired: true }
    }
    throw new Error(answersOwnRequest ? 'e66_request_several_points' : 'e66_point_delivery_unsupported')
  }
  if (deliverPoints && companyId && params.commitDurableE66PointDelivery) {
    if (pause()) return deferred
    const contracts = await prepareCurrentContracts(answersSeveral ? new Set(canonicalLinks.requestedTransactions) : undefined)
    if (!contracts || pause()) return deferred
    if (ackPlan.shouldSendContrl && ackPlan.contrlOutcome === 'positive') {
      await captureOwnedE66TechnicalSyntax(message, actorUserId)
    }
    const command = prepareUtiltsPersistenceRpcArguments({
      actorUserId, companyId, environment: message.environment, sourceMessageId: message.id, messageCode: 'E66',
      rawPayload: message.raw_payload ?? '', contracts,
      transactions: buildUtiltsTransactionPersistencePayload({
        messageCode: 'E66', transactions: runtime.facts.transactions, rawPayload: message.raw_payload,
        dispositions: transactionDispositions, matches: transactionMatches,
      }),
    })
    const positiveRequested = (ackPlan.shouldSendAperak && ackPlan.aperakOutcome === 'positive') ||
      sourceRequestsApplicationAcknowledgement(runtimeSourceMessage)
    const delivery = await params.commitDurableE66PointDelivery({
      ...command,
      p_transactions: withPointRejections(command.p_transactions, ackPlan,
        answersSeveral ? canonicalLinks.matchedDataRequest?.id ?? null : null, canonicalLinks.requestedTransactions ?? []),
    }, canonicalAssessmentId, positiveRequested)
    if (!delivery) return deferred
    const { finish, checkpoint, replies, until } = delivery
    const ackIds = await createUtiltsRuntimeAcks({
      actorUserId, sourceMessage: runtimeSourceMessage, testCaseCode: runtimeTestCaseCode,
      // With every IDE set aside only CONTRL is due, never a reply for the whole message.
      ackPlan: replies.size ? ackPlan : { ...ackPlan, shouldSendAperak: false, aperakOutcome: null, shouldSendUtiltsErr: false, utiltsHeaderRejection: undefined },
      transactionDispositions: transactionDispositions.filter(row => replies.has(row.transactionId ?? '')),
      pointCheckpoint: checkpoint, waitingReplyDeadline: until,
    })
    await finish()
    return { message, matchedDataRequest: null, ackIds, durableQualificationCommitted: true }
  }
  if (classifyMixed && params.commitDurableE66MixedQualification) {
    const members = prepareMixedDurableE66(runtime, structuralDecisionRequired)
    if (!companyId || !members || !members.some(member => member.disposition === 'accepted') ||
        !members.some(member => member.disposition !== 'accepted')) {
      throw new Error('e66_durable_mixed_qualification_scope_unsupported')
    }
    if (linkedRequestId) {
      if (!params.holdDurableE66PrelinkedMixed) throw new Error('e66_prelinked_mixed_review_unavailable')
      await params.holdDurableE66PrelinkedMixed(canonicalAssessmentId)
      return {message,matchedDataRequest:null,ackIds:[],internalReviewRequired:true}
    }
    if (requestReview && params.holdDurableE66RequestReview) {
      await params.holdDurableE66RequestReview(requestReview)
      return {message,matchedDataRequest:null,ackIds:[],internalReviewRequired:true}
    }
    if (requestReview || !canonicalLinks.matchedDataRequest || !canonicalLinks.sentRequestPeriod) {
      throw new Error('e66_durable_mixed_qualification_scope_unsupported')
    }
    const fallback = {
      customerId: canonicalLinks.siteAndCustomer?.customerId ?? null,
      siteId: canonicalLinks.siteAndCustomer?.siteId ?? null,
      meteringPointId: canonicalLinks.meteringPointId,
      gridOwnerId: canonicalLinks.siteAndCustomer?.gridOwnerId ?? null,
    }
    const contracts = await prepareUtiltsConsumptionContracts({
      message: runtimeSourceMessage,runtime,policy:canonicalPolicy,matches:transactionMatches,
      dataRequest:null,fallback,allowConsumption:true,
    })
    const command = prepareUtiltsPersistenceRpcArguments({
      actorUserId,companyId,environment:message.environment,sourceMessageId:message.id,messageCode:'E66',
      rawPayload:message.raw_payload ?? '',contracts,
      transactions:buildUtiltsTransactionPersistencePayload({
        messageCode:'E66',transactions:runtime.facts.transactions,rawPayload:message.raw_payload,
        dispositions:transactionDispositions,matches:transactionMatches,
      }),
    })
    await params.commitDurableE66MixedQualification(command,canonicalAssessmentId)
    return {message,matchedDataRequest:null,ackIds:[],durableQualificationCommitted:true}
  }
  // Den stegvisa lagringen öppnar ärendet i databasen när filen är godkänd.
  if (canonicalLinks.openRequestNotReferenced && !matchedPermission && !params.holdDurableE66RequestReview) {
    await createEdielMessageEvent({actorUserId,edielMessageId:message.id,eventType:'validated',eventStatus:'warning',
      message:'Kontrollera om filen även besvarar den öppna begäran om mätvärden för punkten.',payload:{code:'e66_open_request_not_referenced'}})
  }
  if (requestReview && !persistRegistrationRejection &&
      ackPlan.contrlOutcome !== 'negative' && !ackPlan.shouldSendUtiltsErr &&
      (!ackPlan.shouldSendAperak || ackPlan.aperakOutcome === 'positive')) {
    if (params.holdDurableE66RequestReview) {
      await params.holdDurableE66RequestReview(requestReview)
    } else {
      await createEdielMessageEvent({actorUserId,edielMessageId:message.id,eventType:'validated',eventStatus:'warning',
        message:'Kontrollera vilken begäran (E73) som E66-svaret gäller.',
        payload:{code:'e66_request_correlation_review',...requestReview}})
    }
    return {message,matchedDataRequest:null,ackIds:[],internalReviewRequired:true,
      outboundRequestId:null,ingestedMeterValueId:null,ingestedMeterValueIds:[],billingUnderlayId:null}
  }
  if (params.commitDurableE66Qualification && (params.holdDurableE66MissingPeakReview || params.holdDurableE66PeakEnergyReview) && companyId &&
      messageCode === 'E66' && structuralQualification.hasInternalReview && !structuralQualification.hasNationalMismatch) {
    const review = singleMissingPeakReview(runtime, finalDecision.decision, message.raw_payload)
    const hold = review?.kind === 'peak_energy' ? params.holdDurableE66PeakEnergyReview : params.holdDurableE66MissingPeakReview
    if (review && hold) {
      const ackIds = await preparePeakReviewAck(companyId)
      await hold(canonicalAssessmentId, review.transactionId)
      return { message, matchedDataRequest: null, ackIds, internalReviewRequired: true,
        outboundRequestId: null, ingestedMeterValueId: null, ingestedMeterValueIds: [], billingUnderlayId: null }
    }
  }
  if (companyId && messageCode === 'E66' && params.commitDurableE66Qualification &&
      params.confirmDurableE66IssuerReview && transactionDispositions.length > 0 &&
      transactionDispositions.every(tx => tx.disposition === 'internal_review' && tx.responseType === 'none' &&
        tx.issueCodes.length === 1 && tx.issueCodes[0] === 'UTILTS_ISSUER_IDENTITY_BASIS_UNAVAILABLE')) {
    await params.confirmDurableE66IssuerReview()
    return { message, matchedDataRequest: null, ackIds: [], internalReviewRequired: true }
  }
  if (params.commitDurableE66Qualification && !persistRegistrationRejection && (
    !companyId || messageCode !== 'E66' || structuralDecisionRequired || !runtime.validation.ok ||
    ackPlan.contrlOutcome === 'negative' || ackPlan.shouldSendUtiltsErr ||
    (ackPlan.shouldSendAperak && ackPlan.aperakOutcome !== 'positive') ||
    transactionDispositions.length !== 1 || transactionDispositions[0].disposition !== 'accepted' ||
    transactionDispositions[0].responseType !== 'positive_aperak'
  )) throw new Error(answersOwnRequest && transactionDispositions.length > 1
    ? 'e66_request_several_points' : 'e66_durable_qualification_scope_unsupported')
  if (persistRegistrationRejection && ackPlan.shouldSendContrl && ackPlan.contrlOutcome === 'positive') {
    await captureOwnedE66TechnicalSyntax(message, actorUserId)
  }
  if (companyId && messageCode && transactionDispositions.length > 0) {
    const dataRequest = canonicalLinks.matchedDataRequest
    const contracts = await prepareCurrentContracts()
    if (!contracts || pause()) return deferred
    const command: Parameters<typeof persistUtiltsTransactionResults>[0] = {
      actorUserId,
      companyId,
      environment: runtimeSourceMessage.environment,
      sourceMessageId: runtimeSourceMessage.id,
      messageCode,
      rawPayload: runtimeSourceMessage.raw_payload ?? '',
      contracts,
      transactions: buildUtiltsTransactionPersistencePayload({
        messageCode,
        transactions: runtime.facts.transactions,
        rawPayload: runtimeSourceMessage.raw_payload,
        dispositions: transactionDispositions,
        matches: transactionMatches,
      }),
    }
    if (params.commitDurableE66Qualification && !persistRegistrationRejection) {
      if (contracts.length !== 1 || contracts[0].metering.capability !== 'write' ||
          contracts[0].observations.length === 0 ||
          (contracts[0].billing.capability === 'write' && (
            contracts[0].billing.requestScope !== 'billing_underlay' ||
            !dataRequest || contracts[0].billing.sourceRequestId !== dataRequest.id
          ))) {
        throw new Error('e66_durable_qualification_scope_unsupported')
      }
      let basis: DurableE66RequestBasis | null = null
      if (dataRequest) {
        if (contracts[0].metering.sourceRequestId !== dataRequest.id) {
          throw new Error('e66_durable_request_scope_invalid')
        }
        basis = {
          requestId: dataRequest.id,
          ...e66RequestPayload(
            {
              ...normalizedPayload,
              utiltsTransactionDispositions: transactionDispositions.map(item => ({
                ...item, transactionId: resolveUtiltsTransactionId(item.transactionId, 0),
              })),
            },
            { validation: runtime.validation, ackPlan, testCaseCode: runtimeTestCaseCode },
            dataRequest.request_scope,
            contracts[0].billing.capability === 'write',
          ),
        }
      }
      const prepared = prepareUtiltsPersistenceRpcArguments(command)
      await params.commitDurableE66Qualification(basis ? { ...prepared, matchedRequestBasis: basis } : prepared)
      return {
        message,
        matchedDataRequest: canonicalLinks.matchedDataRequest,
        ackIds: [],
        outboundRequestId: null,
        ingestedMeterValueId: null,
        ingestedMeterValueIds: [],
        billingUnderlayId: null,
        durableQualificationCommitted: true,
      }
    }
    const rejected = persistRegistrationRejection ? prepareUtiltsPersistenceRpcArguments(command) : null
    transactionPersistenceResults = persistRegistrationRejection && rejected
      ? validateUtiltsPersistenceResults(command, await persistRegistrationRejection(rejectSeries
        ? { ...rejected, p_transactions: withPointRejections(rejected.p_transactions, ackPlan, null, []) } : rejected))
      : await persistUtiltsTransactionResults(command)
    // An RPC array is not evidence unless every requested transaction has one
    // coherent outcome. Stop internally before ACKs or request completion;
    // missing/ambiguous evidence must not fabricate a national rejection.
    const expectedIds = transactionDispositions.map((item, index) => resolveUtiltsTransactionId(item.transactionId, index))
    const validResults = transactionPersistenceResults.length === expectedIds.length &&
      new Set(expectedIds).size === expectedIds.length &&
      transactionDispositions.every((disposition, index) => {
        const results = transactionPersistenceResults.filter(item => ensureJson(item).transactionId === expectedIds[index])
        if (results.length !== 1) return false
        const result = results[0]
        return result.disposition === disposition.disposition && result.responseType === disposition.responseType &&
          result.persistenceStatus === (disposition.disposition === 'accepted' ? 'persisted' : 'not_applicable')
      })
    if (!validResults) throw new Error('utilts_transaction_persistence_invalid_result')
    transactionDispositions = transactionDispositions.map((disposition, index) => ({
      ...disposition, transactionId: resolveUtiltsTransactionId(disposition.transactionId, index),
    }))
  }
  if (transactionPersistenceResults.length === 0 && (transactionDispositions.length > 0 || runtime.validation.ok)) {
    throw new Error('utilts_transaction_persistence_invalid_result')
  }
  normalizedPayload.utiltsTransactionDispositions = transactionDispositions
  normalizedPayload.utiltsTransactionPersistenceResults = transactionPersistenceResults
  const forcedPositiveTgtAckPlan =
    !structuralDecisionRequired && verifiedTestRun !== null && (runtimeTestCaseCode === 'U3.1.1' || runtimeTestCaseCode === 'U3.1.2')
  const shouldRejectByAckPlan =
    ackPlan.contrlOutcome === 'negative' ||
    ackPlan.shouldSendUtiltsErr ||
    (ackPlan.shouldSendAperak && ackPlan.aperakOutcome === 'negative')

  // A guide error belongs to its IDE, not to a healthy sibling. Only enter
  // the partial consumption path when every error is explicitly referenced to
  // a rejected transaction and the persisted accepted result has its own
  // source-bound contract. Header, syntax, functional and structural holds
  // retain the whole-message stop below.
  const rejectedGuideIds = new Set(transactionDispositions
    .flatMap((item, index) => item.disposition === 'guide_rejected' ? [resolveUtiltsTransactionId(item.transactionId, index)] : []))
  const consumeAcceptedGuideSiblings = !structuralDecisionRequired &&
    runtime.validation.classification === 'application_rejected' &&
    ackPlan.contrlOutcome !== 'negative' && !ackPlan.shouldSendUtiltsErr &&
    rejectedGuideIds.size > 0 && transactionDispositions.some(item => item.disposition === 'accepted') &&
    transactionDispositions.every(item => item.disposition === 'accepted' || item.disposition === 'guide_rejected') &&
    runtime.validation.issues.filter(issue => issue.severity === 'error').every(issue =>
      issue.kind === 'application' && issue.referenceQualifier === 'ACW' &&
      Boolean(issue.referenceNumber && rejectedGuideIds.has(issue.referenceNumber)))

  await updateEdielMessageStatus({
    actorUserId,
    edielMessageId: message.id,
    status: 'parsed',
    parsedPayload: {
      ...(message.parsed_payload ?? {}),
      normalizedMeteringPayload: normalizedPayload,
      utiltsRuntimeFacts: runtime.facts,
      utiltsRuntimeTestCaseCode: runtimeTestCaseCode,
    },
    validationReport: {
      ...(message.validation_report ?? {}),
      utiltsRuntime: {
        validation: runtime.validation,
        ackPlan: ackPlan,
          testCaseCode: runtimeTestCaseCode,
        },
    },
  })

  if ((!runtime.validation.ok && !forcedPositiveTgtAckPlan) || shouldRejectByAckPlan) {
    if (consumeAcceptedGuideSiblings && canonicalLinks.matchedDataRequest) {
      const request = canonicalLinks.matchedDataRequest
      for (const outcome of transactionPersistenceResults.filter(item => item.disposition === 'accepted')) {
        const contract = storedUtiltsConsumption(outcome, message.id)
        if (!contract || contract.metering.sourceRequestId !== request.id ||
          contract.metering.meteringPointId !== request.metering_point_id ||
          contract.metering.customerId !== request.customer_id ||
          (request.site_id && contract.metering.siteId !== request.site_id) ||
          (request.grid_owner_id && contract.metering.gridOwnerId !== request.grid_owner_id) ||
          (contract.billing.capability === 'write' &&
            (contract.billing.sourceRequestId !== request.id ||
              contract.billing.meteringPointId !== request.metering_point_id ||
              contract.billing.customerId !== request.customer_id))) {
          throw new Error('utilts_partial_request_scope_conflict')
        }
      }
    }
    // Consume before publishing a positive transaction ACK. An exception in a
    // sink leaves the source retryable, while the SQL binding and sink identity
    // keep a repeated attempt tied to the same accepted IDE and source bytes.
    const acceptedNotStored = message.message_code === 'E66' && !structuralDecisionRequired && !consumeAcceptedGuideSiblings &&
      transactionDispositions.some(item => item.disposition === 'accepted')
    // Without an open case, the withheld reply still needs a person.
    if (acceptedNotStored && message.company_id && !await openE66NotStoredCase(message.company_id, message.id, actorUserId)) {
      await createEdielMessageEvent({
        actorUserId, edielMessageId: message.id, eventType: 'validated', eventStatus: 'warning',
        message: 'En godkänd serie är inte lagrad och har inte fått något positivt svar. Kontrollera meddelandet och bevaka kvittensfristen.',
        payload: { reason: 'E66_ACCEPTED_NOT_STORED', reviewRequired: true, sideEffectsApplied: false },
        eventCompanyId: message.company_id, onceKey: 'E66_ACCEPTED_NOT_STORED',
      })
    }
    const partialMeterValues = consumeAcceptedGuideSiblings ? await maybeIngestMeteringValue({
      boundOutcomes: transactionPersistenceResults,
      actorUserId,
      customerId: canonicalLinks.siteAndCustomer?.customerId ?? canonicalLinks.matchedDataRequest?.customer_id ?? matchedPermission?.customer_id ?? null,
      siteId: canonicalLinks.siteAndCustomer?.siteId ?? canonicalLinks.matchedDataRequest?.site_id ?? matchedPermission?.site_id ?? null,
      meteringPointId: canonicalLinks.meteringPointId ?? canonicalLinks.matchedDataRequest?.metering_point_id ?? matchedPermission?.metering_point_id ?? null,
      gridOwnerId: canonicalLinks.siteAndCustomer?.gridOwnerId ?? canonicalLinks.matchedDataRequest?.grid_owner_id ?? matchedPermission?.grid_owner_id ?? null,
      dataRequestId: canonicalLinks.matchedDataRequest?.id ?? null,
      message,
      normalizedPayload,
    }) : []
    const partialBillingUnderlay = consumeAcceptedGuideSiblings && canonicalLinks.matchedDataRequest
      ? await maybeCreateBillingUnderlay({
          boundOutcomes: transactionPersistenceResults,
          actorUserId,
          dataRequest: canonicalLinks.matchedDataRequest,
          customerId: canonicalLinks.siteAndCustomer?.customerId ?? canonicalLinks.matchedDataRequest.customer_id ?? null,
          siteId: canonicalLinks.siteAndCustomer?.siteId ?? canonicalLinks.matchedDataRequest.site_id ?? null,
          meteringPointId: canonicalLinks.meteringPointId ?? canonicalLinks.matchedDataRequest.metering_point_id ?? null,
          gridOwnerId: canonicalLinks.siteAndCustomer?.gridOwnerId ?? canonicalLinks.matchedDataRequest.grid_owner_id ?? null,
          message,
          normalizedPayload,
        }) : null
    const partialMeterValueIds = partialMeterValues.map(row => row.id)
    const ackIds = await createUtiltsRepliesAfterStore({ actorUserId, sourceMessageId: message.id,
      storedMeterValueIds: partialMeterValueIds, billingUnderlayId: partialBillingUnderlay?.id ?? null }, () => createUtiltsRuntimeAcks({
      actorUserId,
      sourceMessage: runtimeSourceMessage,
      ackPlan: ackPlan,
      // An accepted series that was not stored above gets no positive reply.
      transactionDispositions: acceptedNotStored
        ? transactionDispositions.map(item => item.disposition === 'accepted' ? { ...item, responseType: 'none' as const } : item)
        : transactionDispositions,
      testCaseCode: runtimeTestCaseCode,
    }))

    await updateEdielMessageStatus({
      actorUserId,
      edielMessageId: message.id,
      status: runtime.validation.classification === 'syntax_rejected' ? 'failed' : 'validated',
      failureReason: ackPlan.reason,
      parsedPayload: {
        ...(message.parsed_payload ?? {}),
        normalizedMeteringPayload: normalizedPayload,
        utiltsRuntimeFacts: runtime.facts,
        ingestedMeterValueIds: partialMeterValueIds,
        billingUnderlayId: partialBillingUnderlay?.id ?? null,
      },
      validationReport: {
        ...(message.validation_report ?? {}),
        utiltsRuntime: {
          validation: runtime.validation,
          ackPlan: ackPlan,
          createdAckMessageIds: ackIds,
        },
      },
    })

    if (!persistRegistrationRejection) await createEdielMessageEvent({
      actorUserId,
      edielMessageId: message.id,
      eventType: 'validated',
      eventStatus: 'warning',
      message: structuralQualification.hasInternalReview
        ? 'Inbound UTILTS väntar på godkänt strukturunderlag. Berörda transaktioner har inte kvitterats eller lagrats som mätvärden.'
        : consumeAcceptedGuideSiblings
          ? 'Inbound UTILTS avvisade guidefelaktiga transaktioner; endast separat accepterade transaktioner konsumerades och kvitterades.'
        : 'Inbound UTILTS avvisades av produktionsruntime och korrekt kvittensflöde skapades.',
      payload: {
        createdAckMessageIds: ackIds,
        normalizedMeteringPayload: normalizedPayload,
        validation: runtime.validation,
        ackPlan: ackPlan,
          testCaseCode: runtimeTestCaseCode,
        },
    })

    return {
      message,
      matchedDataRequest: canonicalLinks.matchedDataRequest,
      ackIds,
      internalReviewRequired: structuralQualification.hasInternalReview,
      outboundRequestId: null,
      ingestedMeterValueId: partialMeterValueIds[0] ?? null,
      ingestedMeterValueIds: partialMeterValueIds,
      billingUnderlayId: partialBillingUnderlay?.id ?? null,
    }
  }

  if (!canonicalLinks.matchedDataRequest) {
    if (matchedPermission) {
      const permissionCustomerId = canonicalLinks.siteAndCustomer?.customerId ?? matchedPermission.customer_id ?? null
      const permissionSiteId = canonicalLinks.siteAndCustomer?.siteId ?? matchedPermission.site_id ?? null
      const permissionMeteringPointId = canonicalLinks.meteringPointId ?? matchedPermission.metering_point_id ?? null
      const permissionGridOwnerId = canonicalLinks.siteAndCustomer?.gridOwnerId ?? matchedPermission.grid_owner_id ?? null

      await linkEdielMessage({
        actorUserId,
        edielMessageId: message.id,
        customerId: permissionCustomerId,
        siteId: permissionSiteId,
        meteringPointId: permissionMeteringPointId,
        gridOwnerId: permissionGridOwnerId,
        relatedMessageId: message.related_message_id,
      })

      const ingestedMeterValues = await maybeIngestMeteringValue({
        boundOutcomes: transactionPersistenceResults,
        actorUserId,
        customerId: permissionCustomerId,
        siteId: permissionSiteId,
        meteringPointId: permissionMeteringPointId,
        gridOwnerId: permissionGridOwnerId,
        dataRequestId: null,
        message,
        normalizedPayload,
      })

      const ingestedMeterValueIds = ingestedMeterValues.map((row) => row.id)
      const ackIds = await createUtiltsRepliesAfterStore({ actorUserId, sourceMessageId: message.id,
        storedMeterValueIds: ingestedMeterValueIds }, () => createUtiltsRuntimeAcks({
        actorUserId,
        sourceMessage: runtimeSourceMessage,
        ackPlan: ackPlan,
        transactionDispositions,
        testCaseCode: runtimeTestCaseCode,
      }))

      await updateEdielMessageStatus({
        actorUserId,
        edielMessageId: message.id,
        status: 'validated',
        parsedPayload: {
          ...(message.parsed_payload ?? {}),
          normalizedMeteringPayload: normalizedPayload,
          utiltsRuntimeFacts: runtime.facts,
          matchedMeteringPermissionId: matchedPermission.id,
          ingestedMeterValueId: ingestedMeterValueIds[0] ?? null,
          ingestedMeterValueIds,
        },
        validationReport: {
          ...(message.validation_report ?? {}),
          utiltsRuntime: {
            validation: runtime.validation,
            ackPlan: ackPlan,
            createdAckMessageIds: ackIds,
          },
        },
      })

      await createEdielMessageEvent({
        actorUserId,
        edielMessageId: message.id,
        eventType: 'validated',
        eventStatus: 'success',
        message: 'Inbound UTILTS matchades mot aktivt mätvärdestillstånd och mätvärden sparades utan att kräva separat data request.',
        payload: {
          matchedMeteringPermissionId: matchedPermission.id,
          ingestedMeterValueIds,
          normalizedMeteringPayload: normalizedPayload,
          validation: runtime.validation,
          ackPlan: ackPlan,
          testCaseCode: runtimeTestCaseCode,
        },
      })

      return {
        message,
        matchedDataRequest: null,
        ackIds,
        outboundRequestId: null,
        ingestedMeterValueId: ingestedMeterValueIds[0] ?? null,
        ingestedMeterValueIds,
        billingUnderlayId: null,
      }
    }

    if (allUtiltsTransactionMeteringPointsMatched(transactionMatches)) {
      const ingestedMeterValues = await maybeIngestMeteringValue({
        boundOutcomes: transactionPersistenceResults,
        actorUserId,
        customerId: canonicalLinks.siteAndCustomer?.customerId ?? null,
        siteId: canonicalLinks.siteAndCustomer?.siteId ?? null,
        meteringPointId: canonicalLinks.meteringPointId ?? null,
        gridOwnerId: canonicalLinks.siteAndCustomer?.gridOwnerId ?? null,
        dataRequestId: null,
        message,
        normalizedPayload,
      })

      const ingestedMeterValueIds = ingestedMeterValues.map((row) => row.id)
      const ackIds = await createUtiltsRepliesAfterStore({ actorUserId, sourceMessageId: message.id,
        storedMeterValueIds: ingestedMeterValueIds }, () => createUtiltsRuntimeAcks({
        actorUserId,
        sourceMessage: runtimeSourceMessage,
        ackPlan: ackPlan,
        transactionDispositions,
        testCaseCode: runtimeTestCaseCode,
      }))

      await updateEdielMessageStatus({
        actorUserId,
        edielMessageId: message.id,
        status: 'validated',
        parsedPayload: {
          ...(message.parsed_payload ?? {}),
          normalizedMeteringPayload: normalizedPayload,
          utiltsRuntimeFacts: runtime.facts,
          utiltsTransactionMatches: transactionMatches,
          ingestedMeterValueId: ingestedMeterValueIds[0] ?? null,
          ingestedMeterValueIds,
        },
        validationReport: {
          ...(message.validation_report ?? {}),
          utiltsRuntime: {
            validation: runtime.validation,
            ackPlan: ackPlan,
            createdAckMessageIds: ackIds,
          },
        },
      })

      await createEdielMessageEvent({
        actorUserId,
        edielMessageId: message.id,
        eventType: 'validated',
        eventStatus: 'success',
        message: 'Inbound UTILTS matchades per tidsserie/anläggning inom tenant och mätvärden sparades automatiskt utan separat data request.',
        payload: {
          utiltsTransactionMatches: transactionMatches,
          ingestedMeterValueIds,
          normalizedMeteringPayload: normalizedPayload,
          validation: runtime.validation,
          ackPlan: ackPlan,
          testCaseCode: runtimeTestCaseCode,
        },
      })

      return {
        message,
        matchedDataRequest: null,
        ackIds,
        outboundRequestId: null,
        ingestedMeterValueId: ingestedMeterValueIds[0] ?? null,
        ingestedMeterValueIds,
        billingUnderlayId: null,
      }
    }

    const ackIds = await createUtiltsRuntimeAcks({
      actorUserId,
      sourceMessage: runtimeSourceMessage,
      ackPlan: ackPlan,
      transactionDispositions,
      testCaseCode: runtimeTestCaseCode,
    })

    await createEdielMessageEvent({
      actorUserId,
      edielMessageId: message.id,
      eventType: 'validated',
      eventStatus: 'warning',
      message:
        'Inbound UTILTS accepterades och kvitterades av produktionsruntime men saknar stark data request- eller mätvärdestillståndskoppling.',
      payload: {
        createdAckMessageIds: ackIds,
        normalizedMeteringPayload: normalizedPayload,
        validation: runtime.validation,
        ackPlan: ackPlan,
          testCaseCode: runtimeTestCaseCode,
        },
    })

    return {
      message,
      matchedDataRequest: null,
      ackIds,
      outboundRequestId: null,
      ingestedMeterValueId: null,
      ingestedMeterValueIds: [],
      billingUnderlayId: null,
    }
  }

  const dataRequest = canonicalLinks.matchedDataRequest
  const customerId = canonicalLinks.siteAndCustomer?.customerId ?? dataRequest.customer_id ?? null
  const siteId = canonicalLinks.siteAndCustomer?.siteId ?? dataRequest.site_id ?? null
  const meteringPointId = canonicalLinks.meteringPointId ?? dataRequest.metering_point_id ?? null
  const gridOwnerId = canonicalLinks.siteAndCustomer?.gridOwnerId ?? dataRequest.grid_owner_id ?? null

  const isE66 = runtime.facts.messageCode === 'E66'
  let historicalOnly = isE66 && transactionPersistenceResults.length > 0 &&
    transactionPersistenceResults.every(result => result.disposition === 'accepted' &&
      result.persistenceStatus === 'persisted' && storedUtiltsConsumptionVersionState(result, message.id) === 'late_older_history')

  const peakReview = needsSeparatePeakReview({
    actorUserId, message, boundOutcomes: transactionPersistenceResults,
  })
  if (peakReview) {
    const { holdE66PeakDecision } = await import('@/lib/ediel/inboundBusinessDecision')
    await holdE66PeakDecision(message)
  }
  const ingestedMeterValues = await maybeIngestMeteringValue({
    boundOutcomes: transactionPersistenceResults,
    actorUserId,
    customerId,
    siteId,
    meteringPointId,
    gridOwnerId,
    dataRequestId: dataRequest.id,
    message,
    normalizedPayload,
  })

  const ingestedMeterValue = ingestedMeterValues[0] ?? null
  const ingestedMeterValueIds = ingestedMeterValues.map((row) => row.id)

  const billingUnderlay = await maybeCreateBillingUnderlay({
    boundOutcomes: transactionPersistenceResults,
    actorUserId,
    dataRequest,
    customerId,
    siteId,
    meteringPointId,
    gridOwnerId,
    message,
    normalizedPayload,
  })
  // The request is answered only when its values are stored. A failed attempt leaves it open.
  let outboundRequestId = isE66 ? null : (await markDataRequestOutboundAcknowledged({
    actorUserId,
    dataRequestId: dataRequest.id,
    externalReference: message.external_reference ?? null,
    edielMessageId: message.id,
    normalizedPayload,
  }))?.id ?? null

  if (!historicalOnly) {
    const response = {
      ...e66RequestPayload(
        normalizedPayload,
        { validation: runtime.validation, ackPlan, testCaseCode: runtimeTestCaseCode },
        dataRequest.request_scope,
        billingUnderlay !== null,
      ),
      ...(peakReview && dataRequest.request_scope === 'billing_underlay' ? {
        billingUnderlayCandidate: { status: 'not_created', reason: 'separate_peak_billing_review' },
      } : {}),
      ingestedMeterValueIds,
      billingUnderlayId: billingUnderlay?.id ?? null,
    }
    if (isE66 && ingestedMeterValue) {
      if (!companyId) throw new Error('e66_current_request_source_scope_required')
      // Advance the outbound acknowledgement and the request together only
      // while the stored original is still the currently applied revision.
      const meterValueIds = [...new Set(ingestedMeterValueIds)]
      const responsePatch = {
        ...response,
        edielMessageId: message.id,
        parsedPayload: message.parsed_payload ?? {},
        receivedVia: 'inbound_ediel',
        ingestedMeterValueId: ingestedMeterValue.id,
        ingestedMeterValueIds: meterValueIds,
      }
      const { data, error } = params.polledE66RequestScope
        ? await submitPolledE66Request(params.polledE66RequestScope, {
          companyId,
          requestId: dataRequest.id,
          actorUserId,
          sourceMessageId: message.id,
          meterValueIds,
          responsePatch,
        })
        : await supabaseService.rpc('gridex_sync_current_e66_request_v1', {
          p_company_id: companyId,
          p_request_id: dataRequest.id,
          p_actor_id: actorUserId,
          p_source_message_id: message.id,
          p_meter_value_ids: meterValueIds,
          p_response_patch: responsePatch,
        })
      if (error?.code === '55P03') {
        throw Object.assign(new Error('e66_current_request_database_lock_contended', { cause: error }), { code: error.code })
      }
      if (error) throw error
      const outcome = ensureJson(data)
      if (params.polledE66RequestScope && outcome.sourceId !== message.id) {
        throw new Error('e66_current_request_invalid_result')
      }
      if (outcome.status === 'deferred' && params.polledE66RequestScope) throw new E66RequestDeferred()
      if (outcome.status === 'replaced') historicalOnly = true
      else if (outcome.status === 'cancelled') throw new Error('e66_current_request_cancelled')
      else if (outcome.status === 'received' || outcome.status === 'partial') outboundRequestId = stringOrNull(outcome.outboundRequestId)
      else throw new Error('e66_current_request_invalid_result')
    } else if (!isE66) {
      if (!companyId) throw new Error('UTILTS-meddelandet saknar bolag för nätägarbegäran.')
      await syncGridOwnerDataRequestReceivedFromEdiel({
        actorUserId,
        companyId,
        requestId: dataRequest.id,
        edielMessageId: message.id,
        parsedPayload: message.parsed_payload ?? {},
        ingestedMeterValueId: ingestedMeterValue?.id ?? null,
        extraResponsePayload: { ...response, outboundRequestId },
      })
    }
  }

  const ackIds = await createUtiltsRepliesAfterStore({ actorUserId, sourceMessageId: message.id,
    storedMeterValueIds: ingestedMeterValueIds, billingUnderlayId: billingUnderlay?.id ?? null }, () => createUtiltsRuntimeAcks({
    actorUserId,
    sourceMessage: runtimeSourceMessage,
    ackPlan: ackPlan,
    transactionDispositions,
    testCaseCode: runtimeTestCaseCode,
  }))

  await updateEdielMessageStatus({
    actorUserId,
    edielMessageId: message.id,
    status: 'validated',
    parsedPayload: {
      ...(message.parsed_payload ?? {}),
      normalizedMeteringPayload: normalizedPayload,
      utiltsRuntimeFacts: runtime.facts,
      ingestedMeterValueId: ingestedMeterValue?.id ?? null,
      ingestedMeterValueIds,
      billingUnderlayId: billingUnderlay?.id ?? null,
    },
    validationReport: {
      ...(message.validation_report ?? {}),
      utiltsRuntime: {
        validation: runtime.validation,
        ackPlan: ackPlan,
        createdAckMessageIds: ackIds,
        ...(peakReview ? {
          internalReviewRequired: true, manualReviewReason: 'AV10', separatePeakBillingReview: true,
        } : {}),
      },
    },
  })

  await createEdielMessageEvent({
    actorUserId,
    edielMessageId: message.id,
    eventType: 'validated',
    eventStatus: peakReview ? 'warning' : 'success',
    message: peakReview
      ? 'E66 innehåller separat maxeffekt. Kontrollera tilläggsavtalet och hela fakturaunderlaget före debitering.'
      : historicalOnly
      ? 'Historiskt E66-källkvitto verifierat. Befintliga mottagna uppgifter för nätägarbegäran bevarades.'
      : 'Inbound UTILTS matchat mot data request, mätvärde/fakturaunderlag hanterat och kvitterat av produktionsruntime.',
    payload: {
      matchedGridOwnerDataRequestId: dataRequest.id,
      ...(peakReview ? { separatePeakBillingReview: true } : {}),
      ...(historicalOnly ? { historicalOnly: true } : {}),
      createdAckMessageIds: ackIds,
      outboundRequestId,
      ingestedMeterValueId: ingestedMeterValue?.id ?? null,
      ingestedMeterValueIds,
      billingUnderlayId: billingUnderlay?.id ?? null,
      normalizedMeteringPayload: normalizedPayload,
      validation: runtime.validation,
      ackPlan: ackPlan,
    },
  })

  return {
    message,
    matchedDataRequest: dataRequest,
    ...(peakReview ? {
      internalReviewRequired: true,
      separatePeakReview: ingestedMeterValueIds.length ? 'energy_recorded' as const : 'held' as const,
    } : {}),
    ackIds,
    outboundRequestId,
    ingestedMeterValueId: ingestedMeterValue?.id ?? null,
    ingestedMeterValueIds,
    billingUnderlayId: billingUnderlay?.id ?? null,
  }
}

function legalReceiverUnresolved(error: unknown): boolean {
  if (!(error instanceof Error) || error.message !== 'ediel_source_rule_pack_basis_required') return false
  const cause = (error as { cause?: unknown }).cause as { message?: unknown } | undefined
  return typeof cause?.message === 'string' && cause.message.includes('ediel_inbound_legal_context_required')
}
