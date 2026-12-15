import { prodatRegisterFieldScope } from '@/lib/ediel/prodat/prodatFaltPlacering'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { resolveProdatRegisterConditionFacts } from '@/lib/ediel/prodat/prodatRegisterEvidence'
// lib/ediel/prodat/engine.ts

import type {
  ProdatEngineAckExpectation,
  ProdatEngineInput,
  ProdatEnginePortalSnapshot,
  ProdatEngineRenderResult,
  ProdatLegacyAdapterContext,
} from '@/lib/ediel/prodat/types'
import { buildZ01Segments } from '@/lib/ediel/prodat/builders/z01'
import { buildZ02Segments } from '@/lib/ediel/prodat/builders/z02'
import { buildZ03Segments } from '@/lib/ediel/prodat/builders/z03'
import { buildZ04Segments } from '@/lib/ediel/prodat/builders/z04'
import { buildZ05Segments } from '@/lib/ediel/prodat/builders/z05'
import { buildZ06Segments } from '@/lib/ediel/prodat/builders/z06'
import { buildZ08Segments } from '@/lib/ediel/prodat/builders/z08'
import { buildZ09Segments } from '@/lib/ediel/prodat/builders/z09'
import { buildZ10Segments } from '@/lib/ediel/prodat/builders/z10'
import { buildZ13Segments } from '@/lib/ediel/prodat/builders/z13'
import { buildZ14Segments } from '@/lib/ediel/prodat/builders/z14'
import { buildZ15Segments } from '@/lib/ediel/prodat/builders/z15'
import { buildZ18Segments } from '@/lib/ediel/prodat/builders/z18'
import { prodatMessageTypeToken } from '@/lib/ediel/prodat/registry'
import {
  resolveCanonicalEdielPolicy,
  type CanonicalEdielPolicy,
} from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { validateCanonicalPolicyFields } from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator'

export type {
  ProdatEngineAckExpectation,
  ProdatEngineActorContext,
  ProdatEngineCode,
  ProdatEngineDiagnostics,
  ProdatEngineInput,
  ProdatEngineMode,
  ProdatEnginePortalSnapshot,
  ProdatEngineProductionContext,
  ProdatEngineRenderResult,
  ProdatEngineRouteContext,
  ProdatEngineValidationIssue,
  ProdatEngineVersionContext,
  ProdatLegacyAdapterContext,
} from '@/lib/ediel/prodat/types'

export class ProdatRenderValidationError extends Error {
  readonly issues: ProdatEngineRenderResult['issues']

  constructor(input: ProdatEngineInput, issues: ProdatEngineRenderResult['issues']) {
    super(`prodat_render_blocked:${input.code}:${issues.map((issue) => issue.code).join(',')}`)
    this.name = 'ProdatRenderValidationError'
    this.issues = issues
  }
}

const BUILDERS = {
  Z01: buildZ01Segments,
  Z02: buildZ02Segments,
  Z03: buildZ03Segments,
  Z04: buildZ04Segments,
  Z05: buildZ05Segments,
  Z06: buildZ06Segments,
  Z08: buildZ08Segments,
  Z09: buildZ09Segments,
  Z10: buildZ10Segments,
  Z13: buildZ13Segments,
  Z14: buildZ14Segments,
  Z15: buildZ15Segments,
  Z18: buildZ18Segments,
} satisfies Record<ProdatEngineInput['code'], typeof buildZ09Segments>

function policyReferenceDate(input: ProdatEngineInput): string {
  return currentStockholmCalendarDate(input.generatedAt)
}

