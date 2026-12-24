import { s07ReceiptReview } from '@/lib/ediel/utilts/s07ReceiptReview'
import { savedS02Dates, s02SwitchWarning } from '@/lib/ediel/operations/s02SwitchWarning'
import { s02AgreementWarning, s02ReceiptReview } from '@/lib/ediel/operations/s02ReceiptReview'
import {assertEdielTenantActor} from '@/lib/ediel/services/authorization'
import { forhamtaUtiltsDokumentIdHistorik, utiltsDokumentIdUnikMatning } from '@/lib/ediel/utilts/dokumentIdHistorik'
import { scheduleUtiltsCodeReview } from '@/lib/ediel/utilts/scheduleCodeReview'
import { recordRuntimeRuleLog } from '@/lib/ediel/measurement/loggMatning'
import { pointCountReceiptReview, s05ReceiptReview, utiltsRegelTidpunkt } from '@/lib/ediel/utilts/registerKontroll'
import { createEdielMessageEvent, getEdielMessageById, updateEdielMessageStatus } from '@/lib/ediel/db'
import { ensureActorUserId } from '@/lib/ediel/flows/shared'
import type { CanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { parseCanonicalMessageRow } from '@/lib/ediel/core/canonicalMessage'
import {resolveCanonicalRuntimeDecisionWithRegistry,readCanonicalPeriodicReasonAuthority,takeInitialUtiltsRuntime,readCanonicalUtiltsIssuerIdentityAuthority,type CanonicalRuntimeDecision} from '@/lib/ediel/core/runtimeDecision'
import {holdCanonicalEvidenceGateBlocked,initialCanonicalUtiltsDecision,recordFinalCanonicalUtiltsDecision} from './utiltsCanonicalValidation'
import { withUtiltsFinalDecision } from './utiltsFinalDecisionResult'
import { resolveCertifiedUtiltsAckPlan } from '@/lib/ediel/rulebook/utiltsAckPolicy'
import { resolveUtiltsInboundBusinessOutcome } from '@/lib/ediel/utilts/inboundBusinessOutcome'
import {
  buildUtiltsTransactionPersistencePayload,
  persistUtiltsTransactionResults,
  resolveUtiltsTransactionId,
  storedUtiltsConsumptionVersionState,
} from '@/lib/ediel/utilts/transactionPersistence'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { receivedProductText, type ReceivedProductReason } from '@/lib/ediel/utilts/receivedProductReview'
import { qualifyReceivedUtiltsStructure } from '@/lib/ediel/utilts/qualifyReceivedStructure'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { UtiltsProcessResult } from './utiltsDataRequest.part-1'
import {
  createUtiltsRuntimeAcks,
  resolveUtiltsRuntimeTestCaseCode,
  stringOrNull,
} from './utiltsDataRequest.part-1'
import type { PolledE66RequestScope } from '@/lib/inbound-mail/e66RequestRetry'
import { noteUtiltsNotSaved } from './utiltsNotSaved'
import { processInboundUtiltsMessage as processActualMeteringUtiltsMessage } from './utiltsDataRequest.part-2'
import { prepareUtiltsConsumptionContracts } from '@/lib/ediel/utilts/consumptionPreparation'

function resolveInboundPolicy(message: EdielMessageRow, retained?: CanonicalEdielPolicy | null) {
  if (message.message_family !== 'UTILTS') {
    throw new Error(`utilts_inbound_policy_family_invalid:${message.message_family}`)
  }
  const policy = retained ?? resolveCanonicalMessagePolicy(message)
  if (!policy || policy.family !== 'UTILTS' || policy.direction !== 'inbound' || policy.code !== message.message_code) {
    throw new Error(`utilts_inbound_policy_context_mismatch:${message.id}`)
  }
  return policy
}

function hasIndividualLink(message: EdielMessageRow): boolean {
  return Boolean(message.customer_id || message.site_id || message.metering_point_id)
}

async function persistNonBillingTransactions(params: {
  actorUserId:string
  message: EdielMessageRow
  messageCode: string
  runtime: ReturnType<typeof runUtiltsRuntimeForMessage>
  policy: CanonicalEdielPolicy
}) {
  const companyId = stringOrNull(params.message.company_id)
  if (!companyId || params.runtime.transactionDispositions.length === 0) {
    return {
      dispositions: params.runtime.transactionDispositions,
      persistenceResults: [] as Awaited<ReturnType<typeof persistUtiltsTransactionResults>>,
    }
  }

  const persistenceResults = await persistUtiltsTransactionResults({
    actorUserId:params.actorUserId,
    companyId,
    environment: params.message.environment,
    sourceMessageId: params.message.id,
    messageCode: params.messageCode,
    rawPayload: params.message.raw_payload ?? '',
    contracts: await prepareUtiltsConsumptionContracts({ message: params.message, runtime: params.runtime, policy: params.policy,
      matches: [], dataRequest: null, fallback: { customerId: null, siteId: null, meteringPointId: null, gridOwnerId: null }, allowConsumption: false }),
    transactions: buildUtiltsTransactionPersistencePayload({
      messageCode: params.messageCode,
      transactions: params.runtime.facts.transactions,
      rawPayload: params.message.raw_payload,
      dispositions: params.runtime.transactionDispositions,
      // Non-billing outcomes deliberately persist only protocol/business
      // identity. They never acquire tenant customer/metering-point links here.
      matches: [],
    }),
  })

  const dispositions = params.runtime.transactionDispositions.map((disposition, index) => {
    const transactionId = resolveUtiltsTransactionId(disposition.transactionId, index)
    const persisted = persistenceResults.find((item) => item.transactionId === transactionId)
    if (!persisted || persisted.persistenceStatus !== 'failed') {
      return transactionId === disposition.transactionId
        ? disposition
        : { ...disposition, transactionId }
    }
    return {
      ...disposition,
      transactionId,
      disposition: 'processability_rejected' as const,
      responseType: 'utilts_err' as const,
      issueCodes: [...new Set([...disposition.issueCodes, ...(persisted.issueCodes ?? ['UTILTS_PERSISTENCE_FAILED'])])],
    }
  })

  return { dispositions, persistenceResults }
}

async function processExplicitNonBillingOutcome(params: {
  actorUserId: string
  message: EdielMessageRow
  testCaseCode?: string | null
  canonicalPolicy?: CanonicalEdielPolicy | null
  canonicalDecision: CanonicalRuntimeDecision
}): Promise<InboundUtiltsResult> {
  const policy = resolveInboundPolicy(params.message, params.canonicalPolicy)
  const outcome = resolveUtiltsInboundBusinessOutcome(policy)

  if (outcome.allowBillingConsumption || outcome.allowMeteringValueIngest) {
    throw new Error(`utilts_non_billing_processor_received_actual_values:${policy.code}:${outcome.kind}`)
  }
  if (!outcome.allowIndividualCustomerLink && hasIndividualLink(params.message)) {
    throw new Error(`utilts_individual_customer_link_forbidden:${policy.code}:${outcome.kind}`)
  }

  const runtimeTestCaseCode = await resolveUtiltsRuntimeTestCaseCode({
    sourceMessage: params.message,
    explicitTestCaseCode: params.testCaseCode ?? null,
  })
  const periodicReasonAuthority=readCanonicalPeriodicReasonAuthority({decision:params.canonicalDecision,message:params.message})??undefined
  const issuerIdentityAuthority=readCanonicalUtiltsIssuerIdentityAuthority({decision:params.canonicalDecision,message:params.message})??undefined
  // G2-S02-AVTAL / G2-UTILTS-DOKID-UNIK: the logg-rule prefetches are made once, in the
  // initial canonical decision (runtimeDecision), before the one runtime evaluation.
  const structuralQualification = await qualifyReceivedUtiltsStructure({
    message: params.message, canonicalPolicy: policy,issuerIdentityAuthority,periodicReasonAuthority,certifiedTestCase: Boolean(runtimeTestCaseCode),
    // Steg 8: one UTILTS runtime per message. A deferred initial decision has no
    // runtime, so this is its one evaluation; a retained non-deferred decision's
    // own sealed runtime is reused; a copied decision or changed original runs it afresh.
    runtime: takeInitialUtiltsRuntime({ decision: params.canonicalDecision, message: params.message, policy })
      ?? runUtiltsRuntimeForMessage(params.message, { canonicalPolicy: policy,issuerIdentityAuthority,periodicReasonAuthority }),
  })
  const { runtime, manualReviewReason, productReview } = structuralQualification
  // G2-UTILTS-DOKID-UNIK (läge logg): bara en strukturellt kvalificerad källa läser avsändarens
  // dokument-id-historik i det egna bolaget. Ett återanvänt id mäts som en händelse; kvittensen ändras inte.
  const dokumentIdBedomd = runtime.validation.ok && !structuralQualification.hasInternalReview && !structuralQualification.hasNationalMismatch
  const previousDocuments = dokumentIdBedomd
    ? await forhamtaUtiltsDokumentIdHistorik(params.message, undefined, policy.code === 'S02').catch(() => null) : null
  const dokumentIdMatning = previousDocuments === null ? []
    : utiltsDokumentIdUnikMatning(params.message, utiltsRegelTidpunkt(params.message))
  if (dokumentIdMatning.length) await createEdielMessageEvent({ actorUserId: params.actorUserId, edielMessageId: params.message.id, eventType: 'validated', eventStatus: 'warning',
      message: 'Dokument-id (fält 203) har redan använts av avsändaren (UTILTS-MOTT-203-UNIK, läge logg).', payload: { regelMatning: dokumentIdMatning } })
  // Logg-utfallen sparas per bolag (ediel_rule_log_measurements). Sparandet kastar aldrig och styr inget.
  await recordRuntimeRuleLog(params.message, runtime, { bedomda: dokumentIdBedomd ? ['UTILTS-MOTT-203-UNIK'] : [], underkanda: dokumentIdMatning })
  scheduleUtiltsCodeReview(params.message)
  const { decision: finalDecision } = await recordFinalCanonicalUtiltsDecision({original:params.message,validated:params.message,initialDecision:params.canonicalDecision,runtime})
  // Test-centre fixtures apply only to a verified test run; production keeps the canonical plan.
  const ackPlan = structuralQualification.hasInternalReview || structuralQualification.hasNationalMismatch
    ? runtime.ackPlan : await resolveCertifiedUtiltsAckPlan({ runtime, message: params.message, testCaseCode: runtimeTestCaseCode })
  const persisted = await persistNonBillingTransactions({
    actorUserId:params.actorUserId,
    message: params.message,
    messageCode: policy.code,
    runtime,
    policy,
  }).catch(async (error: unknown) => {
    // The series was approved before, but that answer could not be read above. The database kept it.
    if (structuralQualification.answersUnread && error instanceof Error && error.message.includes('utilts_committed_transaction_retry_conflict')) return null
    await noteUtiltsNotSaved({ actorUserId: params.actorUserId, edielMessageId: params.message.id, error })
    throw error
  })
  if (!persisted) {
    await createEdielMessageEvent({
      actorUserId: params.actorUserId, edielMessageId: params.message.id, eventType: 'validated', eventStatus: 'warning',
      message: receivedProductText.ANSWERS_UNREAD, payload: { reason: 'ANSWERS_UNREAD', reviewRequired: true, sideEffectsApplied: false },
      eventCompanyId: params.message.company_id ?? '', onceKey: 'ANSWERS_UNREAD',
    })
    return withUtiltsFinalDecision({
      message: params.message, matchedDataRequest: null, ackIds: [], internalReviewRequired: true, manualReviewReason: 'ANSWERS_UNREAD',
      outboundRequestId: null, ingestedMeterValueId: null, ingestedMeterValueIds: [], billingUnderlayId: null,
    }, finalDecision, { companyId: params.message.company_id, messageId: params.message.id })
  }
  const s02Review = policy.code === 'S02' && runtime.validation.syntaxOk && !runtime.ackPlan.utiltsHeaderRejection
    && runtime.facts.messageCode === 'S02'
    ? s02ReceiptReview(params.message, persisted.dispositions, persisted.persistenceResults) : undefined
  const normalizedPayload = {
    ...runtime.normalizedPayload,
    receivedStructureQualification: structuralQualification.evidence,
    utiltsBusinessOutcome: outcome,
    utiltsCanonicalPolicy: {
      profileKey: policy.profileKey,
      guideRevision: policy.guide.guideRevision,
      businessProcess: policy.processGroup,
      dataScope: policy.semantics.dataScope,
    },
    utiltsTransactionDispositions: persisted.dispositions,
    utiltsTransactionPersistenceResults: persisted.persistenceResults,
    billingConsumptionAllowed: false,
    meteringValueIngestAllowed: false,
  }

  const ackIds = await createUtiltsRuntimeAcks({
    actorUserId: params.actorUserId,
    sourceMessage: params.message,
    ackPlan,
    transactionDispositions: persisted.dispositions,
    testCaseCode: runtimeTestCaseCode,
  })
  const pointCountReview = runtime.validation.syntaxOk && ['E31', 'S03', 'S05'].includes(policy.code)
    ? pointCountReceiptReview({
        rawPayload: params.message.raw_payload, messageCode: policy.code,
        at: utiltsRegelTidpunkt(params.message), selectedGuideRevision: policy.guide.guideRevision,
        applicationReference: policy.applicationReference,
        registered: persisted.persistenceResults.filter(row => row.persistenceStatus === 'persisted'
          && row.disposition === 'accepted' && row.sourceBinding?.sourceMessageId === params.message.id
          && row.versionState !== 'late_older_history').map(row => row.transactionId),
      })
    : undefined
  const s05Review = policy.code === 'S05' && runtime.validation.syntaxOk
    ? s05ReceiptReview({
        rawPayload: params.message.raw_payload,
        at: utiltsRegelTidpunkt(params.message),
        selectedGuideRevision: policy.guide.guideRevision,
        applicationReference: policy.applicationReference,
      })
    : undefined

  // Internal comparison only, after ACK creation. Preserve every referral.
  const conflictingDates = new Set<number>(), unavailableDates = new Set<number>()
  const compared = s02Review && issuerIdentityAuthority && previousDocuments === 0 && !dokumentIdMatning.length
    ? await import('@/lib/ediel/operations/reviewReferredS02')
      .then(({ reviewRegisteredS02 }) => reviewRegisteredS02(params.message, persisted.dispositions,
        persisted.persistenceResults, params.actorUserId, policy, issuerIdentityAuthority,
        index => conflictingDates.add(index), index => unavailableDates.add(index))).catch(() => [])
    : []
  // The final event and the stored report must agree even if AV11 matched.
  // Never infer a conflict from an unavailable source or restart the ACK clock.
  const referrals = s02Review?.transactions.map(row => row.transactionIndex) ?? []
  // Failed requalification cannot silently clear an earlier date referral.
  // Keep the hold on the same persisted IDE only, without claiming a fresh conflict.
  const prior = savedS02Dates(params.message)
  const priorDateHoldIndices: number[] = []
  if (prior) {
    const matched = new Set(compared)
    for (const index of new Set([...prior.s02ConflictingSupplyIndices, ...prior.s02UnavailableSupplyIndices])) {
      if (!referrals.includes(index)) priorDateHoldIndices.push(index)
      if (!matched.has(index) && !conflictingDates.has(index)) unavailableDates.add(index)
    }
  }
  const conflicts = referrals.filter(index => conflictingDates.has(index))
  const unavailable = [...referrals, ...priorDateHoldIndices].filter(index => unavailableDates.has(index))
  const dateReview = {
    ...(priorDateHoldIndices.length ? { priorDateHoldIndices } : {}),
    ...(conflicts.length ? { s02ConflictingSupplyIndices: conflicts } : {}),
    ...(unavailable.length ? { s02UnavailableSupplyIndices: unavailable } : {}),
  }
  const agreementWarning = s02AgreementWarning(s02Review?.transactions, compared)
  // The result of the lookup alone cannot distinguish absent terms from an
  // unavailable source. Persist only the operator prompt, never a contract verdict.
  const currentIds = new Set(agreementWarning ? persisted.persistenceResults
    .filter(row => storedUtiltsConsumptionVersionState(row, params.message.id) === 'current')
    .map(row => row.transactionId) : [])
  const agreementReferral = agreementWarning && issuerIdentityAuthority && previousDocuments === 0
    && !dokumentIdMatning.length && referrals.every(index => {
      const id = persisted.dispositions[index]?.transactionId
      return !!id && currentIds.has(id)
    }) ? {
      version: 1, sourceMessageId: params.message.id, companyId: params.message.company_id,
      environment: params.message.environment, transactionCount: persisted.dispositions.length,
      unmatched: agreementWarning.unmatchedAgreementIndices,
    } : undefined
  const reviewIndices = {
    ...dateReview,
    ...(agreementWarning ? { s02UnmatchedAgreementIndices: agreementWarning.unmatchedAgreementIndices } : {}),
  }
  const hasS02Warning = conflicts.length > 0 || unavailable.length > 0 || !!agreementWarning
  const transactionWarning = hasS02Warning ? s02SwitchWarning(params.message, {
    company_id: params.message.company_id,
    ediel_message_id: params.message.id,
    event_type: 'validated',
    event_status: 'warning',
    payload: reviewIndices,
  }) : null
  const failed = runtime.validation.classification === 'syntax_rejected'
  const bilateralReview = policy.code === 'S07' && !failed && (runtime.validation.ok || structuralQualification.hasInternalReview)
  const dateReviewRequired = conflicts.length > 0 || unavailable.length > 0
  const reviewReason = manualReviewReason ?? (dateReviewRequired ? 'S02_SWITCH_DATE' as const : undefined)
  const internalReviewRequired = structuralQualification.hasInternalReview || bilateralReview || dateReviewRequired
  const s07Review = bilateralReview ? s07ReceiptReview({
    rawPayload: params.message.raw_payload, at: utiltsRegelTidpunkt(params.message),
    selectedGuideRevision: policy.guide.guideRevision,
  }) : undefined
  if (policy.code === 'S02' && internalReviewRequired) {
    const { holdS02Decision } = await import('@/lib/ediel/inboundBusinessDecision')
    await holdS02Decision(params.message, dateReviewRequired)
  }
  const updated = await updateEdielMessageStatus({
    actorUserId: params.actorUserId,
    edielMessageId: params.message.id,
    status: failed ? 'failed' : 'validated',
    failureReason: failed || structuralQualification.hasInternalReview ? ackPlan.reason : undefined,
    parsedPayload: {
      ...(params.message.parsed_payload ?? {}),
      normalizedMeteringPayload: normalizedPayload,
      utiltsRuntimeFacts: runtime.facts,
      utiltsRuntimeTestCaseCode: runtimeTestCaseCode,
      utiltsBusinessOutcome: outcome,
    },
    validationReport: {
      ...(params.message.validation_report ?? {}),
      utiltsRuntime: {
        validation: runtime.validation,
        ...(internalReviewRequired ? { internalReviewRequired: true } : {}),
        ...(reviewReason ? { manualReviewReason: reviewReason } : {}),
        ...(bilateralReview ? { internalReviewRequired: true, manualReviewReason: 'AV09' } : {}),
        ...(s07Review ? { s07Review } : {}),
        ...(productReview ? { productReview } : {}),
        ...(s02Review || priorDateHoldIndices.length ? {
          s02Review: { transactions: s02Review?.transactions ?? [], ...dateReview,
            ...(agreementReferral ? { agreementReferral } : {}),
            ...(compared.length ? { matchedAgreementIndices: compared } : {}) },
        } : {}),
        ackPlan,
        createdAckMessageIds: ackIds,
        ...(pointCountReview ? { pointCountReview } : {}),
        ...(s05Review ? { s05Review } : {}),
        businessOutcome: outcome,
      },
      utiltsSideEffectPolicy: {
        individualCustomerLinkAllowed: outcome.allowIndividualCustomerLink,
        meteringValueIngestAllowed: false,
        billingConsumptionAllowed: false,
        gridAreaScopeRequired: outcome.requireGridAreaScope,
      },
    },
    parsedAt: params.message.parsed_at ?? new Date().toISOString(),
    validatedAt: failed ? undefined : new Date().toISOString(),
    failedAt: failed ? new Date().toISOString() : undefined,
  })

  await createEdielMessageEvent({
    // SV.05, SV.06. New and simultaneous runs of the same message give the handler one case.
    ...(productReview ? { eventCompanyId: params.message.company_id ?? '', onceKey: JSON.stringify(productReview) } : {}),
    actorUserId: params.actorUserId,
    edielMessageId: params.message.id,
    eventType: 'validated',
    eventStatus: hasS02Warning || !runtime.validation.ok || internalReviewRequired ? 'warning' : 'success',
    message: manualReviewReason ? ackPlan.reason : bilateralReview
      ? 'Inbound UTILTS S07 väntar på manuell granskning av bilateral överenskommelse och strukturunderlag.'
      : structuralQualification.hasInternalReview
      ? `Inbound UTILTS ${policy.code} väntar på godkänt strukturunderlag utan mätvärdes- eller faktureringsskrivningar.`
      : hasS02Warning
      ? transactionWarning ?? 'Granska berörda S02-transaktioner omgående. Ursprunglig tidsfrist gäller.'
      : `Inbound UTILTS ${policy.code} hanterades som ${outcome.kind} via canonical side-effect policy.`,
    payload: {
      ...reviewIndices,
      ...(productReview ? { productReview } : {}),
      canonicalPolicy: {
        profileKey: policy.profileKey,
        guideRevision: policy.guide.guideRevision,
        dataScope: policy.semantics.dataScope,
      },
      businessOutcome: outcome,
      createdAckMessageIds: ackIds,
      transactionPersistenceResults: persisted.persistenceResults,
      billingUnderlayCreated: false,
      meteringValuesCreated: false,
    },
  })

  return withUtiltsFinalDecision({
    message: updated,
    matchedDataRequest: null,
    ackIds,
    internalReviewRequired,
    ...(reviewReason ? { manualReviewReason: reviewReason } : {}),
    outboundRequestId: null,
    ingestedMeterValueId: null,
    ingestedMeterValueIds: [],
    billingUnderlayId: null,
  }, finalDecision, { companyId: params.message.company_id, messageId: params.message.id })
}

type InboundUtiltsResult = UtiltsProcessResult & { manualReviewReason?: 'E16' | 'E33' | 'E31_BPI' | 'S02_SWITCH_DATE' | ReceivedProductReason }

// U pp.53,121 and E16. Only a physical, disallowed UNB/0026 qualifies for
// this warning. Without a selected policy and an original rule-pack receipt
// we cannot authorize business ACKs or substitute a different process code.
function unresolvedE31Process(message: EdielMessageRow, decision: CanonicalRuntimeDecision) {
  if (message.direction !== 'inbound' || !message.raw_payload || decision.policy !== null ||
      decision.syntaxDecision !== 'accepted' || decision.applicationDecision !== 'manual_review' ||
      decision.functionalDecision !== 'not_applicable') return false
  const source = parseCanonicalMessageRow(message)
  const app = source.applicationReference
  if (source.family !== 'UTILTS' || source.messageCode !== 'E31' || !app ||
      decision.canonical.family !== source.family || decision.canonical.messageCode !== source.messageCode ||
      decision.canonical.applicationReference !== app || decision.canonical.direction !== source.direction ||
      decision.canonical.rawSegments.length !== source.rawSegments.length ||
      !source.rawSegments.every((segment, i) => segment === decision.canonical.rawSegments[i])) return false
  return decision.issues.some(issue => issue.code === 'CANONICAL_POLICY_RESOLUTION_FAILED' &&
    issue.description === 'utilts_application_reference_not_allowed:E31:' + app.toUpperCase())
}

/**
 * Sole public supplier-side inbound UTILTS dispatcher.
 * Actual E30/E66 metering data keeps the characterized ingestion path. Every
 * other known canonical outcome is processed explicitly without billing/meter
 * side effects; there is no ignored fallback.
 */
export async function processInboundUtiltsMessageByCanonicalPolicy(params: {
  actorUserId: string
  edielMessageId: string
  testCaseCode?: string | null
  canonicalPolicy?: CanonicalEdielPolicy | null
  canonicalDecision?: CanonicalRuntimeDecision | null
  polledE66RequestScope?: PolledE66RequestScope
  expectedS07Source?: Pick<EdielMessageRow, 'id' | 'company_id' | 'environment' | 'raw_payload'>
}): Promise<InboundUtiltsResult> {
  const actorUserId = ensureActorUserId(params.actorUserId)
  const message = await getEdielMessageById(params.edielMessageId)
  if (!message) throw new Error('Ediel-meddelande hittades inte')
  if (message.message_family !== 'UTILTS') throw new Error(`Meddelande ${message.id} är inte UTILTS.`)

  if(!message.company_id) throw new Error('UTILTS-meddelandet saknar tenantkoppling.')
  const expected = params.expectedS07Source
  if (expected && (message.message_code !== 'S07' || message.direction !== 'inbound' ||
    message.id !== expected.id || message.company_id !== expected.company_id ||
    message.environment !== expected.environment || message.raw_payload !== expected.raw_payload)) {
    throw new Error(`utilts_inbound_policy_context_mismatch:${message.id}`)
  }
  await assertEdielTenantActor({companyId:message.company_id,actorUserId,permission:'metering.write'})

  // Steg 8 (PR-E): a decision resolved here defers its UTILTS runtime; the actual
  // metering or the non-billing path evaluates once and finalizes it in this
  // invocation. A retained decision from the caller's own invocation is used as given.
  // A decision without a policy carries no issuer binding. Verify against
  // the authorized row, even when the caller supplied identical segments.
  const retained = params.canonicalDecision
  const verifyProcess = message.message_code === 'E31' && !params.canonicalPolicy
    && (!retained || unresolvedE31Process(message, retained))
  const candidate = verifyProcess
    ? await resolveCanonicalRuntimeDecisionWithRegistry(message, {}, { deferInitialUtiltsRuntime: true })
    : retained
  if (verifyProcess && candidate && unresolvedE31Process(message, candidate)) {
    await createEdielMessageEvent({
      actorUserId, edielMessageId: message.id, eventType: 'validated', eventStatus: 'warning',
      message: 'E31 saknar tillåten processkod i fält 311. Kontrollera original och kvittensfrist manuellt.',
      payload: { reason: 'E31_BPI', field: '311', reviewRequired: true, sideEffectsApplied: false },
    })
    return { message, matchedDataRequest: null, ackIds: [], internalReviewRequired: true, manualReviewReason: 'E31_BPI',
      outboundRequestId: null, ingestedMeterValueId: null, ingestedMeterValueIds: [], billingUnderlayId: null }
  }
  // S08 has no rules after 14 April 2026. The original is kept and a person sees it.
  if (message.message_code === 'S08' && message.direction === 'inbound' && !params.canonicalPolicy
    && !(retained ?? await resolveCanonicalRuntimeDecisionWithRegistry(message, {}, { deferInitialUtiltsRuntime: true })).policy) {
    await createEdielMessageEvent({
      actorUserId, edielMessageId: message.id, eventType: 'validated', eventStatus: 'warning',
      eventCompanyId: message.company_id, onceKey: 'S08_RETIRED', message: receivedProductText.S08_RETIRED,
      payload: { reason: 'S08_RETIRED', reviewRequired: true, sideEffectsApplied: false },
    })
    return { message, matchedDataRequest: null, ackIds: [], internalReviewRequired: true, manualReviewReason: 'S08_RETIRED',
      outboundRequestId: null, ingestedMeterValueId: null, ingestedMeterValueIds: [], billingUnderlayId: null }
  }
  if (verifyProcess && retained) throw new Error('utilts_initial_canonical_owner_context_mismatch')
  const initialDecision=await initialCanonicalUtiltsDecision(message,candidate,params.canonicalPolicy,{deferRuntime:true})
  if (await holdCanonicalEvidenceGateBlocked({actorUserId,message,initialDecision})) {
    return {message,matchedDataRequest:null,ackIds:[],internalReviewRequired:true,outboundRequestId:null,ingestedMeterValueId:null,ingestedMeterValueIds:[],billingUnderlayId:null}
  }
  const policy = resolveInboundPolicy(message, initialDecision.policy)
  const outcome = resolveUtiltsInboundBusinessOutcome(policy)

  if (outcome.kind === 'actual_metering_values') {
    if (!outcome.allowMeteringValueIngest || !outcome.allowBillingConsumption) {
      throw new Error(`utilts_actual_metering_side_effect_policy_invalid:${policy.code}`)
    }
    return processActualMeteringUtiltsMessage({
      actorUserId,
      edielMessageId: params.edielMessageId,
      testCaseCode: params.testCaseCode ?? null,
      canonicalPolicy: policy,
      canonicalDecision: initialDecision,
      polledE66RequestScope: params.polledE66RequestScope,
    })
  }

  return processExplicitNonBillingOutcome({
    actorUserId,
    message,
    testCaseCode: params.testCaseCode ?? null,
    canonicalPolicy: policy,
    canonicalDecision: initialDecision,
  })
}
