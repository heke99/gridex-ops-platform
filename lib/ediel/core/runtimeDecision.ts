import {decideZ04DReferences} from '@/lib/ediel/prodat/receivedZ04DReferenceLookup'
import type {EdielRulebookIssue} from '@/lib/ediel/rulebook/rulebook'
import { receivedAreaAnswerIssues } from '@/lib/ediel/lastResort/receivedArea'
import { receivedOwnFactIssues } from '@/lib/ediel/prodat/receivedOwnFacts'
import { receivedSenderTransportIssues, SENDER_TRANSPORT_MANDATE_MISSING, SENDER_TRANSPORT_UNDECIDED, type SenderTransportIssue } from '@/lib/ediel/prodat/receivedSenderTransport'
type AreaIssues = Awaited<ReturnType<typeof receivedAreaAnswerIssues>>
import { E66_SG11_TIMESTAMP_REVIEW } from '@/lib/ediel/utilts/e66ObservationTimestampDiagnostic'
import {fetchReceivedZ02EndUserAddressContext,type ReceivedZ02EndUserAddressContext} from '@/lib/ediel/prodat/receivedZ02EndUserAddressContext'
import {prodatSequenceRejection,prodatUnidentifiedRejection,prodatWholeMessageRejection} from '@/lib/ediel/prodat/prodatAckMessageFunction'
import {resolveReceivedZ05RejectedIdentityRuntime} from '@/lib/ediel/prodat/receivedZ05RejectedIdentityRuntime'
import {hasReceivedZ05RejectedIdentityRejection} from '@/lib/ediel/prodat/receivedZ05RejectedIdentityRejection'
import {loadReceivedZ04HAddressContext,type ReceivedZ04HAddressContext} from '@/lib/ediel/core/receivedZ04HAddressAvailability'
import {observeReceivedZ04HStructuralFields,loadReceivedZ04HStructuralFieldRejection,readReceivedZ04HStructuralFieldWitness,ownReceivedZ04HStructuralFieldRejection} from '@/lib/ediel/prodat/receivedZ04HStructuralFieldRejection'
import {isStoredWithSubtypeProblem,observeReceivedProdatHeaderRejection,loadReceivedProdatHeaderRejection,readReceivedProdatHeaderRejectionErrors,ownReceivedProdatHeaderRejection} from '@/lib/ediel/prodat/receivedProdatHeaderRejection'
import {observeReceivedZ04HRequiredFields,loadReceivedZ04HRequiredFieldRejection,readReceivedZ04HRequiredFieldWitness,ownReceivedZ04HRequiredFieldRejection} from '@/lib/ediel/prodat/receivedZ04HRequiredFieldRejection'
import {loadProdatOwnSourceReadingContext,type ProdatOwnSourceReadingContext} from './prodatOwnSourceRegisterReadingDeclarations'
import {loadProdatZ10OwnSourceReadingContext,type ProdatZ10OwnSourceReadingContext} from './prodatZ10OwnSourceRegisterReadingDeclarations'
import {observeReceivedZ04HRegister,validateReceivedZ04HRegisterStructure,loadReceivedZ04HRegisterRejection,readReceivedZ04HRegisterWitness,ownReceivedZ04HRegisterRejection} from '@/lib/ediel/prodat/receivedZ04HRegisterRejection'
import type {RegelUtfall} from '@/lib/ediel/prodat/mottagning/registerregler'
import {z05hFaltfelBedomning} from '@/lib/ediel/prodat/z05hFaltfelMatning'
import {loadReceivedZ14ReportingContext,receivedZ14ReportingContextForMessage,heldReceivedZ14ReportingContextForMessage,type ReceivedZ14ReportingContext} from '@/lib/ediel/prodat/receivedZ14ReportingContext'
import {readPeriodicReasonAuthority,type PeriodicReasonAuthority} from '@/lib/ediel/utilts/periodicReasonAuthority'
import {loadReceivedZ04RequiredStartRejection,readReceivedZ04RequiredStartWitness,ownReceivedZ04RequiredStartRejection} from '@/lib/ediel/prodat/receivedZ04RequiredStartRejection'
import {bindReceivedProdatSourceFunction,type ReceivedProdatSourceFunctionValidation,ownProdatSourceFunctionAccepted} from '@/lib/ediel/prodat/prodatSourceFunctionValidation'
import type {DeathStatusValidationContext} from '@/lib/ediel/prodat/prodatDeathStatusAuthority'
import {bindReceivedProdatApplicationObjects,type ProdatApplicationObjectValidation,type ReceivedProdatApplicationObjectValidation} from '@/lib/ediel/prodat/prodatApplicationObjectValidation'
import {buildReceivedProdatResponseValidation,type ReceivedProdatResponseValidation} from './receivedProdatResponseValidation'
import {buildReceivedUtiltsFunctionalValidation,type ReceivedUtiltsFunctionalValidation} from './receivedUtiltsFunctionalValidation'
import {buildReceivedUtiltsHeaderValidation,type ReceivedUtiltsHeaderValidation} from './receivedUtiltsHeaderValidation'
import {buildReceivedUtiltsTransactionValidation,type ReceivedUtiltsTransactionValidation} from './receivedUtiltsTransactionValidation'
import {readSourceBoundAckRulePackEvidence,sourceBoundAckCanonicalPolicy} from './ackSourceRulePackEvidence'
import {validateCanonicalAckGuide} from '@/lib/ediel/rulebook/ackGuidePolicy'
import { classifyEdielFailure,EdielExecutionFailure } from '@/lib/ediel/core/failureDisposition'
import type {ProdatIgnoredField} from '@/lib/ediel/rulebook/fieldMatrix'
import type {ProdatRegisterValidationEvidence} from '@/lib/ediel/prodat/prodatRegisterValidationEvidence'
import type {ProdatAperakText} from '@/lib/ediel/prodat/prodatAperakText'
import {projectProdatDiagnostics,isQualifiedProdatApplicationError,rejectsWholeProdat} from '@/lib/ediel/prodat/prodatDiagnosticProjection'
import {prodatFieldDiagnostic} from '@/lib/ediel/prodat/prodatFieldDiagnostic'
import {observeAssignedProdatHeaderNegativeField} from '@/lib/inbound-mail/prodatAssignedHeaderRejectionIntake'
import {prodatHeaderFieldRejection} from '@/lib/ediel/prodat/prodatHeaderDateRejection'
import {evaluateProdatTransactionReason} from '@/lib/ediel/prodat/prodatTransactionReason'
import {tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import type {ProdatDiagnostic, ProdatProcessingDisposition} from '@/lib/ediel/prodat/prodatFieldDiagnostic'
// lib/ediel/core/runtimeDecision.ts

import type { EdielMessageRow } from '@/lib/ediel/types'
import { validateEdifactSyntax, type EdielSyntaxIssue } from '@/lib/ediel/core/syntaxValidator'
import { withActiveInboundServiceRejections, type INBOUND_SERVICE_CHECK_MODES } from '@/lib/ediel/core/inboundServiceChecks'
import { inboundServiceModesForSource } from '@/lib/ediel/core/savedSyntaxDecision'
import {
  buildCanonicalParsedPayload,
  parseCanonicalMessageRow,
  type CanonicalEdielMessage,
} from '@/lib/ediel/core/canonicalMessage'
import { runUtiltsRuntimeForMessage,takeUtiltsRuntimeOwner,type UtiltsRuntimeResult } from '@/lib/ediel/utiltsEngine'
import {readUtiltsIssuerIdentityAuthority,type UtiltsIssuerIdentityAuthority} from '@/lib/ediel/utilts/issuerIdentityAuthority'
import {evidenceHash,isEvidenceUuid} from '@/lib/ediel/utilts/durableSourceDiscovery'
import {parseSourceReceiptInstant} from '@/lib/ediel/utilts/receivedSourceInventory'
import {assertEdielTenantActor} from '@/lib/ediel/services/authorization'
import type { EdielAperakApplicationError } from '@/lib/ediel/ack'
import { canonicalAckRuleForFamilyCode } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import type { CanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { resolveCanonicalMessagePolicy,type EdielMessageTimeOptions } from '@/lib/ediel/core/messagePolicy'
import {readSourceQualifiedProdatBilateralCapability} from './prodatBilateralSourceCapability'
import { validateCanonicalPolicyFields,observeReceivedZ04RequiredStart,validateReceivedZ04RequiredStartStructure } from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator'
import { resolveCanonicalRulePack } from '@/lib/ediel/rulebook/canonicalRulePackRegistry'
import { forhamtaUtiltsBilateraltAvtal } from '@/lib/ediel/utilts/bilateralaAvtal'
import {
  resolveUtiltsInboundBusinessOutcome,
  type UtiltsInboundBusinessOutcome,
} from '@/lib/ediel/utilts/inboundBusinessOutcome'

export type CanonicalDecisionState = 'accepted' | 'rejected' | 'not_applicable' | 'manual_review'

export type CanonicalResponsePlanItem = {
  family: 'CONTRL' | 'APERAK' | 'UTILTS_ERR'
  outcome?: 'positive' | 'negative' | null
  bgm?: string | null
  erc?: string | null
  ftx?: string | null
  reason: string
  applicationErrors?: EdielAperakApplicationError[]
  utiltsHeaderRejected?: boolean
}

export type CanonicalDecisionIssue = {
  layer: 'syntax' | 'envelope' | 'application' | 'functional' | 'dedupe' | 'route' | 'parser'
  severity: 'info' | 'warning' | 'error'
  code: string
  title: string
  description: string
  source?: string | null
  prodatDiagnostic?: ProdatDiagnostic
  prodatAperakText?: ProdatAperakText
  originalSeverity?: 'error' | 'warning'
}

export type ProdatRegelMatning = { readonly bedomda: readonly string[]; readonly underkanda: readonly { readonly ruleId: string; readonly vidFel: string }[] }

export type CanonicalRuntimeDecision = {
  utiltsFunctionalValidation?: ReceivedUtiltsFunctionalValidation
  utiltsHeaderValidation?: ReceivedUtiltsHeaderValidation
  utiltsTransactionValidation?: ReceivedUtiltsTransactionValidation
  prodatIgnoredFields?: ProdatIgnoredField[]
  prodatSourceFunctionValidation?:ReceivedProdatSourceFunctionValidation
  prodatApplicationValidation?: ProdatApplicationObjectValidation
  prodatRegisterValidation?: ProdatRegisterValidationEvidence
  prodatProcessingDisposition?: ProdatProcessingDisposition
  /** Registrets PRODAT-regler i läget logg: bedömda och underkända. Sparas per bolag, styr inte kvittensen.
   * Icke-uppräkningsbar: ingår inte i beslutets JSON eller digest. */
  readonly prodatRegelMatning?: ProdatRegelMatning
  canonical: CanonicalEdielMessage
  policy: CanonicalEdielPolicy | null
  utiltsBusinessOutcome: UtiltsInboundBusinessOutcome | null
  syntaxDecision: CanonicalDecisionState
  applicationDecision: CanonicalDecisionState
  functionalDecision: CanonicalDecisionState
  responsePlan: CanonicalResponsePlanItem[]
  issues: CanonicalDecisionIssue[]
  sourceRules: string[]
  decisionTrace: string[]
  parsedPayload: Record<string, unknown>
  validationReport: Record<string, unknown>
}

function issue(input: CanonicalDecisionIssue): CanonicalDecisionIssue {
  return input
}

function syntaxIssueToCanonical(item: EdielSyntaxIssue): CanonicalDecisionIssue {
  return issue({
    layer: 'syntax',
    severity: item.severity,
    code: item.code,
    title: item.title,
    description: item.description,
    source: 'validateEdifactSyntax',
  })
}

function textIssue(value: string): CanonicalDecisionIssue {
  return issue({
    layer: 'parser',
    severity: 'warning',
    code: 'PARSER_WARNING',
    title: 'Parser-varning',
    description: value,
    source: 'canonicalMessage',
  })
}

function technicalResponsePlan(params: {
  message: EdielMessageRow
  canonical: CanonicalEdielMessage
  syntaxAccepted: boolean
  syntaxIssueText: string | null
}): CanonicalResponsePlanItem[] {
  if (params.message.direction !== 'inbound' || params.message.message_standard !== 'edifact') return []
  try {
    const ack = canonicalAckRuleForFamilyCode({ family: String(params.canonical.family), code: params.canonical.messageCode })
    if (ack.technicalAck !== 'CONTRL') return []
    return [{
      family: 'CONTRL',
      outcome: params.syntaxAccepted ? 'positive' : 'negative',
      reason: params.syntaxAccepted
        ? 'Inbound EDIFACT är syntaxmässigt accepterat enligt canonical ACK authority.'
        : params.syntaxIssueText ?? 'Inbound EDIFACT har syntaxfel och ska få negativ CONTRL.',
    }]
  } catch {
    return []
  }
}

function addNegativeAperakIfAllowed(params: {
  family: string
  code: string | null
  responsePlan: CanonicalResponsePlanItem[]
  reason: string
  applicationErrors?: EdielAperakApplicationError[]
}) {
  try {
    const ack = canonicalAckRuleForFamilyCode({ family: params.family, code: params.code })
    if (ack.negativeApplicationResponse !== 'APERAK' && ack.negativeApplicationResponse !== 'APERAK_OR_UTILTS_ERR') return
    if (params.responsePlan.some((item) => item.family === 'APERAK' && item.outcome === 'negative')) return
    params.responsePlan.push({
      family: 'APERAK',
      outcome: 'negative',
      erc: params.applicationErrors?.[0]?.ercCode ?? '42',
      ftx: params.applicationErrors?.[0]?.text ?? params.reason.slice(0, 70),
      reason: params.reason,
      applicationErrors: params.applicationErrors,
    })
  } catch {
    // Unsupported family remains fail-closed in the decision state; no ACK is fabricated.
  }
}

/** Utfallen för registrets fältregler i läget logg (pass och fail); övriga lägen och ej tillämpliga utelämnas. */
function prodatLoggRegelMatning(utfall: readonly RegelUtfall[]): ProdatRegelMatning {
  const logg = utfall.filter(u => u.period.lage === 'logg' && (u.utfall.status === 'pass' || u.utfall.status === 'fail'))
  return { bedomda: [...new Set(logg.map(u => u.ruleId))],
    underkanda: logg.filter(u => u.utfall.status === 'fail').map(u => ({ ruleId: u.ruleId, vidFel: [u.vidFel.typ, u.vidFel.kod].filter(Boolean).join(' ') })) }
}

function applyProdatPolicyDecision(params: {
  areaIssues?: AreaIssues
  senderIssues?: readonly SenderTransportIssue[]
  sourceMessage:EdielMessageRow
  receivedZ04DReferenceIssues?: readonly EdielRulebookIssue[]
  receivedZ02EndUserAddressContext?:ReceivedZ02EndUserAddressContext
  rawPayload?:string|null
  receivedReportingContext?:ReceivedZ14ReportingContext
  sourceFunctionContext?:DeathStatusValidationContext
  policy: CanonicalEdielPolicy
  canonical: CanonicalEdielMessage
  responsePlan: CanonicalResponsePlanItem[]
  issues: CanonicalDecisionIssue[]
  sourceRules: string[]
  decisionTrace: string[]
  regelMatning?: { value?: ProdatRegelMatning }
}): { applicationDecision: CanonicalDecisionState; functionalDecision: CanonicalDecisionState; prodatProcessingDisposition: ProdatProcessingDisposition; prodatSourceFunctionValidation?:ReceivedProdatSourceFunctionValidation; prodatApplicationValidation?:ProdatApplicationObjectValidation; prodatRegisterValidation?: ProdatRegisterValidationEvidence; prodatIgnoredFields: ProdatIgnoredField[] } {
  let prodatSourceFunctionValidation:ReceivedProdatSourceFunctionValidation|undefined
  let prodatApplicationValidation:ProdatApplicationObjectValidation|undefined
  let prodatRegisterValidation: ProdatRegisterValidationEvidence | undefined
  const prodatIgnoredFields: ProdatIgnoredField[] = [], ignored = new Set<string>()
  const fieldIssues = validateCanonicalPolicyFields({
    areaIssues: params.areaIssues,
    senderIssues: params.senderIssues,
    sourceMessage:params.sourceMessage,
    receivedZ04DReferenceIssues:params.receivedZ04DReferenceIssues,
    receivedZ02EndUserAddressContext:params.receivedZ02EndUserAddressContext,
    policy: params.policy,
    rawPayload:params.rawPayload,
    rawSegments: params.canonical.rawSegments,
    una: params.canonical.una,
    scope: 'all',
    onRegisterValidation: evidence => { prodatRegisterValidation = evidence },
    sourceFunctionContext:params.sourceFunctionContext,
    receivedReportingContext:params.receivedReportingContext,
    onSourceFunctionObjects: evidence => {prodatSourceFunctionValidation=evidence},
    onApplicationObjects: evidence => { prodatApplicationValidation = evidence },
    onIgnoredField: field => { const key = JSON.stringify(field); if (!ignored.has(key)) { ignored.add(key); prodatIgnoredFields.push(field) } },
    // Registrets fältregler: läget aktiv verkar redan som issues ovan; läget logg mäts här och styr inte kvittensen.
    onRegelutfall: utfall => { if (params.regelMatning) params.regelMatning.value = prodatLoggRegelMatning(utfall) },
  })
  params.sourceRules.push('CANONICAL_EDIEL_POLICY', 'PRODAT_26A_POLICY_FIELD_VALIDATOR', 'PRODAT_DEPENDENT_CONDITION_ENGINE')
  params.decisionTrace.push(`PRODAT ${params.policy.code}${params.policy.subtype ?? ''} validerades mot en canonical policy med ${params.policy.prodatDependentConditions.length} D-villkor.`)

  const projected = projectProdatDiagnostics(fieldIssues)
  const receivedReportingHeld=fieldIssues.filter(item=>item.code==='PRODAT_RECEIVED_REPORTING_SOURCE_UNQUALIFIED')
  const sourceFunctionHeld=prodatSourceFunctionValidation?.objects.some(object=>object.functionalDecision==='held')===true
  const prodatProcessingDisposition:ProdatProcessingDisposition=sourceFunctionHeld||receivedReportingHeld.length?{kind:'internal_review',reasons:[...projected.disposition.reasons,...(sourceFunctionHeld?[{code:'CUSTOMER_LIFE_EVENT_SOURCE_SCOPE_UNQUALIFIED',sourceRule:'PRODAT26A:P71/112/119/122',reason:'An independently classified own source-function scope is held; other qualified own scopes remain separate.'}]:[]),...receivedReportingHeld.map(item=>({code:item.code,sourceRule:'PRODAT26A:P17/21/74/119',reason:item.description}))]}:projected.disposition
  for (const item of projected.observations) {
    params.issues.push(issue({
      layer: item.code.includes('APPLICATION_REFERENCE') ? 'route' : 'application',
      severity: item.severity,
      code: item.code,
      title: item.title,
      description: item.description,
      source: 'validateCanonicalPolicyFields',
      prodatDiagnostic: item.prodatDiagnostic,
      prodatAperakText:item.prodatAperakText,
      originalSeverity: item.originalSeverity,
    }))
  }

  const applicationErrors = projected.applicationErrors
  if (applicationErrors.length) {
    addNegativeAperakIfAllowed({
      family: params.policy.family,
      code: params.policy.code,
      responsePlan: params.responsePlan,
      reason: 'PRODAT innehåller ett blockerande canonical policy-/fältfel.',
      applicationErrors,
    })
    // A message that is rejected as a whole has no function to assess. The effects in the database require 'accepted'.
    const whole = applicationErrors.some(error => rejectsWholeProdat(error.prodatFieldDiagnostic))
    return { applicationDecision: 'rejected', functionalDecision: whole ? 'not_applicable' : prodatProcessingDisposition.kind === 'internal_review' ? 'manual_review' : 'accepted', prodatProcessingDisposition, prodatSourceFunctionValidation, prodatApplicationValidation, prodatRegisterValidation, prodatIgnoredFields }
  }

  if (projected.disposition.kind === 'internal_review'||receivedReportingHeld.length) return {applicationDecision:projected.hasNationalError?'rejected':'manual_review',functionalDecision:projected.hasNationalError?'manual_review':'not_applicable',prodatProcessingDisposition,prodatSourceFunctionValidation,prodatApplicationValidation,prodatRegisterValidation,prodatIgnoredFields}

  if (params.policy.ackRule.applicationAck === 'APERAK') {
    params.responsePlan.push({
      family: 'APERAK',
      outcome: 'positive',
      erc: '100',
      ftx: 'OK',
      reason: 'PRODAT är accepterad enligt canonical policy och positiv APERAK krävs.',
    })
  }

  return { applicationDecision: 'accepted', functionalDecision: sourceFunctionHeld?'manual_review':'accepted', prodatProcessingDisposition, prodatSourceFunctionValidation, prodatApplicationValidation, prodatRegisterValidation, prodatIgnoredFields }
}

function resolveUtiltsDecision(params: {
  runtime?:UtiltsRuntimeResult
  issuerIdentityAuthority?:UtiltsIssuerIdentityAuthority;periodicReasonAuthority?:PeriodicReasonAuthority
  message: EdielMessageRow
  policy: CanonicalEdielPolicy
  responsePlan: CanonicalResponsePlanItem[]
  issues: CanonicalDecisionIssue[]
  sourceRules: string[]
  decisionTrace: string[]
}): {
  applicationDecision: CanonicalDecisionState
  functionalDecision: CanonicalDecisionState
  businessOutcome: UtiltsInboundBusinessOutcome
  utiltsFunctionalValidation?: ReceivedUtiltsFunctionalValidation
  utiltsHeaderValidation?: ReceivedUtiltsHeaderValidation
  utiltsTransactionValidation?: ReceivedUtiltsTransactionValidation
} {
  const runtime = params.runtime ?? runUtiltsRuntimeForMessage(params.message, { canonicalPolicy: params.policy,issuerIdentityAuthority:params.issuerIdentityAuthority,periodicReasonAuthority:params.periodicReasonAuthority })
  const utiltsTransactionValidation=buildReceivedUtiltsTransactionValidation({source:params.message,transactions:runtime.transactionDispositions}) ?? undefined
  const utiltsHeaderValidation=buildReceivedUtiltsHeaderValidation({source:params.message,headerRejection:runtime.ackPlan.utiltsHeaderRejection}) ?? undefined
  const utiltsFunctionalValidation=buildReceivedUtiltsFunctionalValidation({source:params.message,runtime}) ?? undefined
  const businessOutcome = resolveUtiltsInboundBusinessOutcome(params.policy)
  params.sourceRules.push('CANONICAL_EDIEL_POLICY', `UTILTS_RUNTIME_${runtime.validation.classification.toUpperCase()}`, `UTILTS_BUSINESS_OUTCOME_${businessOutcome.kind.toUpperCase()}`)
  params.decisionTrace.push(`UTILTS ${params.policy.code} klassades som ${businessOutcome.kind}; runtime=${runtime.validation.classification}.`)

  if (!businessOutcome.allowIndividualCustomerLink && (params.message.customer_id || params.message.site_id || params.message.metering_point_id)) {
    params.issues.push(issue({
      layer: 'application',
      severity: 'error',
      code: 'UTILTS_INDIVIDUAL_LINK_FORBIDDEN',
      title: 'UTILTS får inte kopplas till individuell kund',
      description: `${params.policy.code} har canonical scope ${params.policy.semantics.dataScope} och får inte appliceras på customer/site/metering_point.`,
      source: 'resolveUtiltsInboundBusinessOutcome',
    }))
    addNegativeAperakIfAllowed({
      family: params.policy.family,
      code: params.policy.code,
      responsePlan: params.responsePlan,
      reason: `${params.policy.code} har fel business scope för individuell kundkoppling.`,
    })
    return { applicationDecision: 'rejected', functionalDecision: 'accepted', businessOutcome, utiltsFunctionalValidation, utiltsHeaderValidation, utiltsTransactionValidation }
  }

  for (const utiltsIssue of runtime.validation.issues) {
    params.issues.push(issue({
      layer: utiltsIssue.kind === 'functional' ? 'functional' : utiltsIssue.kind === 'syntax' ? 'syntax' : 'application',
      severity: utiltsIssue.severity,
      code: utiltsIssue.code,
      title: utiltsIssue.title,
      description: utiltsIssue.description,
      source: 'runUtiltsRuntimeForMessage',
    }))
  }

  if (runtime.validation.classification === 'syntax_rejected') {
    return { applicationDecision: 'not_applicable', functionalDecision: 'not_applicable', businessOutcome, utiltsFunctionalValidation, utiltsHeaderValidation, utiltsTransactionValidation }
  }

  if ('aperakSourceTextUnavailable' in runtime.ackPlan && runtime.ackPlan.aperakSourceTextUnavailable === true) {
    params.decisionTrace.push('Nationellt negativt UTILTS-utfall kvarstår; APERAK hålls eftersom eget feldata inte kan återges källbelagt.')
    return {applicationDecision:'rejected',functionalDecision:'not_applicable',businessOutcome,utiltsFunctionalValidation,utiltsHeaderValidation,utiltsTransactionValidation}
  }

  if (runtime.ackPlan.shouldSendUtiltsErr) {
    params.responsePlan.push({
      family: 'UTILTS_ERR',
      outcome: 'negative',
      reason: runtime.ackPlan.reason || 'UTILTS process-/funktionsfel ska besvaras med UTILTS_ERR.',
    })
    return { applicationDecision: 'not_applicable', functionalDecision: 'rejected', businessOutcome, utiltsFunctionalValidation, utiltsHeaderValidation, utiltsTransactionValidation }
  }

  if (runtime.ackPlan.shouldSendAperak && runtime.ackPlan.aperakOutcome === 'negative') {
    params.responsePlan.push({
      family: 'APERAK',
      outcome: 'negative',
      bgm: '313',
      erc: runtime.ackPlan.aperakApplicationErrors[0]?.ercCode ?? '41',
      ftx: runtime.ackPlan.aperakApplicationErrors[0]?.text ?? runtime.ackPlan.reason,
      reason: runtime.ackPlan.reason || 'UTILTS anvisnings-/applikationsfel ska besvaras med negativ APERAK.',
      utiltsHeaderRejected: Boolean(runtime.ackPlan.utiltsHeaderRejection),
      applicationErrors: (runtime.ackPlan.utiltsHeaderRejection?.applicationErrors ?? runtime.ackPlan.aperakApplicationErrors).map((item) => ({
        ercCode: item.ercCode,
        fieldCode: item.fieldCode ?? null,
        text: item.text,
        referenceQualifier: item.referenceQualifier ?? null,
        referenceNumber: item.referenceNumber ?? null,
        lineItemReference: item.lineItemReference ?? null,
      })),
    })
    return { applicationDecision: 'rejected', functionalDecision: 'accepted', businessOutcome, utiltsFunctionalValidation, utiltsHeaderValidation, utiltsTransactionValidation }
  }

  if (runtime.validation.classification === 'internal_review') {
    const formatReview = runtime.validation.issues.some(issue => issue.code === E66_SG11_TIMESTAMP_REVIEW)
    params.decisionTrace.push(formatReview ? runtime.ackPlan.reason :
      'Egna UTILTS-transaktioner hålls för lokal granskning; saknad identitetsauktoritet ger varken positiv kvittens eller nationell felkod.')
    return {applicationDecision:'manual_review',functionalDecision:'manual_review',businessOutcome,utiltsFunctionalValidation,utiltsHeaderValidation,utiltsTransactionValidation}
  }

  if (runtime.ackPlan.shouldSendAperak && runtime.ackPlan.aperakOutcome === 'positive') {
    params.responsePlan.push({
      family: 'APERAK',
      outcome: 'positive',
      bgm: '312',
      erc: '100',
      ftx: 'OK',
      reason: 'UTILTS är korrekt och ska få positiv APERAK när canonical policy/runtime kräver det.',
    })
  }

  return { applicationDecision: 'accepted', functionalDecision: 'accepted', businessOutcome, utiltsFunctionalValidation, utiltsHeaderValidation, utiltsTransactionValidation }
}

function canonicalPolicyProjection(policy: CanonicalEdielPolicy | null) {
  return policy ? {
      family: policy.family,
      code: policy.code,
      subtype: policy.subtype,
      referenceDate: policy.referenceDate,
      timeAnchors: policy.timeAnchors ?? null,
      profileKey: policy.profileKey,
      guide: policy.guide,
      applicationReference: policy.applicationReference,
      ackRule: policy.ackRule,
      semantics: policy.semantics,
      prodatDependentConditions: policy.prodatDependentConditions,
      sourceTrace: policy.sourceTrace,
  } : null
}

function buildResult(params: {
  utiltsFunctionalValidation?: ReceivedUtiltsFunctionalValidation
  utiltsHeaderValidation?: ReceivedUtiltsHeaderValidation
  utiltsTransactionValidation?: ReceivedUtiltsTransactionValidation
  prodatIgnoredFields?: ProdatIgnoredField[]
  prodatSourceFunctionValidation?:ReceivedProdatSourceFunctionValidation
  prodatApplicationValidation?: ProdatApplicationObjectValidation
  prodatRegisterValidation?: ProdatRegisterValidationEvidence
  prodatProcessingDisposition?: ProdatProcessingDisposition
  prodatRegelMatning?: ProdatRegelMatning
  canonical: CanonicalEdielMessage
  policy: CanonicalEdielPolicy | null
  utiltsBusinessOutcome: UtiltsInboundBusinessOutcome | null
  syntaxDecision: CanonicalDecisionState
  applicationDecision: CanonicalDecisionState
  functionalDecision: CanonicalDecisionState
  responsePlan: CanonicalResponsePlanItem[]
  issues: CanonicalDecisionIssue[]
  sourceRules: string[]
  decisionTrace: string[]
  syntax: unknown
}): CanonicalRuntimeDecision {
  const parsedPayload = {...buildCanonicalParsedPayload(params.canonical), ...(params.prodatIgnoredFields ? {prodatIgnoredFields:params.prodatIgnoredFields} : {}), ...(params.prodatProcessingDisposition ? {prodatProcessingDisposition:params.prodatProcessingDisposition} : {})}
  const validationReport = {
    canonicalRuntimeVersion: '3.0-policy',
    ...(params.prodatProcessingDisposition ? {prodatProcessingDisposition:params.prodatProcessingDisposition} : {}),
    ...(params.prodatIgnoredFields ? {prodatIgnoredFields:params.prodatIgnoredFields} : {}),
    syntaxDecision: params.syntaxDecision,
    applicationDecision: params.applicationDecision,
    functionalDecision: params.functionalDecision,
    responsePlan: params.responsePlan,
    issues: params.issues,
    sourceRules: params.sourceRules,
    decisionTrace: params.decisionTrace,
    syntax: params.syntax,
    canonicalPolicy: canonicalPolicyProjection(params.policy),
    utiltsBusinessOutcome: params.utiltsBusinessOutcome,
  }
  const result: CanonicalRuntimeDecision = {
    utiltsFunctionalValidation: params.utiltsFunctionalValidation,
    utiltsHeaderValidation: params.utiltsHeaderValidation,
    utiltsTransactionValidation: params.utiltsTransactionValidation,
    prodatSourceFunctionValidation:params.prodatSourceFunctionValidation,
    prodatApplicationValidation:params.prodatApplicationValidation,
    prodatRegisterValidation: params.prodatRegisterValidation,
    prodatIgnoredFields: params.prodatIgnoredFields,
    prodatProcessingDisposition: params.prodatProcessingDisposition,
    canonical: params.canonical,
    policy: params.policy,
    utiltsBusinessOutcome: params.utiltsBusinessOutcome,
    syntaxDecision: params.syntaxDecision,
    applicationDecision: params.applicationDecision,
    functionalDecision: params.functionalDecision,
    responsePlan: params.responsePlan,
    issues: params.issues,
    sourceRules: params.sourceRules,
    decisionTrace: params.decisionTrace,
    parsedPayload,
    validationReport,
  }
  // Logg-mätningen är inte en del av beslutet: icke-uppräkningsbar, så att beslutets
  // JSON, digest och persistens är oförändrade. Den följer inte med vid spridning eller kloning.
  attachProdatRegelMatning(result, params.prodatRegelMatning)
  return result
}

function attachProdatRegelMatning(result: CanonicalRuntimeDecision, matning: ProdatRegelMatning | undefined): void {
  if (matning && (matning.bedomda.length || matning.underkanda.length))
    Object.defineProperty(result, 'prodatRegelMatning', { value: matning, enumerable: false })
}

export type CanonicalRuntimeSourceFacts=EdielMessageTimeOptions&{deathStatusContext?:DeathStatusValidationContext;actorUserId?:string;receivedReportingContext?:ReceivedZ14ReportingContext}
export function resolveCanonicalRuntimeDecision(message:EdielMessageRow,facts:CanonicalRuntimeSourceFacts={}):CanonicalRuntimeDecision {
  return resolveCanonicalRuntimeDecisionCore(message,facts)
}
/** Registry admission freezes the whole guide before consuming its actual
 * issuer owner. Explicit observed time and opaque source capabilities survive
 * that selection without caller-provided success facts. */
function resolveCanonicalRuntimeDecisionCore(message:EdielMessageRow,facts:CanonicalRuntimeSourceFacts,options?:{areaIssues?:AreaIssues;senderIssues?:readonly SenderTransportIssue[];inboundServiceModes?:typeof INBOUND_SERVICE_CHECK_MODES;receivedZ04DReferenceIssues?: readonly EdielRulebookIssue[];receivedZ02EndUserAddressContext?:ReceivedZ02EndUserAddressContext;deferUtiltsRuntime?:boolean;receivedReportingContext?:ReceivedZ14ReportingContext;receivedReportingActorUserId?:string;ownSourceReadingContext?:ProdatOwnSourceReadingContext|null;ownSourceReadingActorUserId?:string;ownZ10SourceReadingContext?:ProdatZ10OwnSourceReadingContext|null;ownZ10SourceReadingActorUserId?:string;receivedZ04HAddressContext?:ReceivedZ04HAddressContext|null;receivedZ04HAddressActorUserId?:string}):CanonicalRuntimeDecision {
  const validated = message.message_standard === 'edifact'
    ? validateEdifactSyntax({ ...message, status: 'received', syntax_check_status: 'not_checked', validation_report: {}, failure_reason: null })
    : { ok: true, issues: [], declaredUntCount: null, actualMessageSegmentCount: null }
  // Steg 8: an active ombud-level service rejection (e.g. F-SG5-999) is a syntax
  // rejection here too, so the decision stops before any application or business owner.
  const syntax = message.message_standard === 'edifact' && message.direction === 'inbound'
    ? withActiveInboundServiceRejections(validated, message.raw_payload, options?.inboundServiceModes) : validated
  let canonical: CanonicalEdielMessage
  try {
    canonical = parseCanonicalMessageRow(message)
  } catch (error) {
    if (syntax.ok) throw error
    // A lexical rejection has no trustworthy physical envelope projection.
    // Retain the rejection without promoting row metadata to actors or an ACK.
    canonical = parseCanonicalMessageRow({ ...message, raw_payload: null })
  }
  const issues: CanonicalDecisionIssue[] = canonical.parserWarnings.map(textIssue)
  issues.push(...syntax.issues.map(syntaxIssueToCanonical))

  // Missing selected international source is an authority hold, not a proven
  // wire syntax error. It must precede both positive and negative CONTRL plans
  // and all application, functional, reservation and storage owners.
  if ('grammarQualification' in syntax && syntax.grammarQualification === 'unavailable') {
    return buildResult({ canonical, policy: null, utiltsBusinessOutcome: null,
      syntaxDecision: 'manual_review', applicationDecision: 'not_applicable', functionalDecision: 'not_applicable',
      responsePlan: [], issues, sourceRules: ['UNSM_SELECTED_DIRECTORY_SOURCE_REQUIRED'],
      decisionTrace: ['Fysisk selected UNSM-directory saknar kvalificerad källgrammatik; behandlingen hålls före kvittens och affärseffekter.'], syntax })
  }

  const syntaxAccepted = syntax.ok
  const syntaxIssueText = syntax.issues.map((item) => item.description).filter(Boolean).join(' | ') || null
  const responsePlan = technicalResponsePlan({ message, canonical, syntaxAccepted, syntaxIssueText })
  const sourceRules: string[] = ['CANONICAL_RUNTIME_3_0_POLICY']
  const decisionTrace: string[] = [
    `Canonical parser: ${canonical.family} ${canonical.messageCode ?? ''} (${canonical.version ?? 'utan version'}).`,
    syntaxAccepted ? 'Syntax validator: accepterad.' : `Syntax validator: avvisad (${syntaxIssueText ?? 'syntaxfel'}).`,
  ]

  if (!syntaxAccepted) {
    return buildResult({
      canonical,
      policy: null,
      utiltsBusinessOutcome: null,
      syntaxDecision: 'rejected',
      applicationDecision: 'not_applicable',
      functionalDecision: 'not_applicable',
      responsePlan,
      issues,
      sourceRules,
      decisionTrace,
      syntax,
    })
  }

  let policy: CanonicalEdielPolicy | null = null
  try {
    policy = resolveCanonicalMessagePolicy(message, canonical,{
      get admissionAt(){return facts.admissionAt},get replayAt(){return facts.replayAt},
      get prodatSourceCapability(){return facts.prodatSourceCapability},get deathStatusContext(){return facts.deathStatusContext},
      ownSourceReadingContext:options?.ownSourceReadingContext,ownSourceReadingActorUserId:options?.ownSourceReadingActorUserId,
      ownZ10SourceReadingContext:options?.ownZ10SourceReadingContext,ownZ10SourceReadingActorUserId:options?.ownZ10SourceReadingActorUserId,
      receivedZ04HAddressContext:options?.receivedZ04HAddressContext,receivedZ04HAddressActorUserId:options?.receivedZ04HAddressActorUserId,
    })
  } catch (error) {
    const description = error instanceof Error ? error.message : String(error)
    issues.push(issue({
      layer: 'application',
      severity: 'error',
      code: 'CANONICAL_POLICY_RESOLUTION_FAILED',
      title: 'Canonical Ediel-policy kunde inte avgöras',
      description,
      source: 'resolveCanonicalEdielPolicy',
    }))
    // Field 202 is required across the entire frozen P26.A code list. Resolve
    // this one physical header error before code-specific policy selection;
    // an unlisted code is invalid field content, not ERC40/100 "unimplemented".
    const sourceWire=canonical.family==='PRODAT' && message.raw_payload ? tokenizeEdifact(message.raw_payload) : null
    const reason223=sourceWire&&/^prodat_subtype_(unknown|not_allowed):/.test(description)
      ? evaluateProdatTransactionReason({rawSegments:canonical.rawSegments,una:canonical.una,code:canonical.messageCode}) : null
    if(reason223?.issues.length){
      sourceRules.push(...reason223.issues.map(finding=>finding.prodatDiagnostic!.sourceRule))
      issues.push(...reason223.observations.map(finding=>issue({layer:'application',severity:finding.severity,
        code:finding.code,title:finding.title,description:finding.description,source:'P26.A §2.6 pp64–65 / annex4 p122',
        prodatDiagnostic:finding.prodatDiagnostic,prodatAperakText:finding.prodatAperakText})))
      if(reason223.applicationErrors.length)addNegativeAperakIfAllowed({family:'PRODAT',code:canonical.messageCode,responsePlan,
        reason:'Fysisk transaktionstyp saknas eller är otillåten för meddelandets BGM.',applicationErrors:reason223.applicationErrors})
      return buildResult({canonical,policy:null,prodatProcessingDisposition:reason223.disposition,utiltsBusinessOutcome:null,
        syntaxDecision:'accepted',applicationDecision:reason223.applicationErrors.length?'rejected':'manual_review',
        functionalDecision:'not_applicable',responsePlan,issues,sourceRules,
        decisionTrace:[...decisionTrace,'Nationellt fält223 prövades från egen fysisk SG14 före undertypspolicy.'],syntax})
    }
    const field202=sourceWire && /^(canonical_policy_message_code_missing|canonical_ediel_prodat_code_unsupported):/.test(description)
      ? prodatHeaderFieldRejection({field:'202',sourceWire,errors:[]}) : null
    const diagnostic=field202?.defect ? prodatFieldDiagnostic('202',field202.defect,
      {rawSegments:canonical.rawSegments,una:canonical.una,code:canonical.messageCode},canonical.rawSegments,
      'PRODAT26A:§2.2:ALL:202',undefined,'header') : null
    const projected=diagnostic ? projectProdatDiagnostics([{severity:'error',blocking:true,code:'PRODAT_HEADER_202_POLICY',
      title:'Meddelandenamn saknas eller är ogiltigt',description:'BGM/C002/1001 följer inte P26.A §2.2.',prodatDiagnostic:diagnostic}]) : null
    const qualified=Boolean(field202 && sourceWire && projected?.applicationErrors.length &&
      prodatHeaderFieldRejection({field:'202',sourceWire,errors:projected.applicationErrors}).qualified)
    const failureDisposition = classifyEdielFailure(error, qualified ? { sourceRule: 'PRODAT26A:§2.2:ALL:202' } : undefined)
    if (failureDisposition.kind !== 'protocol_rejection') {
      // An unavailable bilateral ground does not erase physical R210. This
      // actorless observation has no register/response/business owner.
      if(message.direction==='inbound'&&canonical.family==='PRODAT'&&canonical.messageCode==='Z04'&&['A','Z26'].includes(canonical.subtype??'')){
        const observed=projectProdatDiagnostics(observeReceivedZ04RequiredStart({rawSegments:canonical.rawSegments,una:canonical.una}))
        issues.push(...observed.observations.map(item=>issue({layer:'application',severity:item.severity,code:item.code,title:item.title,
          description:item.description,source:'PRODAT26A:§2.2:Z04:210',prodatDiagnostic:item.prodatDiagnostic,prodatAperakText:item.prodatAperakText})))
      }
      // This malformed register can prove a physical national negative without
      // redeeming the positive H ground. The prospective plan is not an owner:
      // actorless callers cannot persist a response facet or admit business.
      if(message.direction==='inbound'&&canonical.family==='PRODAT'&&canonical.messageCode==='Z04'
        &&['H','Z25'].includes(canonical.subtype??'')&&description==='prodat_bilateral_capability_required:Z04:H'){
        const projected=projectProdatDiagnostics(observeReceivedZ04HRegister({rawSegments:canonical.rawSegments,una:canonical.una}))
        issues.push(...projected.observations.map(item=>issue({layer:'application',severity:item.severity,code:item.code,title:item.title,
          description:item.description,source:'PRODAT26A:§2.2:Z04:258',prodatDiagnostic:item.prodatDiagnostic,prodatAperakText:item.prodatAperakText})))
        if(projected.applicationErrors.length)addNegativeAperakIfAllowed({family:'PRODAT',code:'Z04',responsePlan,reason:'Eget andra register har ogiltigt fält 258.',applicationErrors:projected.applicationErrors})
        const structural=projectProdatDiagnostics(observeReceivedZ04HStructuralFields({rawSegments:canonical.rawSegments,una:canonical.una}))
        issues.push(...structural.observations.map(item=>issue({layer:'application',severity:item.severity,code:item.code,title:item.title,
          description:item.description,source:'PRODAT26A:§2.2:Z04:209/314',prodatDiagnostic:item.prodatDiagnostic,prodatAperakText:item.prodatAperakText})))
        const required=projectProdatDiagnostics(observeReceivedZ04HRequiredFields({rawSegments:canonical.rawSegments,una:canonical.una}))
        issues.push(...required.observations.map(item=>issue({layer:'application',severity:item.severity,code:item.code,title:item.title,
          description:item.description,source:'PRODAT26A:§2.2:Z04:210/260/226',prodatDiagnostic:item.prodatDiagnostic,prodatAperakText:item.prodatAperakText})))
      }
      // G2-Z05H-FALTFEL (läge logg): mät belagda 41/42-fältfel i en hållen bilateral Z05H.
      // Utfallet (godkänt eller skulle avvisa) följer beslutet och sparas per bolag av mottagningen.
      let z05hRegelMatning:ProdatRegelMatning|undefined
      if(message.direction==='inbound'&&canonical.family==='PRODAT'&&canonical.messageCode==='Z05'&&['H','Z25'].includes(canonical.subtype??'')&&message.message_received_at){
        const bedomning=z05hFaltfelBedomning({rawSegments:canonical.rawSegments??[],una:canonical.una,at:message.message_received_at})
        const z05h=bedomning.matning
        if(bedomning.bedomd)z05hRegelMatning={bedomda:['PRODAT-MOTT-Z05H-FALTFEL'],underkanda:z05h?[{ruleId:z05h.ruleId,vidFel:z05h.vidFel}]:[]}
        if(z05h)decisionTrace.push(`${z05h.ruleId} (läge logg, utgåva ${z05h.editionHash}): ${z05h.vidFel} enligt ${z05h.regler.join(', ')}.`)
      }
      const contextRule = description.startsWith('ediel_energy_sharing_activation_held:') ? 'GOV-07'
        : /^ediel_(?:admission_time|business_time|actual_send_time|replay_time)_/.test(description) ? 'GOV-06' : 'OPS-05'
      sourceRules.push(`${contextRule}:LOCAL_CONTEXT`)
      const prodatProcessingDisposition: ProdatProcessingDisposition | undefined = canonical.family === 'PRODAT'
        ? { kind: 'internal_review', reasons: [{ code: failureDisposition.code, sourceRule: contextRule, reason: description }] }
        : undefined
      const result = buildResult({ canonical, policy: null, prodatProcessingDisposition, prodatRegelMatning: z05hRegelMatning, utiltsBusinessOutcome: null,
        syntaxDecision: 'accepted', applicationDecision: 'manual_review', functionalDecision: 'not_applicable',
        responsePlan, issues, sourceRules, decisionTrace: [...decisionTrace, `Lokalt beslutsunderlag kräver granskning (${description}); inget nationellt APERAK-fältfel skapas.`], syntax })
      result.validationReport.failureDisposition = failureDisposition
      return result
    }
    if (qualified && projected) {
      sourceRules.push('PRODAT26A:§2.2:ALL:202')
      issues.push(issue({layer:'application',severity:'error',code:'PRODAT_HEADER_202_POLICY',
        title:'Meddelandenamn saknas eller är ogiltigt',description:'Fält 202 i fysisk BGM kvalificerar ERC41/42.',
        source:'P26.A §2.2 p16',prodatDiagnostic:diagnostic!,prodatAperakText:projected.observations[0]?.prodatAperakText}))
    }
    addNegativeAperakIfAllowed({family:String(canonical.family),code:canonical.messageCode,responsePlan,
      reason:description,...(qualified && projected ? {applicationErrors:projected.applicationErrors} : {})})
    const result = buildResult({
      canonical,
      policy: null,
      utiltsBusinessOutcome: null,
      syntaxDecision: 'accepted',
      applicationDecision: 'rejected',
      functionalDecision: 'not_applicable',
      responsePlan,
      issues,
      sourceRules,
      decisionTrace: [...decisionTrace, `Canonical policy: blockerad (${description}).`],
      syntax,
    })
    result.validationReport.failureDisposition = failureDisposition
    return result
  }

  let utiltsFunctionalValidation: ReceivedUtiltsFunctionalValidation | undefined
  let utiltsHeaderValidation: ReceivedUtiltsHeaderValidation | undefined
  let utiltsTransactionValidation: ReceivedUtiltsTransactionValidation | undefined
  let prodatSourceFunctionValidation:ReceivedProdatSourceFunctionValidation|undefined
  let prodatApplicationValidation:ProdatApplicationObjectValidation|undefined
  let prodatRegisterValidation: ProdatRegisterValidationEvidence | undefined
  let prodatProcessingDisposition: ProdatProcessingDisposition | undefined
  let prodatIgnoredFields: ProdatIgnoredField[] | undefined
  let prodatRegelMatning: ProdatRegelMatning | undefined
  const prodatRegelMatningRef: { value?: ProdatRegelMatning } = {}
  let applicationDecision: CanonicalDecisionState = 'not_applicable'
  let functionalDecision: CanonicalDecisionState = 'not_applicable'
  let utiltsBusinessOutcome: UtiltsInboundBusinessOutcome | null = null

  if (canonical.family === 'UTILTS' && policy && !options?.deferUtiltsRuntime) {
    const utilts = resolveUtiltsDecision({ message, policy, responsePlan, issues, sourceRules, decisionTrace })
    applicationDecision = utilts.applicationDecision
    functionalDecision = utilts.functionalDecision
    utiltsBusinessOutcome = utilts.businessOutcome
    utiltsFunctionalValidation = utilts.utiltsFunctionalValidation
    utiltsHeaderValidation = utilts.utiltsHeaderValidation
    utiltsTransactionValidation = utilts.utiltsTransactionValidation
  } else if (canonical.family === 'PRODAT' && policy) {
    const prodat = applyProdatPolicyDecision({ areaIssues:options?.areaIssues, senderIssues:options?.senderIssues, regelMatning: prodatRegelMatningRef, sourceMessage:message,receivedZ04DReferenceIssues:options?.receivedZ04DReferenceIssues,receivedZ02EndUserAddressContext:options?.receivedZ02EndUserAddressContext,rawPayload:message.raw_payload,receivedReportingContext:receivedZ14ReportingContextForMessage(options?.receivedReportingContext,message,options?.receivedReportingActorUserId)??heldReceivedZ14ReportingContextForMessage(options?.receivedReportingContext,message,options?.receivedReportingActorUserId),sourceFunctionContext:facts.deathStatusContext,policy, canonical, responsePlan, issues, sourceRules, decisionTrace })
    prodatSourceFunctionValidation=prodat.prodatSourceFunctionValidation
    prodatApplicationValidation=prodat.prodatApplicationValidation
    prodatRegisterValidation = prodat.prodatRegisterValidation
    prodatIgnoredFields = prodat.prodatIgnoredFields
    prodatProcessingDisposition = prodat.prodatProcessingDisposition
    prodatRegelMatning = prodatRegelMatningRef.value
    applicationDecision = prodat.applicationDecision
    functionalDecision = prodat.functionalDecision
  } else if ((canonical.family === 'APERAK' || canonical.family === 'CONTRL' || canonical.family === 'UTILTS_ERR') && policy) {
    const guideIssues=validateCanonicalAckGuide({policy,rawPayload:message.raw_payload,rawSegments:canonical.rawSegments,una:canonical.una})
    issues.push(...guideIssues.map(finding=>issue({layer:'application',severity:finding.severity,code:finding.code,title:finding.title,description:finding.description,source:policy.guide.documentName})))
    applicationDecision=guideIssues.some(finding=>finding.blocking||finding.severity==='error')?'rejected':'accepted'
    functionalDecision=applicationDecision==='accepted'?'manual_review':'not_applicable'
    decisionTrace.push('Nationell kvittensanvisning prövad; faktisk originalkorrelation och fryst källpaket återstår i beständig auktoritet.')
  }


  return buildResult({
    utiltsFunctionalValidation,
    utiltsHeaderValidation,
    utiltsTransactionValidation,
    prodatSourceFunctionValidation,
    prodatApplicationValidation,
    prodatRegisterValidation,
    prodatIgnoredFields,
    prodatProcessingDisposition,
    prodatRegelMatning,
    canonical,
    policy,
    utiltsBusinessOutcome,
    syntaxDecision: 'accepted',
    applicationDecision,
    functionalDecision,
    responsePlan,
    issues,
    sourceRules,
    decisionTrace,
    syntax,
  })
}

const initialProdatSourceFunctionOwners=new WeakMap<object,{sourceIdentity:string;decisionHash:string;facet:ReceivedProdatSourceFunctionValidation}>()
export function readReceivedCanonicalProdatSourceFunction(decision:object,source:Parameters<typeof prodatResponseSourceIdentity>[0]):ReceivedProdatSourceFunctionValidation|null{
 const owner=initialProdatSourceFunctionOwners.get(decision)
 return owner&&owner.sourceIdentity===prodatResponseSourceIdentity(source)&&owner.decisionHash===evidenceHash(JSON.stringify(decision))?structuredClone(owner.facet):null
}
/** Only a same-invocation complete own application AND actual source-function
 * port may continue independent good scopes past a sibling internal hold. */
export function hasReceivedCanonicalProdatPartialOwner(decision:CanonicalRuntimeDecision,source:Parameters<typeof prodatResponseSourceIdentity>[0]):boolean{
 const facet=readReceivedCanonicalProdatSourceFunction(decision,source),application=readReceivedCanonicalProdatApplicationObjects(decision,source)
 return Boolean(facet&&application?.headerDecision==='accepted'&&application.objects.some(({applicationDecision,reasonCodes,...scope})=>applicationDecision==='accepted'&&reasonCodes.length===0&&ownProdatSourceFunctionAccepted(facet,scope)))
}
const initialProdatApplicationOwners=new WeakMap<object,{sourceIdentity:string;decisionHash:string;facet:ReceivedProdatApplicationObjectValidation}>()
export function readReceivedCanonicalProdatApplicationObjects(decision:object,source:Parameters<typeof prodatResponseSourceIdentity>[0]):ReceivedProdatApplicationObjectValidation|null {
 const owner=initialProdatApplicationOwners.get(decision)
 if(!owner||owner.sourceIdentity!==prodatResponseSourceIdentity(source)||owner.decisionHash!==evidenceHash(JSON.stringify(decision)))return null
 return structuredClone(owner.facet)
}
const initialProdatResponseOwners=new WeakMap<object,{sourceIdentity:string;decisionHash:string;facet:ReceivedProdatResponseValidation}>()
/** A copied receipt or caller-shaped decision cannot authorize a new P response. */
export function readReceivedCanonicalProdatResponseValidation(decision:object,source:{id:unknown;company_id?:unknown;environment:unknown;direction:unknown;message_family:unknown;message_code:unknown;raw_payload:unknown;message_received_at:unknown;execution_context_snapshot?:unknown}):ReceivedProdatResponseValidation|null {
 const owner=initialProdatResponseOwners.get(decision)
 if(!owner||owner.sourceIdentity!==prodatResponseSourceIdentity(source)||owner.decisionHash!==evidenceHash(JSON.stringify(decision)))return null
 return structuredClone(owner.facet)
}
function prodatResponseSourceIdentity(source:{id:unknown;company_id?:unknown;environment:unknown;direction:unknown;message_family:unknown;message_code:unknown;raw_payload:unknown;message_received_at:unknown;execution_context_snapshot?:unknown}) {
 return evidenceHash(JSON.stringify({id:source.id,companyId:source.company_id,environment:source.environment,direction:source.direction,family:source.message_family,code:source.message_code,
  raw:source.raw_payload,receivedAt:source.message_received_at,executionContext:source.execution_context_snapshot}))
}
const initialUtiltsOwners=new WeakMap<CanonicalRuntimeDecision,{sourceIdentity:string;decisionHash:string;policy:CanonicalEdielPolicy;hasWitness:boolean;issuerIdentityAuthority?:UtiltsIssuerIdentityAuthority;periodicReasonAuthority?:PeriodicReasonAuthority;runtime?:UtiltsRuntimeResult}>()
// Steg 8 (PR-D): initial inbound UTILTS decisions whose runtime evaluation was
// deferred by the caller. Process-local and invocation-scoped: the decision
// object is never persisted with this mark and a reloaded copy has none.
const deferredInitialUtiltsDecisions=new WeakSet<CanonicalRuntimeDecision>()
// Initial decisions blocked because the source catalog does not allow this
// message in this direction: no rule basis can ever exist to answer it.
const evidenceGateBlockedDecisions=new WeakSet<CanonicalRuntimeDecision>()
function immutableUtiltsSourceIdentity(message:EdielMessageRow):string {
  return evidenceHash(JSON.stringify({id:message.id,companyId:message.company_id,environment:message.environment,direction:message.direction,
    family:message.message_family,code:message.message_code,raw:message.raw_payload,receivedAt:message.message_received_at,executionContext:message.execution_context_snapshot}))
}

/** The final matching consumer reuses the genuine initial issuer token. A
 * copied decision, changed original or newly selected policy cannot read it. */
export function readCanonicalUtiltsIssuerIdentityAuthority(input:{decision:CanonicalRuntimeDecision;message:EdielMessageRow}):UtiltsIssuerIdentityAuthority|null {
  const owner=initialUtiltsOwners.get(input.decision)
  if(!owner||input.decision.policy!==owner.policy||immutableUtiltsSourceIdentity(input.message)!==owner.sourceIdentity
    ||evidenceHash(JSON.stringify(input.decision))!==owner.decisionHash)return null
  return owner.issuerIdentityAuthority??null
}

/** The final consumer retains the genuine original periodic scope token. */
export function readCanonicalPeriodicReasonAuthority(input:{decision:CanonicalRuntimeDecision;message:EdielMessageRow}):PeriodicReasonAuthority|null {
  const owner=initialUtiltsOwners.get(input.decision)
  if(!owner||input.decision.policy!==owner.policy||immutableUtiltsSourceIdentity(input.message)!==owner.sourceIdentity
    ||evidenceHash(JSON.stringify(input.decision))!==owner.decisionHash)return null
  return owner.periodicReasonAuthority??null
}

/** Steg 8 (prestandabudget 1): the effect path takes the initial decision's
 * own sealed UTILTS runtime once instead of running the engine again. Only the
 * genuine, unchanged initial decision for the same original and the same policy
 * object yields it; the runtime keeps its one-use engine seal, so
 * qualifyReceivedUtiltsStructure and finalize still verify it. */
export function takeInitialUtiltsRuntime(input:{decision:CanonicalRuntimeDecision;message:EdielMessageRow;policy:CanonicalEdielPolicy}):UtiltsRuntimeResult|null {
  const owner=initialUtiltsOwners.get(input.decision)
  if(!owner?.runtime||input.decision.policy!==owner.policy||input.policy!==owner.policy||immutableUtiltsSourceIdentity(input.message)!==owner.sourceIdentity
    ||evidenceHash(JSON.stringify(input.decision))!==owner.decisionHash)return null
  const runtime=owner.runtime
  delete owner.runtime
  return runtime
}

/** Steg 8 (PR-D): whether this exact initial decision deferred its UTILTS
 * runtime evaluation. Such a decision carries no runtime facets yet: its one
 * evaluation happens in the caller, on the projected and matched facts, and
 * finalizeCanonicalUtiltsRuntimeDecision consumes that evaluation. Grants
 * nothing; a copied decision is not marked. */
export function isDeferredInitialUtiltsDecision(decision:CanonicalRuntimeDecision):boolean {
  return deferredInitialUtiltsDecisions.has(decision)
}

/** Whether this exact initial decision was blocked because the source catalog
 * does not allow the message in this direction. Grants nothing; it only lets
 * callers hold the source for manual review. */
export function isEvidenceGateBlockedDecision(decision:CanonicalRuntimeDecision):boolean {
  return evidenceGateBlockedDecisions.has(decision)
}

/** Consume the real final UTILTS owner, retaining the initial whole-guide and
 * locked witness. Matching/structural facts may qualify its own functional
 * scope, but no subsequent consumer reselects or reruns national guidance. */
export function finalizeCanonicalUtiltsRuntimeDecision(input:{message:EdielMessageRow;initialDecision:CanonicalRuntimeDecision;runtime:UtiltsRuntimeResult}):CanonicalRuntimeDecision {
  const initial=input.initialDecision,owner=initialUtiltsOwners.get(initial)
  if(!owner||initial.policy!==owner.policy||immutableUtiltsSourceIdentity(input.message)!==owner.sourceIdentity
    ||evidenceHash(JSON.stringify(initial))!==owner.decisionHash)throw new Error('ediel_initial_utilts_owner_unavailable')
  const actual=takeUtiltsRuntimeOwner(input.runtime,input.message,owner.policy,owner.issuerIdentityAuthority,owner.periodicReasonAuthority)
  if(!actual)throw new Error('ediel_final_utilts_owner_unavailable')
  if(!owner.hasWitness&&actual.transactionDispositions.some(transaction=>transaction.disposition==='accepted'))throw new Error('ediel_final_utilts_rule_witness_required')
  initialUtiltsOwners.delete(initial)
  deferredInitialUtiltsDecisions.delete(initial)
  const responsePlan=initial.responsePlan.filter(item=>item.family==='CONTRL')
  const issues=initial.issues.filter(item=>item.source!=='runUtiltsRuntimeForMessage')
  const sourceRules=initial.sourceRules.filter(rule=>!rule.startsWith('UTILTS_RUNTIME_')&&!rule.startsWith('UTILTS_BUSINESS_OUTCOME_'))
  const decisionTrace=[...initial.decisionTrace,'Final faktisk UTILTS-ägare konsumerad med samma valda anvisning och oförändrat regelvittne.']
  const utilts=resolveUtiltsDecision({message:input.message,policy:owner.policy,runtime:actual,responsePlan,issues,sourceRules,decisionTrace})
  const final=buildResult({canonical:initial.canonical,policy:owner.policy,utiltsBusinessOutcome:utilts.businessOutcome,
    utiltsFunctionalValidation:utilts.utiltsFunctionalValidation,utiltsHeaderValidation:utilts.utiltsHeaderValidation,utiltsTransactionValidation:utilts.utiltsTransactionValidation,syntaxDecision:initial.syntaxDecision,applicationDecision:utilts.applicationDecision,
    functionalDecision:utilts.functionalDecision,responsePlan,issues,sourceRules,decisionTrace,syntax:initial.validationReport.syntax})
  final.validationReport={...final.validationReport,rulePackEvidence:initial.validationReport.rulePackEvidence,fieldRuleSource:initial.validationReport.fieldRuleSource}
  if(!owner.hasWitness){
    final.applicationDecision='manual_review';final.functionalDecision='manual_review'
    final.responsePlan=final.responsePlan.filter(response=>response.family==='CONTRL')
    final.validationReport={...final.validationReport,applicationDecision:'manual_review',functionalDecision:'manual_review',responsePlan:final.responsePlan,failureDisposition:initial.validationReport.failureDisposition}
  }
  // The non-enumerable logg-measurement follows the final decision as well.
  attachProdatRegelMatning(final,initial.prodatRegelMatning)
  return final
}

// An invocation-local comparison of source primitives, not an accepted source
// token. The NULL RPC result precedes SQL actor checks; history still requires
// a fresh tenant READ and the actual selected registry witness below.
function receivedZ02HeldHistoryScope(message:EdielMessageRow,policy:CanonicalEdielPolicy,canonical:CanonicalEdielMessage):readonly unknown[]|null {
 try{
 const own=(value:unknown,key:string):unknown=>{
  if(value===null||typeof value!=='object'||Array.isArray(value))return undefined
  const descriptor=Object.getOwnPropertyDescriptor(value,key)
  return descriptor&&Object.hasOwn(descriptor,'value')?descriptor.value:undefined
 }
 const context=own(message.execution_context_snapshot,'receivedProdatContext')
 const keys=['version','contextOrigin','sourceMessageId','companyId','environment','messageCode','payloadHash','sourceReceivedAt','capturedAt'] as const
 const values=keys.map(key=>own(context,key))
 const [version,origin,sourceId,companyId,environment,code,hash,sourceAt,capturedAt]=values
 const received=parseSourceReceiptInstant(message.message_received_at)
 const captured=parseSourceReceiptInstant(capturedAt)
 const immutableHash=(message as EdielMessageRow&{immutable_payload_hash?:unknown}).immutable_payload_hash
 if(!isEvidenceUuid(message.id)||!isEvidenceUuid(message.company_id)||!['test','production'].includes(message.environment)
  ||message.direction!=='inbound'||message.message_standard!=='edifact'||message.message_family!=='PRODAT'||message.message_code!=='Z02'
  ||typeof message.raw_payload!=='string'||!message.raw_payload||typeof immutableHash!=='string'||immutableHash!==evidenceHash(message.raw_payload)
  ||received===null||captured===null||parseSourceReceiptInstant(sourceAt)!==received
  ||context===null||typeof context!=='object'||Array.isArray(context)||Object.keys(context).length!==keys.length
  ||version!==1||origin!=='database_insert'||sourceId!==message.id||companyId!==message.company_id
  ||environment!==message.environment||code!==message.message_code||hash!==immutableHash
  // Optional relation primitives retain their exact null/undefined value.
  ||![message.customer_id,message.site_id,message.grid_owner_id].every(value=>value==null||isEvidenceUuid(value))
  ||policy.family!=='PRODAT'||policy.code!=='Z02'||!['L','LK'].includes(policy.subtype??'')||policy.direction!=='inbound'
  ||policy.applicationReference!=='23-DDQ-PRODAT'||message.application_reference!==policy.applicationReference
  ||parseSourceReceiptInstant(`${policy.referenceDate}T00:00:00Z`)===null
  ||canonical.family!=='PRODAT'||canonical.messageCode!=='Z02'||canonical.messageStandard!=='edifact'
  ||canonical.direction!=='inbound'||canonical.version!==policy.associationAssignedCode
  ||canonical.applicationReference!==policy.applicationReference||canonical.subtype!==policy.transactionReasonCode)return null
 return [message.id,message.company_id,message.environment,message.direction,message.message_standard,message.message_family,message.message_code,
  message.application_reference,message.raw_payload,immutableHash,message.customer_id,message.site_id,message.grid_owner_id,message.message_received_at,received,
  ...values,captured,policy,policy.family,policy.code,policy.subtype,policy.applicationReference,policy.referenceDate,policy.direction,
  policy.transactionReasonCode,policy.associationAssignedCode,policy.guide.guideRevision]
 }catch{return null}
}
function sameReceivedZ02HeldHistoryScope(scope:readonly unknown[],message:EdielMessageRow,policy:CanonicalEdielPolicy,canonical:CanonicalEdielMessage):boolean {
 const current=receivedZ02HeldHistoryScope(message,policy,canonical)
 return current!==null&&current.length===scope.length&&current.every((value,index)=>value===scope[index])
}

/** Steg 8 (PR-D): caller options for the registry decision. With
 * deferInitialUtiltsRuntime an inbound UTILTS decision reads its issuer and
 * periodic authorities and the logg prefetches, but runs no UTILTS runtime:
 * the caller evaluates once, where the projected (and matched) facts exist,
 * and finalizes this decision with that evaluation in the same invocation.
 * The deferred decision is never persisted for reuse in another invocation. */
export type CanonicalRuntimeDecisionOptions={deferInitialUtiltsRuntime?:boolean;
  /** For an original that was decided earlier: field 319 comes from the saved decision or the original is held. */
  savedZ04DReferenceOnly?:boolean;
  /** Only the inbound assessment may commit a first field 319 lookup. */
  commitZ04DReference?:boolean}

export async function resolveCanonicalRuntimeDecisionWithRegistry(message:EdielMessageRow,facts:CanonicalRuntimeSourceFacts={},decisionOptions:CanonicalRuntimeDecisionOptions={}):Promise<CanonicalRuntimeDecision> {
  let receivedZ04DReferenceIssues: readonly EdielRulebookIssue[]|undefined
  let receivedReportingContext:ReceivedZ14ReportingContext|undefined
  let areaIssues: AreaIssues | undefined
  let senderIssues: readonly SenderTransportIssue[] | undefined
  let receivedReportingActorUserId:string|undefined
  let ownSourceReadingContext:ProdatOwnSourceReadingContext|null|undefined
  let ownSourceReadingActorUserId:string|undefined
  let ownZ10SourceReadingContext:ProdatZ10OwnSourceReadingContext|null|undefined
  let ownZ10SourceReadingActorUserId:string|undefined
  // Caller facts stay lazy until syntax qualifies. Only this invocation's
  // fresh READ and captured actor can enter the private reporting-context port.
  const receivedProdat=message.direction==='inbound'&&message.message_standard==='edifact'&&message.message_family==='PRODAT'
  const syntaxOk=validateEdifactSyntax({...message,status:'received',syntax_check_status:'not_checked',validation_report:{},failure_reason:null}).ok
  // ID-03: an agent in UNB needs a registered relation to the legal sender, whatever the message is about.
  if(receivedProdat&&syntaxOk)senderIssues=await receivedSenderTransportIssues(message)
  // A known sender whose agent is not approved yet gets no answer and no effect until a person has decided (REV4-P-14).
  let undecidedSender=senderIssues?.find(own=>own.code===SENDER_TRANSPORT_UNDECIDED)
  if(undecidedSender)senderIssues=undefined
  // An unknown agent answers every object already. Otherwise only facts that lock one answer (SIM-12).
  if(receivedProdat&&syntaxOk&&!undecidedSender&&!senderIssues?.length)senderIssues=await receivedOwnFactIssues(message)
  if(!(receivedProdat&&message.message_code==='Z02')&&syntaxOk&&!undecidedSender){
    // Resolve PM.13 only for the original inbound D notice. A failed read
    // must stop the assessment before an application response can be chosen.
    // A repeated assessment keeps the saved decision and never looks again.
    if(message.direction==='inbound'&&message.message_family==='PRODAT'&&message.message_code==='Z04'){
      const canonical=parseCanonicalMessageRow(message)
      if(canonical.family==='PRODAT'&&canonical.messageCode==='Z04'&&['D','Z70'].includes(canonical.subtype??''))
        receivedZ04DReferenceIssues=(await decideZ04DReferences(message,decisionOptions.savedZ04DReferenceOnly,decisionOptions.commitZ04DReference)).issues
    }
    receivedReportingActorUserId=facts.actorUserId
    if(receivedReportingActorUserId)receivedReportingContext=await loadReceivedZ14ReportingContext(message,receivedReportingActorUserId)
    if(receivedReportingActorUserId&&message.direction==='inbound'&&message.message_family==='PRODAT'&&message.message_code==='Z04'){
      areaIssues = await receivedAreaAnswerIssues(message)
      const canonical=parseCanonicalMessageRow(message)
      if(canonical.family==='PRODAT'&&canonical.messageCode==='Z04'&&['L','LK','C','Z22','Z23','Z24'].includes(canonical.subtype??'')){
        ownSourceReadingActorUserId=receivedReportingActorUserId
        // Only this invocation's actual actor/source READ enters the internal port.
        // Null stays unknown; ordinary/security errors keep the source gate closed.
        ownSourceReadingContext=await loadProdatOwnSourceReadingContext(message,ownSourceReadingActorUserId)
      }
    }
    if(receivedReportingActorUserId&&message.direction==='inbound'&&message.message_family==='PRODAT'&&message.message_code==='Z10'){
      const canonical=parseCanonicalMessageRow(message)
      if(canonical.family==='PRODAT'&&canonical.messageCode==='Z10'&&canonical.subtype==='E58'){
        // M uses its own one-use source token, never the public facts or Z04 port.
        ownZ10SourceReadingActorUserId=receivedReportingActorUserId
        ownZ10SourceReadingContext=await loadProdatZ10OwnSourceReadingContext(message,ownZ10SourceReadingActorUserId)
      }
    }
  }
  const options={areaIssues,senderIssues,receivedZ04DReferenceIssues,inboundServiceModes:await inboundServiceModesForSource(message),receivedZ02EndUserAddressContext:undefined as ReceivedZ02EndUserAddressContext|undefined,deferUtiltsRuntime:message.direction==='inbound',receivedReportingContext,receivedReportingActorUserId,
    ownSourceReadingContext,ownSourceReadingActorUserId,ownZ10SourceReadingContext,ownZ10SourceReadingActorUserId,
    receivedZ04HAddressContext:null as ReceivedZ04HAddressContext|null,receivedZ04HAddressActorUserId:receivedReportingActorUserId}
  let base=resolveCanonicalRuntimeDecisionCore(message,facts,options)
  // Without a policy the unknown sender cannot be answered with 40/110. An answer about its installations would tell a stranger about them (REV4-P-14).
  const unknownSender=senderIssues?.find(own=>own.code===SENDER_TRANSPORT_MANDATE_MISSING)
  if(unknownSender&&!undecidedSender&&(!base.policy||isStoredWithSubtypeProblem(message))&&observeAssignedProdatHeaderNegativeField(message.raw_payload)!=='311'
    &&!base.responsePlan.some(plan=>plan.family==='APERAK'&&plan.applicationErrors?.length&&plan.applicationErrors.every(error=>error.prodatOccurrence?.scope==='header')))
    undecidedSender={...unknownSender,code:SENDER_TRANSPORT_UNDECIDED}
  if(undecidedSender&&base.syntaxDecision==='accepted')
    base=buildResult({canonical:base.canonical,policy:null,utiltsBusinessOutcome:null,syntaxDecision:'accepted',applicationDecision:'manual_review',
      functionalDecision:'not_applicable',responsePlan:base.responsePlan.filter(plan=>plan.family==='CONTRL'),issues:[issue({layer:'application',severity:'error',code:undecidedSender.code,
       title:undecidedSender.title,description:undecidedSender.description,source:'receivedSenderTransportIssues'})],sourceRules:base.sourceRules,
      decisionTrace:[...base.decisionTrace,'Ombudet är inte godkänt för den juridiska avsändaren; inget svar och ingen affärsverkan före granskning.'],syntax:base.validationReport.syntax})
  // The policy above follows the first readable subtype. Without one subtype for the message there is no policy.
  if(base.policy&&base.syntaxDecision==='accepted'&&isStoredWithSubtypeProblem(message))
    base=buildResult({canonical:base.canonical,policy:null,utiltsBusinessOutcome:null,syntaxDecision:'accepted',applicationDecision:'manual_review',
      functionalDecision:'not_applicable',responsePlan:base.responsePlan.filter(plan=>plan.family==='CONTRL'),issues:base.issues,sourceRules:base.sourceRules,
      decisionTrace:[...base.decisionTrace,'Anläggningarna har inte en gemensam giltig undertyp (223); ingen policy eller affärsverkan.'],syntax:base.validationReport.syntax})
  const negativeErrors=base.responsePlan.find(plan=>plan.family==='APERAK'&&plan.outcome==='negative')?.applicationErrors
  // An unknown sender or a repeated message is already rejected as a whole. No installation is assessed or named after that.
  const wholeRejected=prodatWholeMessageRejection({sourceWire:receivedProdat&&message.raw_payload?tokenizeEdifact(message.raw_payload):null,errors:negativeErrors})
  // Requalify the present executor's READ authority for each actual received
  // Z02 assessment. A prior opaque token is not a cached permission grant.
  if(message.direction==='inbound'&&base.canonical.family==='PRODAT'&&base.canonical.messageCode==='Z02'
   &&base.syntaxDecision==='accepted'&&base.policy&&['L','LK'].includes(base.policy.subtype??'')&&!wholeRejected
   // R5.22: a wrong LIN number (314) already rejects the whole message. The address (229) of the Z01 then decides
   // nothing, and its read, which needs one correct line, must not take the rule evidence that the answer needs.
   &&!prodatSequenceRejection({sourceWire:message.raw_payload?tokenizeEdifact(message.raw_payload):null,messageCode:'Z02',
    errors:base.responsePlan.find(plan=>plan.family==='APERAK'&&plan.outcome==='negative')?.applicationErrors}).qualified
   // The same holds when every line is already rejected because it lacks its own installation (209) or reference (226).
   &&!prodatUnidentifiedRejection({sourceWire:message.raw_payload?tokenizeEdifact(message.raw_payload):null,messageCode:'Z02',
    errors:base.responsePlan.find(plan=>plan.family==='APERAK'&&plan.outcome==='negative')?.applicationErrors})){
   // Syntax and the resolved physical subtype qualify before lazy caller actor
   // access. Only this invocation's fresh READ enters the private core port;
   // caller opaque-context properties are never read or spread.
   const actorUserId=facts.actorUserId
   const selectedPolicy=base.policy
   const historyCompanyId=message.company_id
   const historyScope=receivedZ02HeldHistoryScope(message,selectedPolicy,base.canonical)
   let originalNull=false
   try{
    if(!actorUserId)throw Error('received_z02_end_user_address_current_actor_required')
    const context=await fetchReceivedZ02EndUserAddressContext({message,actorUserId})
    originalNull=context===undefined&&historyScope!==null&&sameReceivedZ02HeldHistoryScope(historyScope,message,selectedPolicy,base.canonical)
    if(!context)throw Error('received_z02_end_user_address_source_unavailable')
    options.receivedZ02EndUserAddressContext=context
    base=resolveCanonicalRuntimeDecisionCore(message,facts,options)
   }catch(error){
    const description=error instanceof Error?error.message:String(error)
    const issues=[...base.issues,issue({layer:'application',severity:'error',code:'RECEIVED_Z02_END_USER_ADDRESS_SOURCE_UNAVAILABLE',
     title:'Källstyrd adresstillgänglighet saknas',description,source:'fetchReceivedZ02EndUserAddressContext'})]
    const responsePlan=base.responsePlan.filter(response=>response.family==='CONTRL'
     ||response.family==='APERAK'&&response.outcome==='negative'&&Boolean(response.applicationErrors?.length)
      &&response.applicationErrors!.every(isQualifiedProdatApplicationError))
    const applicationDecision:CanonicalDecisionState=base.applicationDecision==='rejected'?'rejected':'manual_review'
    const prodatProcessingDisposition:ProdatProcessingDisposition={kind:'internal_review',reasons:[
     ...(base.prodatProcessingDisposition?.reasons??[]),{code:'RECEIVED_Z02_END_USER_ADDRESS_SOURCE_UNAVAILABLE',sourceRule:'PRODAT26A:Z02/229',reason:description}]}
    const decisionTrace=[...base.decisionTrace,'Z02-adressunderlaget hålls lokalt; inget nationellt fel fabriceras av saknad READ-källa.']
    const held:CanonicalRuntimeDecision={...base,applicationDecision,functionalDecision:'manual_review',issues,responsePlan,decisionTrace,prodatProcessingDisposition,
     validationReport:{...base.validationReport,applicationDecision,functionalDecision:'manual_review',issues,responsePlan,decisionTrace,prodatProcessingDisposition}}
    // Spridningen tappar den icke-uppräkningsbara logg-mätningen; den följer det hållna beslutet.
    attachProdatRegelMatning(held,base.prodatRegelMatning)
    // Attach historical evidence only to the unchanged held report. No address
    // availability or accepted APP/FUNCTION/response owner is established here.
    // The same evidence carries a rejection of the installations that are wrong whatever the address says (NY.02).
    if((originalNull||responsePlan.some(response=>response.family==='APERAK'))&&actorUserId&&historyScope&&historyCompanyId&&sameReceivedZ02HeldHistoryScope(historyScope,message,selectedPolicy,base.canonical)){
     try{
      await assertEdielTenantActor({companyId:historyCompanyId,actorUserId,permissionAnyOf:['ediel.read','communication.read']})
      if(!sameReceivedZ02HeldHistoryScope(historyScope,message,selectedPolicy,base.canonical))return held
      const evidence=await resolveCanonicalRulePack({family:'PRODAT',messageCode:selectedPolicy.code,transactionSubtype:selectedPolicy.subtype,
       applicationReference:selectedPolicy.applicationReference,direction:'inbound',businessDate:selectedPolicy.referenceDate,
       canonicalPolicy:selectedPolicy,requireBuilder:false,requireStateMachine:true})
      if(!sameReceivedZ02HeldHistoryScope(historyScope,message,selectedPolicy,base.canonical))return held
      held.validationReport={...held.validationReport,rulePackEvidence:{profileKey:evidence.profileKey,
       ...(evidence.databaseProfileKey!==undefined?{databaseProfileKey:evidence.databaseProfileKey}:{}),messageProfileId:evidence.messageProfileId,
       rulePackId:evidence.rulePackId,sourceHash:evidence.sourceHash,version:evidence.originalVersion,snapshot:evidence.originalSnapshot}}
      const facet=buildReceivedProdatResponseValidation(message,held)
      if(facet?.responses.length)initialProdatResponseOwners.set(held,{sourceIdentity:prodatResponseSourceIdentity(message),decisionHash:evidenceHash(JSON.stringify(held)),facet})
     }catch{ /* A denied/unavailable current READ or registry leaves the original hold intact. */ }
    }
    return held
   }
  }
  // A private assigned negative birth can own its missing common field without
  // an operational H profile. The committed actual syntax and frozen family
  // guide READ authorize only this typed national rejection, never business.
  if(base.syntaxDecision==='accepted'&&!base.policy&&message.direction==='inbound'&&base.canonical.family==='PRODAT'
    &&message.raw_payload&&observeReceivedProdatHeaderRejection(message.raw_payload).length>0){
    const actor=facts.actorUserId
    if(actor){
      const token=await loadReceivedProdatHeaderRejection(message,actor)
      const errors=token?readReceivedProdatHeaderRejectionErrors(token,message,actor):null
      if(token&&errors){
        const responsePlan=base.responsePlan.filter(plan=>plan.family==='CONTRL')
        addNegativeAperakIfAllowed({family:'PRODAT',code:base.canonical.messageCode,responsePlan,
          reason:errors[0].ercCode==='42'?'Eget PRODAT-fält har fel värde.':'Eget obligatoriskt PRODAT-fält saknas.',applicationErrors:errors})
        const sourceRule=errors[0].prodatFieldDiagnostic!.sourceRule
        const result=buildResult({canonical:base.canonical,policy:null,utiltsBusinessOutcome:null,syntaxDecision:'accepted',
          applicationDecision:'rejected',functionalDecision:'not_applicable',responsePlan,issues:base.issues,
          prodatRegelMatning:base.prodatRegelMatning,sourceRules:[...base.sourceRules,sourceRule],decisionTrace:[...base.decisionTrace,
            'Skyddad negativ originalmottagning; ingen operativ policy eller affärsauktoritet.'],syntax:base.validationReport.syntax})
        result.validationReport.fieldRuleSource='physical_common_header_rejection_only'
        if(ownReceivedProdatHeaderRejection(result,message,actor,token))return result
      }
    }
  }
  const rejectedIdentity = wholeRejected ? null : await resolveReceivedZ05RejectedIdentityRuntime(message,base,receivedReportingActorUserId)
  if(rejectedIdentity){
    const {decision,facet}=rejectedIdentity
    // Den skyddade avvisningen byggs utan bas-beslutet; logg-mätningen följer den.
    attachProdatRegelMatning(decision,base.prodatRegelMatning)
    if(!hasReceivedZ05RejectedIdentityRejection(decision,message,receivedReportingActorUserId))return base
    initialProdatResponseOwners.set(decision,{
      sourceIdentity:prodatResponseSourceIdentity(message),
      decisionHash:evidenceHash(JSON.stringify(decision)),facet,
    })
    return decision
  }
  // Never read a bilateral authority for an unknown or invalid full grammar.
  // A/D/H, or their reason code (Z26/Z70/Z25) where the national grammar has
  // no such subtype for this message code (bilateral Z04/Z05 H carry Z25).
  const needsCapability=base.canonical.family==='PRODAT'&&message.direction==='inbound'&&['A','D','H','Z25','Z26','Z70'].includes(base.canonical.subtype??'')
  if(needsCapability&&base.syntaxDecision==='accepted'){
    let capability:Awaited<ReturnType<typeof readSourceQualifiedProdatBilateralCapability>>=null
    try{
      capability=await readSourceQualifiedProdatBilateralCapability(message)
    }catch(error){
      if(error instanceof EdielExecutionFailure&&error.disposition.kind==='security_quarantine')throw error
      // An unavailable positive H capability cannot suppress its independently
      // qualified physical negative258 or required210/260/226 route. The original/actor/legal/catalog
      // and one-use rejection checks below still own every response authority.
      const physicalHRejection=!base.policy&&base.canonical.family==='PRODAT'&&base.canonical.messageCode==='Z04'
        &&['H','Z25'].includes(base.canonical.subtype??'')&&message.direction==='inbound'
        &&base.issues.some(item=>item.code==='CANONICAL_POLICY_RESOLUTION_FAILED'&&item.description==='prodat_bilateral_capability_required:Z04:H')
        &&(projectProdatDiagnostics(observeReceivedZ04HRegister({rawSegments:base.canonical.rawSegments,una:base.canonical.una})).applicationErrors.length>0
          ||observeReceivedZ04HStructuralFields({rawSegments:base.canonical.rawSegments,una:base.canonical.una}).length>0
          ||observeReceivedZ04HRequiredFields({rawSegments:base.canonical.rawSegments,una:base.canonical.una}).length>0)
      if(!physicalHRejection)return base
    }
    // Availability READ errors retain their own local/security disposition;
    // the separate bilateral capability fallback cannot suppress them.
    if(capability){
      const actor=receivedReportingActorUserId
      if(actor&&capability.subtype==='H'&&capability.messageCode==='Z04')
        options.receivedZ04HAddressContext=await loadReceivedZ04HAddressContext(message,actor,capability)
      base=resolveCanonicalRuntimeDecisionCore(message,{admissionAt:facts.admissionAt,replayAt:facts.replayAt,deathStatusContext:facts.deathStatusContext,prodatSourceCapability:capability},options)
    }
  }
  if(base.syntaxDecision==='accepted'&&!base.policy&&base.canonical.family==='PRODAT'&&base.canonical.messageCode==='Z04'
    &&['A','Z26'].includes(base.canonical.subtype??'')&&message.direction==='inbound'){
    const observed=observeReceivedZ04RequiredStart({rawSegments:base.canonical.rawSegments,una:base.canonical.una})
    // Syntax and the physical defect precede lazy actor access. The ordinary
    // positive business capability path above remains unchanged.
    if(observed.length){
      const actor=facts.actorUserId
      if(actor){
        const token=await loadReceivedZ04RequiredStartRejection(message,actor)
        const witness=token?readReceivedZ04RequiredStartWitness(token,message,actor):null
        if(token&&witness){
          const structural=validateReceivedZ04RequiredStartStructure({rawSegments:base.canonical.rawSegments,una:base.canonical.una})
          const projected=projectProdatDiagnostics(observed),registerFindings=projectProdatDiagnostics(structural.issues)
          const responsePlan=base.responsePlan.filter(plan=>plan.family==='CONTRL')
          addNegativeAperakIfAllowed({family:'PRODAT',code:'Z04',responsePlan,reason:'Eget obligatoriskt fält 210 saknas.',applicationErrors:projected.applicationErrors})
          const issues=[...base.issues,...registerFindings.observations.map(item=>issue({layer:'application',severity:item.severity,code:item.code,
            title:item.title,description:item.description,source:'validateProdatRegisterPolicy',prodatDiagnostic:item.prodatDiagnostic,prodatAperakText:item.prodatAperakText}))]
          const result=buildResult({canonical:base.canonical,policy:null,utiltsBusinessOutcome:null,syntaxDecision:'accepted',
            applicationDecision:'rejected',functionalDecision:'not_applicable',responsePlan,issues,
            prodatRegisterValidation:structural.evidence,prodatProcessingDisposition:registerFindings.disposition,
            prodatRegelMatning:base.prodatRegelMatning,sourceRules:[...base.sourceRules,'PRODAT26A:§2.2:Z04:210'],decisionTrace:[...base.decisionTrace,'Skyddad R210-avvisning; ingen operativ A-policy eller affärsauktoritet.'],syntax:base.validationReport.syntax})
          result.validationReport.rulePackEvidence={profileKey:witness.profileKey,messageProfileId:witness.messageProfileId,
            rulePackId:witness.rulePackId,sourceHash:witness.sourceHash,version:witness.version,snapshot:witness.snapshot}
          result.validationReport.fieldRuleSource='physical_R210_rejection_only'
          if(ownReceivedZ04RequiredStartRejection(result,message,actor,token)){
            const facet=buildReceivedProdatResponseValidation(message,result)
            if(facet){initialProdatResponseOwners.set(result,{sourceIdentity:prodatResponseSourceIdentity(message),decisionHash:evidenceHash(JSON.stringify(result)),facet});return result}
          }
        }
      }
    }
  }
  if(base.syntaxDecision==='accepted'&&!base.policy&&base.canonical.family==='PRODAT'&&base.canonical.messageCode==='Z04'
    &&['H','Z25'].includes(base.canonical.subtype??'')&&message.direction==='inbound'
    &&base.issues.some(item=>item.code==='CANONICAL_POLICY_RESOLUTION_FAILED'&&item.description==='prodat_bilateral_capability_required:Z04:H')){
    const input={rawSegments:base.canonical.rawSegments,una:base.canonical.una}
    const observed=projectProdatDiagnostics(observeReceivedZ04HRegister(input))
    if(observed.applicationErrors.length){
      const actor=facts.actorUserId
      if(actor){
        const token=await loadReceivedZ04HRegisterRejection(message,actor)
        const witness=token?readReceivedZ04HRegisterWitness(token,message,actor):null
        const structural=token&&witness?validateReceivedZ04HRegisterStructure(input):null
        if(token&&witness&&structural){
          const registerFindings=projectProdatDiagnostics(structural.issues),responsePlan=base.responsePlan.filter(plan=>plan.family==='CONTRL')
          addNegativeAperakIfAllowed({family:'PRODAT',code:'Z04',responsePlan,reason:'Eget andra register har ogiltigt fält 258.',applicationErrors:observed.applicationErrors})
          const issues=[...base.issues,...registerFindings.observations.map(item=>issue({layer:'application',severity:item.severity,code:item.code,
            title:item.title,description:item.description,source:'validateProdatRegisterPolicy',prodatDiagnostic:item.prodatDiagnostic,prodatAperakText:item.prodatAperakText}))]
          const result=buildResult({canonical:base.canonical,policy:null,utiltsBusinessOutcome:null,syntaxDecision:'accepted',
            applicationDecision:'rejected',functionalDecision:'not_applicable',responsePlan,issues,prodatRegisterValidation:structural.evidence,
            prodatProcessingDisposition:registerFindings.disposition,prodatRegelMatning:base.prodatRegelMatning,sourceRules:[...base.sourceRules,'PRODAT26A:§2.2:Z04:258'],
            decisionTrace:[...base.decisionTrace,'Skyddad fysisk 258-avvisning; ingen operativ H-policy eller affärsauktoritet.'],syntax:base.validationReport.syntax})
          result.validationReport.rulePackEvidence={profileKey:witness.profileKey,messageProfileId:witness.messageProfileId,
            rulePackId:witness.rulePackId,sourceHash:witness.sourceHash,version:witness.version,snapshot:witness.snapshot}
          result.validationReport.fieldRuleSource='physical_H258_rejection_only'
          if(ownReceivedZ04HRegisterRejection(result,message,actor,token)){
            const facet=buildReceivedProdatResponseValidation(message,result)
            if(facet){initialProdatResponseOwners.set(result,{sourceIdentity:prodatResponseSourceIdentity(message),decisionHash:evidenceHash(JSON.stringify(result)),facet});return result}
          }
        }
      }
    }
  }
  if(base.syntaxDecision==='accepted'&&!base.policy&&base.canonical.family==='PRODAT'&&base.canonical.messageCode==='Z04'
    &&['H','Z25'].includes(base.canonical.subtype??'')&&message.direction==='inbound'
    &&base.issues.some(item=>item.code==='CANONICAL_POLICY_RESOLUTION_FAILED'&&item.description==='prodat_bilateral_capability_required:Z04:H')){
    const input={rawSegments:base.canonical.rawSegments,una:base.canonical.una},observed=projectProdatDiagnostics(observeReceivedZ04HRequiredFields(input))
    if(observed.applicationErrors.length){
      const actor=facts.actorUserId
      if(actor){
        const token=await loadReceivedZ04HRequiredFieldRejection(message,actor),witness=token?readReceivedZ04HRequiredFieldWitness(token,message,actor):null
        if(token&&witness){
          const structural=validateReceivedZ04RequiredStartStructure(input),findings=projectProdatDiagnostics(structural.issues)
          const responsePlan=base.responsePlan.filter(plan=>plan.family==='CONTRL')
          addNegativeAperakIfAllowed({family:'PRODAT',code:'Z04',responsePlan,reason:'Eget obligatoriskt H-fält saknas.',applicationErrors:observed.applicationErrors})
          const result=buildResult({canonical:base.canonical,policy:null,utiltsBusinessOutcome:null,syntaxDecision:'accepted',
            applicationDecision:'rejected',functionalDecision:'not_applicable',responsePlan,
            issues:[...base.issues,...observed.observations.map(item=>issue({layer:'application',severity:item.severity,code:item.code,
              title:item.title,description:item.description,source:'PRODAT26A:§2.2:Z04:required',prodatDiagnostic:item.prodatDiagnostic,prodatAperakText:item.prodatAperakText}))],
            prodatRegisterValidation:structural.evidence,prodatProcessingDisposition:findings.disposition,
            prodatRegelMatning:base.prodatRegelMatning,sourceRules:[...base.sourceRules,'PRODAT26A:§2.2:Z04:210/260/226'],
            decisionTrace:[...base.decisionTrace,'Skyddad avvisning av egna obligatoriska H-fält; ingen operativ H-policy eller affärsauktoritet.'],syntax:base.validationReport.syntax})
          result.validationReport.rulePackEvidence={profileKey:witness.profileKey,messageProfileId:witness.messageProfileId,rulePackId:witness.rulePackId,
            sourceHash:witness.sourceHash,version:witness.version,snapshot:witness.snapshot}
          result.validationReport.fieldRuleSource='physical_H_required_rejection_only'
          if(ownReceivedZ04HRequiredFieldRejection(result,message,actor,token)){
            const facet=buildReceivedProdatResponseValidation(message,result)
            if(facet){initialProdatResponseOwners.set(result,{sourceIdentity:prodatResponseSourceIdentity(message),decisionHash:evidenceHash(JSON.stringify(result)),facet});return result}
          }
        }
      }
    }
  }
  if(base.syntaxDecision==='accepted'&&!base.policy&&base.canonical.family==='PRODAT'&&base.canonical.messageCode==='Z04'
    &&['H','Z25'].includes(base.canonical.subtype??'')&&message.direction==='inbound'
    &&base.issues.some(item=>item.code==='CANONICAL_POLICY_RESOLUTION_FAILED'&&item.description==='prodat_bilateral_capability_required:Z04:H')){
    const input={rawSegments:base.canonical.rawSegments,una:base.canonical.una},observed=projectProdatDiagnostics(observeReceivedZ04HStructuralFields(input))
    if(observed.applicationErrors.length){
      const actor=facts.actorUserId
      if(actor){
        const token=await loadReceivedZ04HStructuralFieldRejection(message,actor),witness=token?readReceivedZ04HStructuralFieldWitness(token,message,actor):null
        if(token&&witness){
          const structural=validateReceivedZ04RequiredStartStructure(input),findings=projectProdatDiagnostics(structural.issues)
          const responsePlan=base.responsePlan.filter(plan=>plan.family==='CONTRL')
          addNegativeAperakIfAllowed({family:'PRODAT',code:'Z04',responsePlan,reason:'Eget strukturfält i H-originalet är felaktigt.',applicationErrors:observed.applicationErrors})
          const result=buildResult({canonical:base.canonical,policy:null,utiltsBusinessOutcome:null,syntaxDecision:'accepted',
            applicationDecision:'rejected',functionalDecision:'not_applicable',responsePlan,
            issues:[...base.issues,...observed.observations.map(item=>issue({layer:'application',severity:item.severity,code:item.code,
              title:item.title,description:item.description,source:'PRODAT26A:§2.2:Z04:structural',prodatDiagnostic:item.prodatDiagnostic,prodatAperakText:item.prodatAperakText}))],
            prodatRegisterValidation:structural.evidence,prodatProcessingDisposition:findings.disposition,
            prodatRegelMatning:base.prodatRegelMatning,sourceRules:[...base.sourceRules,'PRODAT26A:§2.2:Z04:209/314'],
            decisionTrace:[...base.decisionTrace,'Skyddad avvisning av eget strukturfält i H-originalet; ingen operativ H-policy eller affärsauktoritet.'],syntax:base.validationReport.syntax})
          result.validationReport.rulePackEvidence={profileKey:witness.profileKey,messageProfileId:witness.messageProfileId,rulePackId:witness.rulePackId,
            sourceHash:witness.sourceHash,version:witness.version,snapshot:witness.snapshot}
          result.validationReport.fieldRuleSource='physical_H_structural_rejection_only'
          if(ownReceivedZ04HStructuralFieldRejection(result,message,actor,token)){
            const facet=buildReceivedProdatResponseValidation(message,result)
            if(facet){initialProdatResponseOwners.set(result,{sourceIdentity:prodatResponseSourceIdentity(message),decisionHash:evidenceHash(JSON.stringify(result)),facet});return result}
          }
        }
      }
    }
  }
  if (base.syntaxDecision === 'rejected' || !base.policy) return base
  if (base.policy.family === 'APERAK' || base.policy.family === 'CONTRL' || base.policy.family === 'UTILTS_ERR') {
    if(base.applicationDecision!=='accepted'){
      const findings=validateCanonicalAckGuide({policy:base.policy,rawPayload:message.raw_payload,rawSegments:base.canonical.rawSegments,una:base.canonical.una}).filter(entry=>entry.blocking||entry.severity==='error')
      // Only a version-dependent ERR reason can await original qualification.
      // Other malformed national structures remain rejected before source I/O.
      if(base.policy.family!=='UTILTS_ERR'||!findings.length||findings.some(entry=>entry.code!=='ACK_UTILTS_ERR_ORIGINAL_REASON_SCOPE_REQUIRED'))return base
    }
    try {
      const qualification=await readSourceBoundAckRulePackEvidence(message),{sourceMessage,evidence}=qualification
      const policy=sourceBoundAckCanonicalPolicy({qualification,policy:base.policy})
      const guideIssues=validateCanonicalAckGuide({policy,rawPayload:message.raw_payload,rawSegments:base.canonical.rawSegments,una:base.canonical.una,sourceRawPayload:sourceMessage.raw_payload})
      // A reason's admissibility belongs to the inherited original edition.
      // Reproject only the previous guide pass; syntax and other diagnostics
      // retain their original scope and cannot be cleared by this source read.
      const previousGuide=validateCanonicalAckGuide({policy:base.policy,rawPayload:message.raw_payload,rawSegments:base.canonical.rawSegments,una:base.canonical.una})
      const retainedIssues=base.issues.filter(entry=>!previousGuide.some(old=>entry.layer==='application'&&entry.code===old.code&&entry.description===old.description&&entry.source===base.policy!.guide.documentName))
      const issues=[...retainedIssues,...guideIssues.map(finding=>issue({layer:'application',severity:finding.severity,code:finding.code,title:finding.title,description:finding.description,source:policy.guide.documentName}))]
      const rejected=guideIssues.some(finding=>finding.blocking||finding.severity==='error')
      const applicationDecision:CanonicalDecisionState=rejected?'rejected':'accepted',functionalDecision:CanonicalDecisionState=rejected?'not_applicable':'accepted'
      const decisionTrace=[...base.decisionTrace,`Original ${sourceMessage.id}; oförändrat källpaket ${evidence.rulePackId}/${evidence.sourceHash}; originaledition ${policy.guide.guideRevision}.`]
      const sourceRules=[...base.sourceRules,`RULE_PACK_EVIDENCE:${evidence.profileKey}:${evidence.sourceHash}`]
      const rulePackEvidence={profileKey:evidence.profileKey,messageProfileId:evidence.messageProfileId,rulePackId:evidence.rulePackId,sourceHash:evidence.sourceHash,version:evidence.version,snapshot:{rulePack:evidence.snapshot.rulePack,messageProfile:evidence.snapshot.messageProfile,guideSources:evidence.snapshot.guideSources}}
      const responsePlan=[...base.responsePlan]
      if(!rejected&&message.direction==='inbound'&&policy.family==='UTILTS_ERR'&&policy.ackRule.applicationAck==='APERAK')responsePlan.push({family:'APERAK',outcome:'positive',bgm:'312',ftx:'OK',reason:'UTILTS-ERR följer originalets frysta anvisning; positiv APERAK kräver även den beständiga egna originalkorrelationen.'})
      return {...base,policy,applicationDecision,functionalDecision,responsePlan,issues,decisionTrace,sourceRules,validationReport:{...base.validationReport,canonicalPolicy:canonicalPolicyProjection(policy),applicationDecision,functionalDecision,responsePlan,issues,decisionTrace,sourceRules,rulePackEvidence,ackOriginalMessageId:sourceMessage.id,fieldRuleSource:'canonical_policy'}}
    } catch(error) {
      const failureDisposition=classifyEdielFailure(error),description=error instanceof Error?error.message:String(error)
      const issues=[...base.issues,issue({layer:'application',severity:'error',code:'CANONICAL_ACK_SOURCE_EVIDENCE_UNAVAILABLE',title:'Fryst kvittensursprung saknas',description,source:'readSourceBoundAckRulePackEvidence'})]
      const decisionTrace=[...base.decisionTrace,'Kvittensutfall hålls för lokal granskning; inget APERAK-fel fabriceras.']
      return {...base,applicationDecision:'manual_review',functionalDecision:'manual_review',issues,decisionTrace,validationReport:{...base.validationReport,applicationDecision:'manual_review',functionalDecision:'manual_review',issues,decisionTrace,failureDisposition}}
    }
  }
  if (base.policy.family !== 'PRODAT' && base.policy.family !== 'UTILTS') return base

  const selectedFamily=base.policy.family
  const selectedPolicy=base.policy
  let issuerIdentityAuthority:UtiltsIssuerIdentityAuthority|undefined
  let periodicReasonAuthority:PeriodicReasonAuthority|undefined
  let initialUtiltsRuntime:UtiltsRuntimeResult|undefined
  const deferUtilts=decisionOptions.deferInitialUtiltsRuntime===true&&selectedPolicy.family==='UTILTS'&&message.direction==='inbound'
  // Only a failure after both authority reads may leave a deferred no-witness
  // owner. A *_read_scope_invalid (or other) authority failure keeps the old
  // outcome: no owner, so finalize refuses and no ACK or effect follows.
  let deferredAuthoritiesRead=false
  try {
    if(deferUtilts){
      const policy=selectedPolicy
      issuerIdentityAuthority=await readUtiltsIssuerIdentityAuthority({message,policy,reviewOnFailure:true})
      periodicReasonAuthority=await readPeriodicReasonAuthority({message,policy})
      deferredAuthoritiesRead=true
      // The deferred final evaluation reads these logg-rule prefetches synchronously.
      await forhamtaUtiltsBilateraltAvtal(message).catch(() => null)
      const decisionTrace=[...base.decisionTrace,'UTILTS-runtime skjuts upp till anroparens enda utvärdering på projicerade fakta.']
      const matning=base.prodatRegelMatning
      base={...base,decisionTrace,validationReport:{...base.validationReport,decisionTrace}}
      // Spridningen tappar den icke-uppräkningsbara logg-mätningen; den följer det uppskjutna beslutet.
      attachProdatRegelMatning(base,matning)
    } else if(selectedPolicy.family==='UTILTS'&&message.direction==='inbound'){
      const policy=selectedPolicy
      issuerIdentityAuthority=await readUtiltsIssuerIdentityAuthority({message,policy,reviewOnFailure:true})
      periodicReasonAuthority=await readPeriodicReasonAuthority({message,policy})
      const responsePlan=[...base.responsePlan],issues=[...base.issues],sourceRules=[...base.sourceRules],decisionTrace=[...base.decisionTrace]
      // The effect path reuses this runtime (steg 8), so the asynchronous logg-rule
      // prefetches it reads synchronously are made before the one evaluation.
      await forhamtaUtiltsBilateraltAvtal(message).catch(() => null)
      initialUtiltsRuntime=runUtiltsRuntimeForMessage(message,{canonicalPolicy:policy,issuerIdentityAuthority,periodicReasonAuthority})
      const utilts=resolveUtiltsDecision({message,policy,runtime:initialUtiltsRuntime,issuerIdentityAuthority,periodicReasonAuthority,responsePlan,issues,sourceRules,decisionTrace})
      base=buildResult({canonical:base.canonical,policy,utiltsBusinessOutcome:utilts.businessOutcome,
        utiltsFunctionalValidation:utilts.utiltsFunctionalValidation,utiltsHeaderValidation:utilts.utiltsHeaderValidation,utiltsTransactionValidation:utilts.utiltsTransactionValidation,
        syntaxDecision:base.syntaxDecision,applicationDecision:utilts.applicationDecision,functionalDecision:utilts.functionalDecision,
        responsePlan,issues,sourceRules,decisionTrace,syntax:base.validationReport.syntax})
    }
    const evidence = await resolveCanonicalRulePack({
      family: selectedFamily,
      messageCode: selectedPolicy.code,
      transactionSubtype: selectedPolicy.subtype,
      applicationReference: selectedPolicy.applicationReference,
      direction: message.direction,
      businessDate: selectedPolicy.referenceDate,
      canonicalPolicy: selectedPolicy,
      requireBuilder: false,
      requireStateMachine: true,
    })
    const sourceRules = [...base.sourceRules, `RULE_PACK_EVIDENCE:${evidence.profileKey}:${evidence.sourceHash}`]
    const decisionTrace = [...base.decisionTrace, `DB evidence verifierad för source-owned policy: ${evidence.profileKey}.`]
    const validationReport = {
      ...base.validationReport,
      sourceRules,
      decisionTrace,
      rulePackEvidence: {
        profileKey: evidence.profileKey,
        ...(evidence.databaseProfileKey !== undefined ? {databaseProfileKey: evidence.databaseProfileKey} : {}),
        messageProfileId: evidence.messageProfileId,
        rulePackId: evidence.rulePackId,
        sourceHash: evidence.sourceHash,
        version: evidence.originalVersion,
        snapshot: evidence.originalSnapshot,
      },
      fieldRuleSource: 'canonical_policy',
    }
    const resolved={ ...base, sourceRules, decisionTrace, validationReport }
    // Spridningen tappar den icke-uppräkningsbara logg-mätningen (även mottagen Z02 med
    // tillgänglig adresskälla och Z04H med bilateral förmåga); den följer det slutliga beslutet.
    attachProdatRegelMatning(resolved,base.prodatRegelMatning)
    if(selectedPolicy.family==='PRODAT'){const facet=buildReceivedProdatResponseValidation(message,resolved);if(facet)initialProdatResponseOwners.set(resolved,{sourceIdentity:prodatResponseSourceIdentity(message),decisionHash:evidenceHash(JSON.stringify(resolved)),facet})}
    if(selectedPolicy.family==='PRODAT'&&base.syntaxDecision==='accepted'&&base.prodatApplicationValidation&&message.raw_payload){
      const facet=bindReceivedProdatApplicationObjects({...base.prodatApplicationValidation,sourcePayloadHash:evidenceHash(message.raw_payload)},message.raw_payload)
      if(facet)initialProdatApplicationOwners.set(resolved,{sourceIdentity:prodatResponseSourceIdentity(message),decisionHash:evidenceHash(JSON.stringify(resolved)),facet})
    }
    if(selectedPolicy.family==='PRODAT'&&base.syntaxDecision==='accepted'&&base.prodatSourceFunctionValidation&&message.raw_payload){
      const facet=bindReceivedProdatSourceFunction(base.prodatSourceFunctionValidation,message.raw_payload)
      if(facet)initialProdatSourceFunctionOwners.set(resolved,{sourceIdentity:prodatResponseSourceIdentity(message),decisionHash:evidenceHash(JSON.stringify(resolved)),facet})
    }
    if(selectedPolicy.family==='UTILTS'&&base.syntaxDecision==='accepted')initialUtiltsOwners.set(resolved,{sourceIdentity:immutableUtiltsSourceIdentity(message),decisionHash:evidenceHash(JSON.stringify(resolved)),policy:selectedPolicy,hasWitness:true,issuerIdentityAuthority,periodicReasonAuthority,runtime:initialUtiltsRuntime})
    if(deferUtilts)deferredInitialUtiltsDecisions.add(resolved)
    return resolved
  } catch (error) {
    const description = error instanceof Error ? error.message : String(error)
    const issues = [
      ...base.issues,
      issue({
        layer: 'application',
        severity: 'error',
        code: 'CANONICAL_RULE_PACK_EVIDENCE_NOT_ACTIVE',
        title: 'Canonical runtime-evidence saknas',
        description,
        source: 'resolveCanonicalRulePack',
      }),
    ]
    // Retain independently source-qualified syntax/national negatives. The
    // local incident supplies no national code and never authorizes a positive
    // response or business effect. Typed P diagnostics preserve exact own scope.
    const responsePlan = base.responsePlan.filter(response => response.family === 'CONTRL'
      || response.family === 'APERAK' && response.outcome === 'negative'
        && Boolean(response.applicationErrors?.length)
        && response.applicationErrors!.every(isQualifiedProdatApplicationError))
    const failureDisposition=classifyEdielFailure(error)
    const prodatProcessingDisposition:ProdatProcessingDisposition|undefined=selectedFamily==='PRODAT'
      ? {kind:'internal_review',reasons:[
        ...(base.prodatProcessingDisposition?.reasons??[]),
        {code:'code' in failureDisposition?failureDisposition.code:'CANONICAL_RULE_PACK_EVIDENCE_NOT_ACTIVE',sourceRule:'OPS-05',reason:description},
      ]}
      : undefined
    const decisionTrace = [...base.decisionTrace, `DB evidence gate: blockerad (${description}).`]
    const validationReport = {
      ...base.validationReport,
      ...(prodatProcessingDisposition?{prodatProcessingDisposition}:{}),
      applicationDecision: 'manual_review',
      functionalDecision: 'manual_review',
      failureDisposition,
      issues,
      responsePlan,
      decisionTrace,
      fieldRuleSource: 'canonical_policy',
    }
    const held:CanonicalRuntimeDecision={
      ...base,
      ...(prodatProcessingDisposition?{prodatProcessingDisposition}:{}),
      applicationDecision: 'manual_review',
      functionalDecision: 'manual_review',
      issues,
      responsePlan,
      decisionTrace,
      validationReport,
    }
    attachProdatRegelMatning(held,base.prodatRegelMatning)
    if(description.startsWith('canonical_source_direction_not_allowed:'))evidenceGateBlockedDecisions.add(held)
    if(selectedPolicy.family==='UTILTS'&&base.syntaxDecision==='accepted'&&base.utiltsTransactionValidation
      &&base.utiltsTransactionValidation.transactions.every(transaction=>transaction.disposition!=='accepted')) {
      initialUtiltsOwners.set(held,{sourceIdentity:immutableUtiltsSourceIdentity(message),decisionHash:evidenceHash(JSON.stringify(held)),policy:selectedPolicy,hasWitness:false,issuerIdentityAuthority,periodicReasonAuthority,runtime:initialUtiltsRuntime})
    } else if(deferUtilts&&deferredAuthoritiesRead&&base.syntaxDecision==='accepted') {
      // No witness: finalize refuses any accepted transaction of the one
      // deferred evaluation and keeps every other outcome in manual review.
      initialUtiltsOwners.set(held,{sourceIdentity:immutableUtiltsSourceIdentity(message),decisionHash:evidenceHash(JSON.stringify(held)),policy:selectedPolicy,hasWitness:false,issuerIdentityAuthority,periodicReasonAuthority})
    }
    // Only a decision that would have evaluated (both authorities read for these
    // exact bytes) is marked deferred. An authority failure, e.g. a read whose
    // locked source bytes differ from the bytes read upstream, ran no runtime on
    // the old path either: it has no owner and no receipt-hold substitute, so the
    // processor reaches finalize and refuses before any ACK, completion or sink.
    if(deferUtilts&&deferredAuthoritiesRead)deferredInitialUtiltsDecisions.add(held)
    return held
  }
}