function resolveRenderPolicy(input: ProdatEngineInput): CanonicalEdielPolicy {
  const subtypeSource = input.variant
    ?? input.context.reasonForTransaction
    ?? input.context.contractClosureReason
    ?? null

  return resolveCanonicalEdielPolicy({
    family: 'PRODAT',
    messageCode: input.code,
    subtypeOrReasonCode: subtypeSource,
    direction: 'outbound',
    referenceDate: policyReferenceDate(input),
    applicationReference: input.route.applicationReference ?? null,
    businessContext: input.context.businessContext ?? null,
    bilateralCapabilityVerified: input.context.bilateralCapabilityVerified ?? undefined,
    prodatDependentFacts: {
      market: 'electricity',
      ...resolveProdatRegisterConditionFacts(input.context.dependentConditionFacts,input.portalSnapshot),
    },
    mode: input.mode === 'production' ? 'send' : 'catalog_evidence',
  })
}

function ackExpectationFromPolicy(policy: CanonicalEdielPolicy): ProdatEngineAckExpectation {
  const requiresContrl = policy.ackRule.technicalAck === 'CONTRL'
  const requiresAperak = policy.ackRule.applicationAck === 'APERAK' || policy.ackRule.applicationAck === 'transactional'
  return {
    requiresContrl,
    requiresAperak,
    contrlStatus: requiresContrl ? 'pending' : 'not_required',
    aperakStatus: requiresAperak ? 'pending' : 'not_required',
    utiltsErrStatus: 'not_required',
    ackDueAt: null,
  }
}

function canonicalizeEngineInput(input: ProdatEngineInput, policy: CanonicalEdielPolicy): ProdatEngineInput {
  return {
    ...input,
    variant: policy.subtype,
    route: {
      ...input.route,
      applicationReference: policy.applicationReference,
    },
    context: {
      ...input.context,
      reasonForTransaction: policy.transactionReasonCode,
    },
  }
}

export function renderProdat(input: ProdatEngineInput): ProdatEngineRenderResult {
  const policy = resolveRenderPolicy(input)
  const canonicalInput = canonicalizeEngineInput(input, policy)
  const builder = BUILDERS[canonicalInput.code]

  // `policy` is an intentional runtime-only extension passed through the thin
  // per-code wrappers to profileRenderer. The wrappers do not own protocol rules.
  const builderInput = {
    context: canonicalInput.context,
    portalSnapshot: canonicalInput.portalSnapshot ?? null,
    generatedAt: canonicalInput.generatedAt,
    mode: canonicalInput.mode,
    variant: canonicalInput.variant ?? null,
    routeDecisionReason: canonicalInput.route.routeDecisionReason ?? null,
    selectedVersion: canonicalInput.version.selectedVersion,
    acceptedVersions: canonicalInput.version.acceptedVersions ?? [],
    policy,
  }
  const result = builder(builderInput)
  const policyFieldIssues = validateCanonicalPolicyFields({
    policy,
    rawSegments: result.segments,
    scope: 'dependent_only',
  })

  // The profile renderer and the dependent pass both validate local registers.
  // Match copies one for one, preserving repeated errors on separate lines and
  // the full rulebook evidence in diagnostics.
  const keyOf = (issue: ProdatEngineRenderResult['issues'][number]) =>
    JSON.stringify([issue.severity, issue.code, issue.title, issue.description])
  const displayed = new Map<string, number>()
  for (const issue of result.issues) {
    const key = keyOf(issue)
    displayed.set(key, (displayed.get(key) ?? 0) + 1)
  }
  const additionalIssues = policyFieldIssues.filter(issue => {
    const diagnostic = issue.prodatDiagnostic
    if (diagnostic?.kind !== 'field' || prodatRegisterFieldScope(diagnostic.fieldNumber) !== 'local') return true
    const key = keyOf(issue)
    const copies = displayed.get(key) ?? 0
    if (!copies) return true
    displayed.set(key, copies - 1)
    return false
  })

  const rendered: ProdatEngineRenderResult = {
    ...result,
    ackExpectation: ackExpectationFromPolicy(policy),
    issues: [
      ...result.issues,
      ...additionalIssues.map((issue) => ({
        severity: issue.severity,
        code: issue.code,
        title: issue.title,
        description: issue.description,
      })),
    ],
    diagnostics: {
      ...result.diagnostics,
      profileKey: policy.profileKey,
      rulebookProcessGroup: policy.processGroup,
      rulebookApplicationReference: policy.applicationReference,
      rulebookIssues: policyFieldIssues as unknown as Array<Record<string, unknown>>,
      canonicalPolicySourceTrace: policy.sourceTrace as unknown as Array<Record<string, unknown>>,
      dependentConditionStatuses: result.diagnostics.dependentConditionStatuses
        ?? policy.prodatDependentConditions as unknown as Array<Record<string, unknown>>,
    },
  }

  const blockingIssues = rendered.issues.filter((issue) => issue.severity === 'error')
  if (canonicalInput.mode === 'production' && blockingIssues.length > 0) {
    throw new ProdatRenderValidationError(canonicalInput, blockingIssues)
  }

  return rendered
}

