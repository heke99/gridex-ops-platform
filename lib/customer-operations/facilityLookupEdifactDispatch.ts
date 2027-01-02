import {readZ01OriginalForRequest} from '@/lib/ediel/prodat/z01OriginalReplay'
import {allocateZ01WireReferences} from '@/lib/ediel/prodat/z01WireReferences'
import { randomUUID } from 'node:crypto'
import { createOutboundRequest } from '@/lib/cis/db'
import { resolvePlatformGridOwnerByAnyId, verifiedIntakeGridOwners } from '@/lib/grid-owners/platformGridOwnerResolver'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { evaluateCustomerProcessRouteReadiness } from '@/lib/customer-operations/customerProcessRouteReadiness'
import { emitCustomerOperationEvent } from '@/lib/customers/customerOperationEvents'
import { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernel'
import { resolveOutboundRuntimeEnvironment } from '@/lib/ediel/flows/shared'
import { createEdielMessageIntent } from '@/lib/ediel/intent/intentEngine'
import { renderAndQueueFacilityLookupZ01 } from '@/lib/ediel/intent/renderGateway'
import { translateBlockingReasonsForTenant } from '@/lib/ediel/intent/tenantStatusTranslator'
import { FACILITY_LOOKUP_APPLICATION_REFERENCE } from '@/lib/ediel/intent/renderers/facilityLookupZ01'
import { markLegacyOutboundSupersededByIntent } from '@/lib/ediel/outbox/legacyOutboundBridge'
import type { EdielEnvironment } from '@/lib/ediel/types'

type JsonRecord = Record<string, unknown>

type FacilityLookupRequestRow = {
  id: string
  company_id: string
  customer_id: string | null
  customer_site_id: string | null
  customer_application_id?: string | null
  resolution_id?: string | null
  grid_owner_id: string | null
  grid_area_code: string | null
  price_area: string | null
  request_type: string
  status: string
  channel: string | null
  template_id?: string | null
  contact_route_id?: string | null
  actor_route_id?: string | null
  communication_route_id?: string | null
  ediel_route_profile_id?: string | null
  outbound_request_id?: string | null
  ediel_message_id?: string | null
  operation_id?: string | null
  metadata: JsonRecord | null
  updated_at?: string
  created_by?: string | null
}

export type FacilityLookupEdifactDispatchResult = {
  requestId: string
  status: 'queued' | 'already_waiting' | 'blocked' | 'skipped' | 'failed'
  outboundRequestId: string | null
  edielMessageId: string | null
  communicationRouteId: string | null
  edielRouteProfileId: string | null
  operationId: string | null
  blockerCode: string | null
  blockerMessage: string | null
}

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function missingSchema(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  const message = String((error as { message?: unknown } | null)?.message ?? '')
  return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(code) || /schema cache|does not exist|column .* does not exist/i.test(message)
}

function requestMetadata(row: FacilityLookupRequestRow): JsonRecord {
  return isRecord(row.metadata) ? row.metadata : {}
}

async function readFacilityLookupRequest(input: { companyId: string; requestId: string }) {
  const { data, error } = await supabaseService
    .from('grid_owner_information_requests')
    .select('*')
    .eq('company_id', input.companyId)
    .eq('id', input.requestId)
    .maybeSingle()
  if (error) throw error
  return (data as FacilityLookupRequestRow | null) ?? null
}

async function readGridOwner(companyId: string, ownerId: string, environment: EdielEnvironment) {
  // communication_routes.grid_owner_id uses the same OPS id as the request.
  // Never replace it with a platform row id or a similarly named network.
  if (environment === 'production') {
    const owners = await verifiedIntakeGridOwners(companyId, ownerId)
    if (owners.length !== 1 || owners[0].id !== ownerId) return null
    return { id: ownerId, name: owners[0].name, ediel_id: owners[0].edielId }
  }
  // Bilateral test owners need not be eligible for production intake.
  const row = await resolvePlatformGridOwnerByAnyId({
    gridOwnerId: ownerId,
    select: 'id,name,ediel_id,ops_grid_owner_id,is_active',
  })
  if (!row || row.is_active === false || (row.ops_grid_owner_id ?? row.id) !== ownerId) return null
  return { id: ownerId, name: clean(row.name), ediel_id: clean(row.ediel_id) }
}

async function findExistingDispatchForRequest(request: FacilityLookupRequestRow) {
  const { data, error } = await supabaseService
    .from('outbound_requests')
    .select('id,status,company_id,customer_id,site_id,customer_site_id,grid_owner_id,source_id,source_type,request_type,grid_owner_information_request_id,receiver_ediel_id,receiver_sub_address,application_reference,payload,response_payload,communication_route_id,ediel_route_profile_id,operation_id,sent_at')
    .eq('company_id', request.company_id)
    .eq('request_type', 'customer_masterdata')
    .eq('source_type', 'manual')
    .eq('source_id', request.id)
    .in('status', ['queued', 'prepared', 'sent', 'delivery_uncertain', 'acknowledged'])
    .limit(2)
  if (error || !data || data.length > 1) return 'unresolved' as const
  return (data[0] as JsonRecord | undefined) ?? null
}

async function patchRequest(input: {
  companyId: string
  requestId: string
  patch: JsonRecord
  expected?: FacilityLookupRequestRow
}) {
  const update = supabaseService
    .from('grid_owner_information_requests')
    .update({ ...input.patch, updated_at: new Date().toISOString() }, { count: 'exact' })
    .eq('company_id', input.companyId)
    .eq('id', input.requestId)
  if (input.expected) {
    // A competing winner may have been published after the last check.
    const expected = input.expected
    update.eq('status', expected.status)
    if (expected.updated_at) update.eq('updated_at', expected.updated_at)
    if (expected.ediel_message_id) update.eq('ediel_message_id', expected.ediel_message_id)
    else update.is('ediel_message_id', null)
  }
  const { count, error } = await update
  if (error && !missingSchema(error)) throw error
  return count !== 0
}

async function safePatch(table: string, input: { companyId: string; id: string | null | undefined; patch: JsonRecord }) {
  if (!input.id) return
  const { error } = await supabaseService
    .from(table)
    .update({ ...input.patch, updated_at: new Date().toISOString() })
    .eq('company_id', input.companyId)
    .eq('id', input.id)
  if (error && !missingSchema(error)) throw error
}

async function markDispatchBlocked(input: {
  request: FacilityLookupRequestRow
  actorUserId: string | null
  code: string
  message: string
  details?: JsonRecord
}): Promise<FacilityLookupEdifactDispatchResult> {
  const metadata = requestMetadata(input.request)
  const applied = await patchRequest({
    expected: input.request,
    companyId: input.request.company_id,
    requestId: input.request.id,
    patch: {
      status: 'needs_review',
      dispatch_status: 'failed',
      dispatch_attempted_at: new Date().toISOString(),
      dispatch_error_code: input.code,
      dispatch_error_message: input.message,
      metadata: {
        ...metadata,
        facility_lookup_edifact_dispatch: {
          status: 'blocked',
          code: input.code,
          message: input.message,
          details: input.details ?? {},
          checked_at: new Date().toISOString(),
        },
      },
    },
  })

  if (applied && input.request.customer_id) {
    // Tenant sees plain Swedish; the raw technical code/message stays in payload
    // for superadmin diagnostics only (PART 6).
    const blockingReasons = Array.isArray((input.details as JsonRecord | undefined)?.blockingReasons)
      ? ((input.details as JsonRecord).blockingReasons as { code: string; message: string }[])
      : [{ code: input.code, message: input.message }]
    await emitCustomerOperationEvent({
      companyId: input.request.company_id,
      customerId: input.request.customer_id,
      customerSiteId: input.request.customer_site_id ?? null,
      actorUserId: input.actorUserId,
      eventType: 'facility_lookup.edifact_blocked',
      title: 'Nätägarbegäran kunde inte köas',
      message: translateBlockingReasonsForTenant(blockingReasons),
      status: 'blocked',
      severity: 'error',
      actionRequired: true,
      source: 'facility_lookup_edifact_dispatch',
      payload: { request_id: input.request.id, code: input.code },
      idempotencyKey: `facility-lookup-edifact-blocked:${input.request.id}:${input.code}`,
    })
  }

  return {
    requestId: input.request.id,
    status: 'blocked',
    outboundRequestId: clean(input.request.outbound_request_id),
    edielMessageId: clean(input.request.ediel_message_id),
    communicationRouteId: clean(input.request.communication_route_id),
    edielRouteProfileId: clean(input.request.ediel_route_profile_id),
    operationId: clean(input.request.operation_id),
    blockerCode: input.code,
    blockerMessage: input.message,
  }
}

type FacilityBinding = {
  request: FacilityLookupRequestRow
  routeContext: Awaited<ReturnType<typeof resolveCanonicalOutboundContext>>
  routeProfileId: string | null
  operationId: string
}

function lookupIdentity(input: FacilityBinding) {
  return {
    companyId: input.request.company_id,
    environment: input.routeContext.environment,
    market: 'electricity',
    messageFamily: 'PRODAT',
    messageCode: 'Z01',
    businessProcess: 'facility_lookup',
    direction: 'outbound',
    senderEdielId: input.routeContext.senderEdielId,
    senderSubaddress: input.routeContext.senderSubAddress ?? null,
    receiverEdielId: input.routeContext.receiverEdielId,
    receiverSubaddress: input.routeContext.receiverMessageSubAddress ?? input.routeContext.receiverSubAddress ?? null,
    applicationReference: FACILITY_LOOKUP_APPLICATION_REFERENCE,
    // route_profile_id must always be an ediel_route_profiles.id. Falling back
    // to the communication route id would mix ID namespaces; a missing profile
    // becomes a controlled required_intent_metadata_missing blocker instead.
    routeProfileId: input.routeProfileId ?? '',
    communicationRouteId: input.routeContext.route.id,
    customerId: input.request.customer_id,
    customerSiteId: input.request.customer_site_id,
    gridOwnerInformationRequestId: input.request.id,
    operationId: input.operationId,
    // Facility lookup is the documented allowed-missing case for the metering
    // point / facility id: the identifier is requested from the grid owner. It is
    // modelled as null (never a placeholder string).
    facilityId: null,
    meteringPointId: null,
    gridAreaCode: clean(input.request.grid_area_code),
    idempotencyKey: `facility-lookup-z01:${input.request.id}`,
  } as const
}

// The business key can locate an old request, but cannot authorize its reuse.
// site_id is written on insert. The second site and request links are filled
// in after rendering, and may still be null when a job was interrupted.
function matchesOutbound(row: JsonRecord, binding: FacilityBinding) {
  const { request, routeContext, routeProfileId, operationId } = binding
  const payload = isRecord(row.payload) ? row.payload : {}
  const response = isRecord(row.response_payload) ? row.response_payload : {}
  return Boolean(clean(row.id)) && ['queued', 'prepared'].includes(String(row.status)) && !row.sent_at &&
    !response.edielMessageId && !request.ediel_message_id &&
    row.company_id === request.company_id && row.customer_id === request.customer_id &&
    row.site_id === request.customer_site_id && (row.customer_site_id == null || row.customer_site_id === request.customer_site_id) &&
    row.grid_owner_id === request.grid_owner_id && row.receiver_ediel_id === routeContext.receiverEdielId &&
    clean(row.receiver_sub_address) === clean(routeContext.receiverMessageSubAddress ?? routeContext.receiverSubAddress) &&
    row.communication_route_id === routeContext.route.id && row.ediel_route_profile_id === routeProfileId &&
    row.source_id === request.id && row.source_type === 'manual' && row.request_type === 'customer_masterdata' &&
    row.operation_id === operationId && (!request.outbound_request_id || request.outbound_request_id === row.id) &&
    (row.application_reference == null || row.application_reference === FACILITY_LOOKUP_APPLICATION_REFERENCE) &&
    payload.environment === routeContext.environment &&
    [row.grid_owner_information_request_id, payload.grid_owner_information_request_id, response.gridOwnerInformationRequestId]
      .every(id => id == null || id === request.id) &&
    [payload.operation_id, response.operationId].every(id => id == null || id === operationId)
}

function matchesIntent(row: JsonRecord, binding: FacilityBinding, outboundId: string | null) {
  const expected = lookupIdentity(binding)
  const payload = isRecord(row.payload) ? row.payload : {}
  return Boolean(clean(row.id)) && !row.edielMessageId && row.outboxStatus === 'not_queued' &&
    (row.outboundRequestId == null || row.outboundRequestId === outboundId) &&
    payload.gridOwnerId === binding.request.grid_owner_id && payload.operation_id === binding.operationId &&
    payload.grid_owner_information_request_id === binding.request.id &&
    Object.entries(expected).every(([key, value]) => (row[key] ?? null) === value)
}

// Check persisted identity before any repair or lifecycle update. Check the
// returned identity again in case a competing attempt acquired the key.
async function existingLookupIntent(binding: FacilityBinding, outboundId: string | null): Promise<string | null | false> {
  const expected = lookupIdentity(binding)
  const { data, error } = await tenantSelect(expected.companyId, 'ediel_message_intents',
    'id,companyId:company_id,environment,market,messageFamily:message_family,messageCode:message_code,businessProcess:business_process,direction,senderEdielId:sender_ediel_id,senderSubaddress:sender_subaddress,receiverEdielId:receiver_ediel_id,receiverSubaddress:receiver_subaddress,applicationReference:application_reference,routeProfileId:route_profile_id,communicationRouteId:communication_route_id,customerId:customer_id,customerSiteId:customer_site_id,gridOwnerInformationRequestId:grid_owner_information_request_id,operationId:operation_id,facilityId:facility_id,meteringPointId:metering_point_id,gridAreaCode:grid_area_code,idempotencyKey:idempotency_key,payload,edielMessageId:ediel_message_id,outboundRequestId:outbound_request_id,outboxStatus:outbox_status')
    .eq('environment', expected.environment)
    .eq('idempotency_key', expected.idempotencyKey)
    .limit(2)
    .returns<JsonRecord[]>()
  if (error || !data || data.length > 1) return false
  if (!data.length) return null
  return matchesIntent(data[0], binding, outboundId) ? clean(data[0].id) : false
}

// Business process creates the intent only. The RenderGateway is the sole caller
// of EDIFACT renderers; this module no longer renders PRODAT directly.
async function createFacilityLookupIntent(input: FacilityBinding & { actorUserId: string }) {
  const wireReferences = allocateZ01WireReferences()
  return createEdielMessageIntent({
    actorUserId: input.actorUserId,
    ...lookupIdentity(input),
    // Validate (never override) the route-declared Application Reference against
    // policy at creation: a misconfigured DGI route becomes a controlled blocker.
    routeProfile: { applicationReference: input.routeContext.applicationReference ?? null },
    interchangeReference: wireReferences.interchangeReference,
    messageReference: wireReferences.messageReference,
    transactionReference: wireReferences.transactionReference,
    payload: {
      documentReference:wireReferences.documentReference,
      grid_owner_information_request_id: input.request.id,
      operation_id: input.operationId,
      lookupMode: 'customer_site_address_without_facility_identifier',
      allowedMissing: ['facility_id', 'metering_point_id'],
      gridOwnerId: input.request.grid_owner_id,
      priceArea: input.request.price_area,
    },
  })
}

function intentRace(error: unknown) {
  return error instanceof Error && ['facility_lookup_intent_source_conflict',
    'facility_lookup_intent_winner_invalid', 'facility_lookup_intent_winner_missing'].includes(error.message)
}

// A losing operation cannot fail or repair the winner. Never re-render or
// queue here. Only the original replay verifier can acknowledge a winner.
async function readConcurrentDispatch(
  request: FacilityLookupRequestRow, actorUserId: string, environment: EdielEnvironment,
  routeId: string, profileId: string | null, receiver: string | null, pinnedOperation: string | null,
): Promise<FacilityLookupEdifactDispatchResult> {
  const stop: FacilityLookupEdifactDispatchResult = {
    requestId: request.id, status: 'blocked', outboundRequestId: null, edielMessageId: null,
    communicationRouteId: null, edielRouteProfileId: null, operationId: null,
    blockerCode: 'facility_lookup_concurrent_dispatch',
    blockerMessage: 'En annan behandling av nätägarbegäran behöver kontrolleras.',
  }
  const row = await readFacilityLookupRequest({ companyId: request.company_id, requestId: request.id })
  if (!row || row.status !== 'waiting_response' || row.channel !== 'ediel' || row.request_type !== 'facility_lookup' ||
      row.company_id !== request.company_id || row.id !== request.id || row.customer_id !== request.customer_id ||
      row.customer_site_id !== request.customer_site_id || row.grid_owner_id !== request.grid_owner_id ||
      row.communication_route_id !== routeId || !profileId || row.ediel_route_profile_id !== profileId ||
      !row.operation_id || !row.ediel_message_id || !row.outbound_request_id || !receiver ||
      [pinnedOperation, request.operation_id].some(value => value && value !== row.operation_id) ||
      (request.outbound_request_id && request.outbound_request_id !== row.outbound_request_id)) return stop
  try {
    const original = await readZ01OriginalForRequest({
      actorUserId, companyId: row.company_id, requestId: row.id, requestKind: 'facility_lookup',
      customerId: row.customer_id, siteId: row.customer_site_id, operationId: row.operation_id, environment, routeId,
      messageIds: [row.ediel_message_id, clean(requestMetadata(row).ediel_message_id)], outboundIds: [row.outbound_request_id],
    })
    if (!original || original.outbound.grid_owner_id !== row.grid_owner_id ||
        original.outbound.id !== row.outbound_request_id || original.message.id !== row.ediel_message_id ||
        original.message.route_profile_id !== profileId || original.message.receiver_ediel_id !== receiver ||
        original.message.source_operation_id !== row.operation_id) return stop
    return { requestId: row.id, status: 'already_waiting', outboundRequestId: row.outbound_request_id,
      edielMessageId: row.ediel_message_id, communicationRouteId: routeId, edielRouteProfileId: profileId,
      operationId: row.operation_id, blockerCode: null, blockerMessage: null }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('z01_original_')) return stop
    throw error
  }
}

