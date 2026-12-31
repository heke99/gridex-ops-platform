import { routeScopeForProcess } from '@/lib/ediel/routeMatrix'
// Bridges outbound EDIFACT builders to the hardened route decision engine.

import { canonicalEdielActorRole } from '@/lib/ediel/actorRole'
import { processActorRole, type EdielActorRole } from '@/lib/ediel/core/marketRole'
import { canonicalUtiltsProfileForMessage } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { resolveApplicationReference } from '@/lib/ediel/core/applicationReferenceResolver'
import { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernel'
import { resolveCanonicalOutboundVersion } from '@/lib/ediel/core/versionRegistry'
import { resolveEdielRoute } from '@/lib/routes/routeDecisionEngine'
import type { BusinessProcess, RouteDecisionIssue, RouteDecisionOutput } from '@/lib/routes/routeDecisionTypes'
import type { CanonicalRouteRequestType } from '@/lib/ediel/core/routeRegistry'
import type { EdielEnvironment, EdielMessageFamily, EdielMessageStandard } from '@/lib/ediel/types'
import type { GridOwnerRow } from '@/lib/masterdata/types'

type CanonicalOutboundContext = Awaited<ReturnType<typeof resolveCanonicalOutboundContext>>

export type DecisionBackedOutboundContext = CanonicalOutboundContext & {
  routeDecision: RouteDecisionOutput
}

function issueText(issue: RouteDecisionIssue): string {
  return `${issue.code}: ${issue.message}`
}

export class RouteDecisionBlockedError extends Error {
  readonly decision: RouteDecisionOutput

  constructor(decision: RouteDecisionOutput) {
    super(['Ediel-routing blockerades av backend route engine.', ...decision.blockingReasons.map(issueText)].join(' '))
    this.name = 'RouteDecisionBlockedError'
    this.decision = decision
  }
}

function nonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function payloadString(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key]
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function declaredValue(payload: Record<string, unknown>, key: string, alias: string): string | null {
  const first = payloadString(payload, key)
  const second = payloadString(payload, alias)
  if (first && second && !sameToken(first, second)) throw new Error(`canonical_route_payload_conflict:${key}`)
  return first ?? second
}

function verifiedRole(reference: string, payload: Record<string, unknown>): EdielActorRole {
  const role = processActorRole(reference)
  if (!role) throw new Error(`canonical_outbound_process_role_unresolved:${reference}`)
  for (const key of ['actorRole', 'actor_role', 'marketRole', 'market_role']) {
    const declared = payload[key]
    if (declared != null && canonicalEdielActorRole(declared) !== canonicalEdielActorRole(role)) {
      throw new Error(`canonical_actor_role_mismatch:${key}`)
    }
  }
  return role
}

function sameToken(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = nonEmpty(a)?.toUpperCase() ?? null
  const right = nonEmpty(b)?.toUpperCase() ?? null
  return Boolean(left && right && left === right)
}

export async function resolveDecisionBackedOutboundContext(params: {
  requestType: CanonicalRouteRequestType
  businessProcess?: BusinessProcess
  messageFamily: EdielMessageFamily | string
  messageCode?: string | null
  gridOwner?: GridOwnerRow | null
  preferredRouteId?: string | null
  companyId: string
  customerId?: string | null
  siteId?: string | null
  meteringPointId?: string | null
  supplierSwitchRequestId?: string | null
  dataRequestId?: string | null
  outboundRequestId?: string | null
  inboundMessageId?: string | null
  environment: EdielEnvironment
  messageStandard?: EdielMessageStandard
  actorUserId?: string | null
  payload?: Record<string, unknown>
}): Promise<DecisionBackedOutboundContext> {
  const businessProcess = params.businessProcess ?? (params.requestType as BusinessProcess)
  const payload = params.payload ?? {}
  const family = String(params.messageFamily ?? '')
    .trim()
    .toUpperCase()
  const code = nonEmpty(params.messageCode)
  const standard = params.messageStandard ?? 'edifact'
  const canonicalBusinessFamily = standard === 'edifact' && (family === 'PRODAT' || family === 'UTILTS')
  const supplied = canonicalBusinessFamily
    ? declaredValue(payload, 'applicationReference', 'application_reference')
    : null
  const requestedMessageCode =
    family === 'UTILTS' && canonicalBusinessFamily
      ? declaredValue(payload, 'requestedMessageCode', 'requested_message_code')
      : null

  function selectProcess(reference: string | null) {
    const applicationReference = resolveApplicationReference({
      messageFamily: family,
      businessCode: code,
      requestedMessageCode,
      routeProfile: reference ? { applicationReference: reference } : null,
    })
    if (reference && !sameToken(reference, applicationReference)) {
      throw new Error(`canonical_application_reference_mismatch:payload:${reference}:${applicationReference}`)
    }
    return { applicationReference, actorRole: verifiedRole(applicationReference, payload) }
  }

  // Select before route lookup only when policy can resolve a unique
  // reference. An E73 requesting E66 still needs the exact field 311.
  let initial: ReturnType<typeof selectProcess> | null = null
  if (canonicalBusinessFamily) {
    if (!code) throw new Error(`canonical_message_code_required:${family}`)
    if (family === 'PRODAT' || supplied) {
      initial = selectProcess(supplied)
    } else if (requestedMessageCode || canonicalUtiltsProfileForMessage(code)?.scope !== 'request') {
      try {
        initial = selectProcess(null)
      } catch (error) {
        // Only a missing explicit F311 may be supplied by the selected route.
        if (!(error instanceof Error && /^utilts_application_reference_explicit_value_required:[A-Z0-9]+$/.test(error.message))) throw error
      }
    }
  }

  const decision = await resolveEdielRoute({
    companyId: params.companyId,
    customerId: params.customerId ?? null,
    siteId: params.siteId ?? null,
    meteringPointId: params.meteringPointId ?? null,
    gridOwnerId: params.gridOwner?.id ?? null,
    businessProcess,
    messageFamily: params.messageFamily,
    messageCode: params.messageCode ?? null,
    environment: params.environment,
    preferredRouteId: params.preferredRouteId ?? null,
    supplierSwitchRequestId: params.supplierSwitchRequestId ?? null,
    dataRequestId: params.dataRequestId ?? null,
    outboundRequestId: params.outboundRequestId ?? null,
    inboundMessageId: params.inboundMessageId ?? null,
    actorUserId: params.actorUserId ?? null,
    // A derived process selects the role, not an actor default. Only a
    // caller-supplied reference should filter sender settings by reference.
    payload: initial
      ? {
          ...payload,
          actorRole: initial.actorRole,
          ...(supplied ? { applicationReference: initial.applicationReference } : {}),
        }
      : payload,
  })

  if (decision.blockingReasons.length > 0 || decision.decisionStatus === 'blocked') {
    throw new RouteDecisionBlockedError(decision)
  }

  if (!decision.communicationRouteId) {
    throw new Error('Ediel-routing saknar aktiv route. Skapa eller aktivera route innan EDIFACT byggs.')
  }
  if (!nonEmpty(decision.senderEdielId)) throw new Error('Bolaget saknar Ediel-ID för vald miljö.')
  if (!nonEmpty(decision.receiverEdielId)) {
    throw new Error('Ediel-routing saknar mottagande Ediel-ID. Välj nätägare eller motpart innan EDIFACT byggs.')
  }

  const decisionReference = nonEmpty(decision.applicationReference)
  if (initial && decisionReference && !sameToken(decisionReference, initial.applicationReference)) {
    throw new Error(
      `canonical_application_reference_mismatch:route_decision:${decisionReference}:${initial.applicationReference}`,
    )
  }
  const selected = initial ?? (canonicalBusinessFamily && decisionReference ? selectProcess(decisionReference) : null)

  const canonical = await resolveCanonicalOutboundContext({
    requestType: params.requestType,
    gridOwner: params.gridOwner ?? null,
    preferredRouteId: decision.communicationRouteId,
    companyId: params.companyId,
    environment: params.environment,
    messageStandard: standard,
    ...(selected ? { applicationReference: selected.applicationReference } : {}),
  })

  if (params.environment === 'production' && family === 'PRODAT' && standard === 'edifact' &&
      code && ['Z01','Z03'].includes(code.toUpperCase()) && (canonical.route?.grid_owner_id || canonical.routeRuntime?.grid_owner_id)) {
    const expectedScope = routeScopeForProcess({ messageFamily: family, messageCode: code })
    if (!expectedScope || canonical.route?.route_scope !== expectedScope || canonical.routeRuntime?.route_scope !== expectedScope ||
        canonical.route.grid_owner_id !== canonical.routeRuntime.grid_owner_id ||
        (params.gridOwner?.id && params.gridOwner.id !== canonical.route.grid_owner_id) ||
        (params.preferredRouteId && params.preferredRouteId !== canonical.route.id)) {
      throw new Error('Nätägarens väg stämmer inte med meddelandet. Kontrollera vald väg.')
    }
  }

  let authoritativeApplicationReference: string | null = null
  let authoritativeVersion: string | null = null

  if (canonicalBusinessFamily && code) {
    // canonical.applicationReference may fall back to an actor default.
    // Only the configured route itself can supply a still-missing field 311.
    const process = selected ?? selectProcess(nonEmpty(canonical.routeRuntime?.application_reference))
    authoritativeApplicationReference = process.applicationReference

    // Keep explicit sender restrictions binding even if selection used
    // only the role. A default for another family is not a restriction.
    const setting: Record<string, unknown> = canonical.actor?.actor ?? {}
    const metadata = setting.metadata
    const settingReference =
      metadata && typeof metadata === 'object' && 'application_reference' in metadata
        ? payloadString(metadata, 'application_reference')
        : null
    for (const [source, declared] of [
      ['actor', payloadString(setting, 'application_reference')],
      ['actor_metadata', settingReference],
      ['route_context', canonical.applicationReference],
      // Explicit references take priority in routeRegistry. Check the
      // underlying profile too, before accepting that effective value.
      ['route_profile', canonical.routeRuntime?.application_reference],
    ] as const) {
      if (family === 'UTILTS' && source.startsWith('actor') && /^23-(DDQ|DGI)-PRODAT$/i.test(declared ?? '')) continue
      if (nonEmpty(declared) && !sameToken(declared, authoritativeApplicationReference)) {
        throw new Error(
          `canonical_application_reference_mismatch:${source}:${declared}:${authoritativeApplicationReference}`,
        )
      }
    }

    const role = process.actorRole
    const evidence = decision.payload.route_decision_evidence as Record<string, unknown> | undefined
    const settingId = evidence && payloadString(evidence, 'sender_settings_id')
    if (role !== canonical.actor.actorRole || (settingId && settingId !== canonical.actor.actor.id)) {
      throw new Error(`canonical_actor_setting_mismatch:${role}`)
    }
    // Sender settings describe the legal actor. The authenticated
    // canonical context supplies UNB, including any transport agent.
    const expectedSender =
      evidence?.sender_ediel_id_source === 'actor_settings'
        ? canonical.actor.legalActorEdielId
        : canonical.senderEdielId
    if (!sameToken(decision.senderEdielId, expectedSender)) {
      throw new Error(`canonical_outbound_sender_identity_mismatch:${role}`)
    }

    authoritativeVersion = await resolveCanonicalOutboundVersion({
      family,
      code,
      standard,
      environment: params.environment,
    })
    if (!authoritativeVersion) throw new Error(`canonical_message_version_missing:${family}:${code}`)
  }

  // routeDecisionEngine already resolves the UTILTS-specific and shared
  // addresses. The legacy actor fallback gives PRODAT precedence.
  const utilts = canonicalBusinessFamily && family === 'UTILTS'
  const senderSubAddress = utilts
    ? nonEmpty(decision.senderSubAddress)
    : (decision.senderSubAddress ?? canonical.senderSubAddress)
  let receiverSubAddress = decision.receiverSubAddress ?? canonical.receiverSubAddress
  if (utilts) {
    // routeRegistry already resolves receiver_message_subaddress before
    // shared addresses. Use the same receiver as the outbox contract.
    const configured = nonEmpty(canonical.receiverMessageSubAddress) ?? nonEmpty(canonical.receiverSubAddress)
    const resolved = nonEmpty(decision.receiverSubAddress)
    if (canonical.subaddressRequired && !configured) {
      throw new Error('Route saknar registrerad mottagarsubadress för UTILTS.')
    }
    if (configured && resolved && !sameToken(configured, resolved)) {
      throw new Error('canonical_receiver_subaddress_mismatch:UTILTS')
    }
    receiverSubAddress = configured ?? resolved
  }

  const ignoredRouteVersion =
    authoritativeVersion &&
    nonEmpty(decision.messageVersion) &&
    !sameToken(decision.messageVersion, authoritativeVersion)
      ? ` Route-version ${decision.messageVersion} ignorerades; canonical runtime kräver ${authoritativeVersion}.`
      : ''

  return {
    ...canonical,
    companyId: params.companyId,
    senderEdielId: canonicalBusinessFamily
      ? canonical.senderEdielId
      : (decision.senderEdielId ?? canonical.senderEdielId),
    senderSubAddress,
    receiverEdielId: decision.receiverEdielId ?? canonical.receiverEdielId,
    receiverName: payloadString(decision.payload, 'selected_grid_owner_name') ?? canonical.receiverName,
    receiverSubAddress,
    applicationReference:
      authoritativeApplicationReference ?? decision.applicationReference ?? canonical.applicationReference,
    defaultMessageVersion: authoritativeVersion ?? canonical.defaultMessageVersion,
    routeDecisionReason: [
      canonical.routeDecisionReason,
      `Backend route engine valde ${decision.receiverSource ?? 'okänd mottagarkälla'}${
        decision.dynamicReceiverStrategy ? ` via ${decision.dynamicReceiverStrategy}` : ''
      }.${ignoredRouteVersion}`,
    ].join(' '),
    routeDecision: decision,
  }
}