/**
 * NAD+FR for the legacy adapter. A send-mode call (no portal snapshot) must
 * carry the legal sender and otherwise stops. The only caller rendering a test
 * message without one is the AGT adapter (lib/ediel/testing/agtEngine.ts, pinned
 * by the DB01 native lock), whose UNB sender is the tenant's own AGT actor; it
 * keeps that actor until AGT gets the ombud envelope (correction plan steps 4
 * and 12). Every other renderer requires legalSenderId by type.
 */
function legacyAdapterLegalSenderId(input: { context: ProdatLegacyAdapterContext; portalSnapshot?: ProdatEnginePortalSnapshot }): string {
  const legalSenderId = input.context.legalSenderId
  if (legalSenderId == null && input.portalSnapshot) return input.context.senderEdielId
  if (!legalSenderId?.trim()) throw new Error(`prodat_legal_sender_required:${input.context.code}`)
  return legalSenderId
}

/** Legacy-compatible adapter. Guide/version and Application Reference are
 * resolved through the same canonical policy used by the production renderer. */
export function renderProdat26A(input: {
  context: ProdatLegacyAdapterContext
  portalSnapshot?: ProdatEnginePortalSnapshot
  generatedAt?: Date
}): ProdatEngineRenderResult {
  const context = { ...input.context, legalSenderId: legacyAdapterLegalSenderId(input) }
  const generatedAt = input.generatedAt ?? new Date()
  const previewPolicy = resolveCanonicalEdielPolicy({
    family: 'PRODAT',
    messageCode: context.code,
    subtypeOrReasonCode: context.reasonForTransaction ?? context.contractClosureReason ?? null,
    direction: 'outbound',
    referenceDate: currentStockholmCalendarDate(generatedAt),
    businessContext: context.businessContext ?? null,
    bilateralCapabilityVerified: context.bilateralCapabilityVerified ?? undefined,
    prodatDependentFacts: {
      market: 'electricity',
      ...resolveProdatRegisterConditionFacts(context.dependentConditionFacts,input.portalSnapshot),
    },
    mode: input.portalSnapshot ? 'catalog_evidence' : 'send',
  })
  const selectedVersion = previewPolicy.associationAssignedCode
  if (!selectedVersion) throw new Error(`canonical_prodat_association_missing:${context.code}`)

  return renderProdat({
    code: context.code,
    mode: input.portalSnapshot ? 'test' : 'production',
    actor: {
      senderEdielId: context.senderEdielId,
      receiverEdielId: context.receiverEdielId,
    },
    route: {
      applicationReference: previewPolicy.applicationReference,
    },
    version: {
      selectedVersion,
      messageTypeToken: prodatMessageTypeToken(selectedVersion),
      acceptedVersions: [...new Set([
        selectedVersion,
        ...previewPolicy.acceptedOutboundGuides.map((guide) => guide.associationAssignedCode).filter((value): value is string => Boolean(value)),
      ])],
    },
    context,
    portalSnapshot: input.portalSnapshot ?? null,
    generatedAt,
  })
}