export async function dispatchFacilityLookupEdifact(input: {
  companyId: string
  requestId: string
  actorUserId?: string | null
  environment?: EdielEnvironment | null
  operationId?: string | null
}): Promise<FacilityLookupEdifactDispatchResult> {
  const request = await readFacilityLookupRequest({ companyId: input.companyId, requestId: input.requestId })
  if (!request) {
    return {
      requestId: input.requestId,
      status: 'skipped',
      outboundRequestId: null,
      edielMessageId: null,
      communicationRouteId: null,
      edielRouteProfileId: null,
      operationId: null,
      blockerCode: 'facility_lookup_request_missing',
      blockerMessage: 'Nätägarbegäran hittades inte.',
    }
  }

  const actorUserId = clean(input.actorUserId)
  if(!actorUserId)throw new Error('ediel_tenant_actor_required')
  const metadata = requestMetadata(request)
  const prior=await readZ01OriginalForRequest({actorUserId,companyId:request.company_id,requestId:request.id,requestKind:'facility_lookup',customerId:request.customer_id,siteId:request.customer_site_id,
    operationId:clean(input.operationId)??clean(request.operation_id),environment:input.environment,
    messageIds:[request.ediel_message_id,clean(metadata.ediel_message_id)],outboundIds:[request.outbound_request_id]})
  if(prior)return {requestId:request.id,status:'already_waiting',outboundRequestId:prior.outbound.id,edielMessageId:prior.message.id,communicationRouteId:prior.message.communication_route_id,
    edielRouteProfileId:prior.message.route_profile_id??null,operationId:prior.message.source_operation_id??null,blockerCode:null,blockerMessage:null}

  if (request.status === 'completed' || request.status === 'cancelled') {
    return {
      requestId: request.id,
      status: 'skipped',
      outboundRequestId: clean(request.outbound_request_id),
      edielMessageId: clean(request.ediel_message_id),
      communicationRouteId: clean(request.communication_route_id),
      edielRouteProfileId: clean(request.ediel_route_profile_id),
      operationId: clean(request.operation_id),
      blockerCode: 'facility_lookup_request_terminal',
      blockerMessage: 'Nätägarbegäran är redan avslutad.',
    }
  }

  if (request.request_type !== 'facility_lookup') {
    return markDispatchBlocked({
      request,
      actorUserId,
      code: 'unsupported_grid_owner_information_request_type',
      message: 'Endast facility_lookup kan skickas via denna Edifact-dispatcher.',
    })
  }
  if (!request.customer_id || !request.customer_site_id || !request.grid_owner_id) {
    return markDispatchBlocked({
      request,
      actorUserId,
      code: 'facility_lookup_missing_required_anchor',
      message: 'Kund, anläggning eller nätägare saknas för nätägarbegäran.',
    })
  }
  if (request.channel !== 'ediel' && clean(metadata.route_source) !== 'company_operational_routes') {
    return markDispatchBlocked({
      request,
      actorUserId,
      code: 'facility_lookup_not_ediel_ready',
      message: 'Nätägarbegäran är inte kopplad till godkänd Ediel-route.',
    })
  }

  const routeReadiness = await evaluateCustomerProcessRouteReadiness({
    companyId: request.company_id,
    customerId: request.customer_id,
    siteId: request.customer_site_id,
    gridOwnerId: request.grid_owner_id,
    process: 'facility_lookup',
    actorUserId,
    emitEvents: false,
  })
  if (!routeReadiness.ready || !routeReadiness.communicationRouteId) {
    return markDispatchBlocked({
      request,
      actorUserId,
      code: routeReadiness.blockers[0]?.code ?? 'facility_lookup_route_not_ready',
      message: routeReadiness.blockers[0]?.message ?? 'Produktionsroute saknas eller är inte godkänd för facility lookup.',
      details: { routeReadiness },
    })
  }

  const environment = input.environment ?? await resolveOutboundRuntimeEnvironment({
    companyId: request.company_id,
    preferredRouteId: routeReadiness.communicationRouteId,
    explicitEnvironment: input.environment ?? null,
  })
  const gridOwner = await readGridOwner(request.company_id, request.grid_owner_id, environment)
  const blockedOwner = () => markDispatchBlocked({
    request, actorUserId, code: 'facility_lookup_owner_route_mismatch',
    message: 'Nätägaren och mottagaren på bolagets väg måste stämma överens.',
  })
  if (!gridOwner) return blockedOwner()
  const concurrent = () => readConcurrentDispatch(request, actorUserId, environment,
    routeReadiness.communicationRouteId!, routeReadiness.routeProfileId ?? null, gridOwner.ediel_id, clean(input.operationId))
  const existingOutbound = await findExistingDispatchForRequest(request)
  if (existingOutbound === 'unresolved') return blockedOwner()
  const operationId = clean(input.operationId) ?? clean(request.operation_id) ?? clean(existingOutbound?.operation_id) ?? randomUUID()
  let binding: FacilityBinding | undefined
  let storedIntentId: string | null = null
  let verifiedContext: Awaited<ReturnType<typeof resolveCanonicalOutboundContext>> | undefined
  if (environment === 'production') {
    const routeId = routeReadiness.communicationRouteId
    const profileId = routeReadiness.routeProfileId
    if (!profileId || (request.communication_route_id && request.communication_route_id !== routeId)
      || (request.ediel_route_profile_id && request.ediel_route_profile_id !== profileId)
      || (existingOutbound?.communication_route_id && existingOutbound.communication_route_id !== routeId)
      || (existingOutbound?.ediel_route_profile_id && existingOutbound.ediel_route_profile_id !== profileId)) return blockedOwner()
    // An explicit route may otherwise fall back to another active route.
    // Check both the new lookup and repair before creating or modifying an outbound row.
    try {
      verifiedContext = await resolveCanonicalOutboundContext({
        requestType: 'customer_masterdata', gridOwner, preferredRouteId: routeId,
        companyId: request.company_id, environment, messageStandard: 'edifact',
        applicationReference: FACILITY_LOOKUP_APPLICATION_REFERENCE,
      })
    } catch (error) {
      return markDispatchBlocked({
        request, actorUserId, code: 'facility_lookup_dispatch_unexpected_error',
        message: error instanceof Error ? error.message : String(error),
      })
    }
    const { gridOwnerMatchesFacility } = await import('@/lib/energy/gridOwnerRequests')
    if (!gridOwner.ediel_id || !await gridOwnerMatchesFacility({
      companyId: request.company_id, customerId: request.customer_id,
      customerSiteId: request.customer_site_id, gridAreaCode: request.grid_area_code,
    }, gridOwner.id, gridOwner.ediel_id)) return blockedOwner()
    const { route, routeRuntime } = verifiedContext
    if (verifiedContext.companyId !== request.company_id || verifiedContext.environment !== environment
      || route.company_id !== request.company_id || route.grid_owner_id !== gridOwner.id || route.id !== routeId
      || routeRuntime?.company_id !== request.company_id || routeRuntime.communication_route_id !== routeId
      || routeRuntime.route_profile_id !== profileId || routeRuntime.receiver_ediel_id !== gridOwner.ediel_id
      || verifiedContext.receiverEdielId !== gridOwner.ediel_id) return blockedOwner()
    binding = { request, routeContext: verifiedContext, routeProfileId: profileId, operationId }
    if ((request.operation_id && request.operation_id !== operationId) ||
        (request.outbound_request_id && request.outbound_request_id !== existingOutbound?.id) ||
        (existingOutbound && !matchesOutbound(existingOutbound, binding))) return blockedOwner()
    const priorIntent = await existingLookupIntent(binding, clean(existingOutbound?.id))
    if (priorIntent === false) return blockedOwner()
    storedIntentId = priorIntent
  }

  if (existingOutbound?.id) {
    const responsePayload = isRecord(existingOutbound.response_payload) ? existingOutbound.response_payload : {}
    let existingMessageId = clean(responsePayload.edielMessageId) ?? clean(request.ediel_message_id)

    if (!existingMessageId) {
      const repairOperationId = clean(existingOutbound.operation_id) ?? operationId
      const routeContext = verifiedContext ?? await resolveCanonicalOutboundContext({
        requestType: 'customer_masterdata',
        gridOwner,
        preferredRouteId: clean(existingOutbound.communication_route_id) ?? routeReadiness.communicationRouteId,
        companyId: request.company_id,
        environment,
        messageStandard: 'edifact',
      })
      let intent
      try {
        intent = await createFacilityLookupIntent({
          actorUserId, request, routeContext, routeProfileId: routeReadiness.routeProfileId, operationId: repairOperationId,
        })
      } catch (error) {
        if (intentRace(error)) return concurrent()
        throw error
      }
      if (intent.edielMessageId || (intent.outboxStatus && intent.outboxStatus !== 'not_queued')) return concurrent()
      if (binding && ((storedIntentId && intent.id !== storedIntentId) ||
          !matchesIntent(intent, binding, clean(existingOutbound.id)))) return blockedOwner()
      const rendered = await renderAndQueueFacilityLookupZ01({
        intentId: intent.id,
        actorUserId,
        request,
        routeContext,
        outboundRequestId: clean(existingOutbound.id)!,
        operationId: repairOperationId,
      })
      if (rendered.status === 'blocked') {
        return markDispatchBlocked({
          request,
          actorUserId,
          code: rendered.blockingReasons[0]?.code ?? 'facility_lookup_intent_blocked',
          message: rendered.blockingReasons[0]?.message ?? 'Facility lookup-intent blockerades före rendering.',
          details: { intentId: intent.id, blockingReasons: rendered.blockingReasons },
        })
      }
      const message = rendered.message
      if(rendered.status==='existing')return {requestId:request.id,status:'already_waiting',outboundRequestId:clean(existingOutbound.id),edielMessageId:message.id,communicationRouteId:message.communication_route_id,edielRouteProfileId:message.route_profile_id??null,operationId:message.source_operation_id??null,blockerCode:null,blockerMessage:null}
      existingMessageId = message.id
      // Bridge the legacy outbound row into the intent pipeline: from now on the
      // intent/outbox/message chain is the source of truth for this row.
      await markLegacyOutboundSupersededByIntent({
        companyId: request.company_id,
        outboundRequestId: clean(existingOutbound.id)!,
        intentId: intent.id,
        edielMessageId: message.id,
        actorUserId,
      })
      await safePatch('outbound_requests', {
        companyId: request.company_id,
        id: clean(existingOutbound.id),
        patch: {
          grid_owner_information_request_id: request.id,
          customer_site_id: request.customer_site_id,
          operation_id: repairOperationId,
          ediel_route_profile_id: routeReadiness.routeProfileId,
          response_payload: {
            ...responsePayload,
            edielMessageId: message.id,
            intentId: intent.id,
            gridOwnerInformationRequestId: request.id,
            operationId: repairOperationId,
            repairedFacilityLookupEdifactDispatch: true,
          },
        },
      })
    }

    await patchRequest({
      companyId: request.company_id,
      requestId: request.id,
      patch: {
        status: existingMessageId ? 'waiting_response' : 'ready_to_send',
        channel: 'ediel',
        // 'ready' is the allowed dispatch_status (see grid_owner_information_requests_dispatch_status_check).
        // The previous value here was not in the allowed set and violated the constraint.
        dispatch_status: existingMessageId ? 'queued' : 'ready',
        communication_route_id: clean(existingOutbound.communication_route_id) ?? routeReadiness.communicationRouteId,
        ediel_route_profile_id: clean(existingOutbound.ediel_route_profile_id) ?? routeReadiness.routeProfileId,
        outbound_request_id: clean(existingOutbound.id),
        ediel_message_id: existingMessageId,
        operation_id: clean(existingOutbound.operation_id) ?? clean(request.operation_id) ?? operationId,
        metadata: {
          ...metadata,
          reused_existing_outbound: true,
          outbound_request_id: clean(existingOutbound.id),
          ediel_message_id: existingMessageId,
          facility_lookup_edifact_dispatch: {
            status: existingMessageId ? 'repaired_and_queued' : 'already_queued',
            reused_at: new Date().toISOString(),
            outbound_request_id: clean(existingOutbound.id),
            ediel_message_id: existingMessageId,
          },
        },
      },
    })
    return {
      requestId: request.id,
      status: existingMessageId ? 'queued' : 'already_waiting',
      outboundRequestId: clean(existingOutbound.id),
      edielMessageId: existingMessageId,
      communicationRouteId: clean(existingOutbound.communication_route_id) ?? routeReadiness.communicationRouteId,
      edielRouteProfileId: clean(existingOutbound.ediel_route_profile_id) ?? routeReadiness.routeProfileId,
      operationId: clean(existingOutbound.operation_id) ?? clean(request.operation_id) ?? operationId,
      blockerCode: null,
      blockerMessage: null,
    }
  }

  const outbound = await createOutboundRequest({
    actorUserId,
    customerId: request.customer_id,
    siteId: request.customer_site_id,
    meteringPointId: null,
    gridOwnerId: request.grid_owner_id,
    communicationRouteId: routeReadiness.communicationRouteId,
    requestType: 'customer_masterdata',
    sourceType: 'manual',
    sourceId: request.id,
    externalReference: `FLZ01-${request.id.slice(0, 8).toUpperCase()}`,
    automationOrigin: 'facility_lookup_edifact_dispatch',
    automationKey: `facility-lookup-edifact:${request.id}`,
    operationId,
    environment,
    failOnMissingEnvironment: true,
    payload: {
      grid_owner_information_request_id: request.id,
      operation_id: operationId,
      messageFamily: 'PRODAT',
      messageCode: 'Z01',
      // Deterministic single rule source (PART 6): facility lookup is always DDQ.
      // Passing it explicitly keeps the legacy outbound row and route decision from
      // inheriting a DGI route-profile default and producing an expected/actual
      // Application Reference mismatch.
      applicationReference: FACILITY_LOOKUP_APPLICATION_REFERENCE,
      expectedResponse: 'PRODAT Z02 eller negativ APERAK',
      lookupMode: 'facility_lookup_without_identifier',
    },
  })

  if (outbound.status === 'failed') {
    return markDispatchBlocked({
      request,
      actorUserId,
      code: 'outbound_route_decision_blocked',
      message: outbound.failure_reason ?? 'Outbound route decision blockerade nätägarbegäran.',
      details: { outbound_request_id: outbound.id, blocking_reasons: outbound.blocking_reasons ?? [] },
    })
  }

  // createOutboundRequest may return an existing row after a unique-key race.
  if (binding && !matchesOutbound(outbound, binding)) {
    if (outbound.operation_id !== operationId || outbound.response_payload?.edielMessageId) return concurrent()
    return blockedOwner()
  }
  let intentId: string | null = null
  let rendered: Awaited<ReturnType<typeof renderAndQueueFacilityLookupZ01>>
  let routeContext: Awaited<ReturnType<typeof resolveCanonicalOutboundContext>>
  try {
    routeContext = verifiedContext ?? await resolveCanonicalOutboundContext({
      requestType: 'customer_masterdata',
      gridOwner,
      preferredRouteId: routeReadiness.communicationRouteId,
      companyId: request.company_id,
      environment,
      messageStandard: 'edifact',
    })

    const intent = await createFacilityLookupIntent({
      actorUserId,
      request,
      routeContext,
      routeProfileId: routeReadiness.routeProfileId,
      operationId,
    })
    if (intent.edielMessageId || (intent.outboxStatus && intent.outboxStatus !== 'not_queued')) return concurrent()
    if (binding && ((storedIntentId && intent.id !== storedIntentId) ||
        !matchesIntent(intent, binding, outbound.id))) return blockedOwner()
    intentId = intent.id
    rendered = await renderAndQueueFacilityLookupZ01({
      intentId: intent.id,
      actorUserId,
      request,
      routeContext,
      outboundRequestId: outbound.id,
      operationId,
    })
  } catch (error) {
    if (intentRace(error)) return concurrent()
    // Unexpected error before/after intent creation must still leave a controlled
    // blocked state on the request (never a silent dispatch_status='ready').
    return markDispatchBlocked({
      request,
      actorUserId,
      code: 'facility_lookup_dispatch_unexpected_error',
      message: error instanceof Error ? error.message : String(error),
      details: { intentId, outbound_request_id: outbound.id },
    })
  }
  if (rendered.status === 'blocked') {
    return markDispatchBlocked({
      request,
      actorUserId,
      code: rendered.blockingReasons[0]?.code ?? 'facility_lookup_intent_blocked',
      message: rendered.blockingReasons[0]?.message ?? 'Facility lookup-intent blockerades före rendering.',
      details: { intentId, blockingReasons: rendered.blockingReasons },
    })
  }
  const message = rendered.message
  if(rendered.status==='existing')return {requestId:request.id,status:'already_waiting',outboundRequestId:outbound.id,edielMessageId:message.id,communicationRouteId:message.communication_route_id,edielRouteProfileId:message.route_profile_id??null,operationId:message.source_operation_id??null,blockerCode:null,blockerMessage:null}

  await safePatch('outbound_requests', {
    companyId: request.company_id,
    id: outbound.id,
    patch: {
      grid_owner_information_request_id: request.id,
      customer_site_id: request.customer_site_id,
      operation_id: operationId,
      ediel_route_profile_id: routeReadiness.routeProfileId,
      response_payload: {
        ...(outbound.response_payload ?? {}),
        edielMessageId: message.id,
        intentId,
        gridOwnerInformationRequestId: request.id,
        operationId,
      },
    },
  })
  await safePatch('ediel_messages', {
    companyId: request.company_id,
    id: message.id,
    patch: {
      grid_owner_information_request_id: request.id,
      operation_id: operationId,
    },
  })

  await patchRequest({
    companyId: request.company_id,
    requestId: request.id,
    patch: {
      status: 'waiting_response',
      channel: 'ediel',
      template_id: 'facility_lookup.prodat_z01',
      communication_route_id: routeContext.route.id,
      ediel_route_profile_id: routeReadiness.routeProfileId,
      outbound_request_id: outbound.id,
      ediel_message_id: message.id,
      operation_id: operationId,
      dispatch_status: 'queued',
      dispatch_attempted_at: new Date().toISOString(),
      dispatch_error_code: null,
      dispatch_error_message: null,
      metadata: {
        ...metadata,
        auto_send_allowed: true,
        communication_route_id: routeContext.route.id,
        ediel_route_profile_id: routeReadiness.routeProfileId,
        outbound_request_id: outbound.id,
        ediel_message_id: message.id,
        operation_id: operationId,
        facility_lookup_edifact_dispatch: {
          status: 'queued',
          queued_at: new Date().toISOString(),
          outbound_request_id: outbound.id,
          ediel_message_id: message.id,
          communication_route_id: routeContext.route.id,
          ediel_route_profile_id: routeReadiness.routeProfileId,
          environment,
        },
      },
    },
  })
  await safePatch('website_customer_applications', {
    companyId: request.company_id,
    id: request.customer_application_id,
    patch: { status: 'waiting_grid_owner_response' },
  })
  await safePatch('customer_sites', {
    companyId: request.company_id,
    id: request.customer_site_id,
    patch: { facility_data_status: 'waiting_grid_owner_response', next_action: 'wait_for_grid_owner' },
  })

  await emitCustomerOperationEvent({
    companyId: request.company_id,
    customerId: request.customer_id,
    customerSiteId: request.customer_site_id,
    actorUserId,
    eventType: 'facility_lookup.edifact_queued',
    title: 'Nätägarbegäran köad via Ediel',
    message: 'Systemet har skapat förfrågan Z01 och köat utskick via den godkända sändningsvägen i Ediel. Svar inväntas från nätägaren.',
    status: 'waiting_response',
    severity: 'info',
    actionRequired: false,
    source: 'facility_lookup_edifact_dispatch',
    payload: {
      request_id: request.id,
      outbound_request_id: outbound.id,
      ediel_message_id: message.id,
      operation_id: operationId,
      communication_route_id: routeContext.route.id,
      ediel_route_profile_id: routeReadiness.routeProfileId,
    },
    idempotencyKey: `facility-lookup-edifact-queued:${request.id}:${message.id}`,
  })

  return {
    requestId: request.id,
    status: 'queued',
    outboundRequestId: outbound.id,
    edielMessageId: message.id,
    communicationRouteId: routeContext.route.id,
    edielRouteProfileId: routeReadiness.routeProfileId,
    operationId,
    blockerCode: null,
    blockerMessage: null,
  }
}

export async function processReadyFacilityLookupEdifactDispatches(input: {
  companyId?: string | null
  actorUserId?: string | null
  limit?: number
  environment?: EdielEnvironment | null
} = {}) {
  let query = supabaseService
    .from('grid_owner_information_requests')
    .select('*')
    .eq('request_type', 'facility_lookup')
    .in('status', ['ready_to_send', 'waiting_response'])
    .eq('channel', 'ediel')
    .order('updated_at', { ascending: true })
    .limit(Math.min(Math.max(input.limit ?? 10, 1), 50))
  if (input.companyId) query = query.eq('company_id', input.companyId)

  const { data, error } = await query
  if (error) {
    if (missingSchema(error)) return { candidates: 0, queued: 0, blocked: 0, skipped: 0, errors: ['facility_lookup_dispatch_schema_missing'] }
    throw error
  }

  const rows = ((data ?? []) as FacilityLookupRequestRow[]).filter((row) => {
    const metadata = requestMetadata(row)
    const autoAllowed = metadata.auto_send_allowed === true || clean(metadata.route_source) === 'company_operational_routes'
    if (!autoAllowed) return false
    if (row.status === 'ready_to_send') return true
    return row.status === 'waiting_response' && Boolean(row.outbound_request_id) && !row.ediel_message_id
  })
  let queued = 0
  let blocked = 0
  let skipped = 0
  const errors: string[] = []

  for (const row of rows) {
    try {
      const result = await dispatchFacilityLookupEdifact({
        companyId: row.company_id,
        requestId: row.id,
        actorUserId: input.actorUserId ?? row.created_by ?? null,
        environment: input.environment ?? null,
      })
      if (result.status === 'queued' || result.status === 'already_waiting') queued += 1
      else if (result.status === 'blocked' || result.status === 'failed') blocked += 1
      else skipped += 1
    } catch (error) {
      errors.push(`${row.id}: ${error instanceof Error ? error.message : String(error)}`)
      blocked += 1
    }
  }

  return { candidates: rows.length, queued, blocked, skipped, errors }
}
