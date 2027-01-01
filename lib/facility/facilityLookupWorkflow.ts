import { revalidatePath } from 'next/cache'
import { canMarkFacilityLookupSentManually } from '@/lib/facility/facilityLookupStatus'
import { facilityReplyIssue, SITE_ADDRESS_REVIEW } from '@/lib/customer-operations/manualFacilityAddress'
import { supabaseService } from '@/lib/supabase/service'
import { emitCustomerProcessEvent, emitFacilityLookupCompletedEvent } from '@/lib/customer-operations/customerProcessEvents'
import { assertChangedIdCheckDigit } from '@/lib/metering/edielMeteringPointId'
import { fillEdielMeteringPointId } from '@/lib/metering/fillEdielMeteringPointId'
import { evaluateAndRunNextCustomerStep } from '@/lib/customer-operations/customerProcessNextStepEngine'

type JsonRecord = Record<string, unknown>

type FacilityLookupRequestRow = JsonRecord & {
  id: string
  company_id: string
  customer_id?: string | null
  customer_site_id?: string | null
  grid_owner_id?: string | null
  request_type?: string | null
  status?: string | null
  updated_at?: string | null
  facility_id?: string | null
  metering_point_id?: string | null
  grid_area_code?: string | null
  price_area?: string | null
  metadata?: JsonRecord | null
  received_payload?: JsonRecord | null
}

type AtomicFacilityCompletion = {
  ok: boolean
  code?: string | null
  alreadyCompleted?: boolean
  alreadyApplied?: boolean
  requestId: string
  customerId: string
  customerSiteId: string
  meteringPointRecordId?: string | null
  operationId?: string | null
  facilityId?: string | null
  meteringPointExternalId?: string | null
  gridAreaCode?: string | null
  priceAreaCode?: string | null
  resolutionId?: string | null
}

export type FacilityLookupSource = 'manual' | 'ediel_inbound' | 'system'

export type MarkFacilityLookupSentManuallyInput = {
  companyId: string
  requestId: string
  actorUserId: string
  manualChannel: 'email' | 'phone' | 'portal' | 'other'
  note?: string | null
}

export type CompleteFacilityLookupInput = {
  companyId: string
  requestId: string
  actorUserId?: string | null
  source: FacilityLookupSource
  edielMessageId?: string | null
  sourcePartyGridOwnerId?: string | null
  facilityId?: string | null
  meteringPointId?: string | null
  gridAreaCode?: string | null
  priceAreaCode?: 'SE1' | 'SE2' | 'SE3' | 'SE4' | string | null
  note?: string | null
  rawPayload?: JsonRecord | null
  triggerNextStep?: boolean
  /** Internal server capability: authenticated incoming-mail application only. */
  automaticInbound?: { inboundId: string; sourceHash: string; facts?: Record<string, unknown> }
}

export type SuccessfulFacilityLookupCompletion = {
  ok: true
  requestId: string
  status: 'completed'
  facilityId: string | null
  meteringPointId: string | null
  meteringPointRecordId: string | null
  customerId: string
  customerSiteId: string
  operationId: string | null
  nextStep: Awaited<ReturnType<typeof evaluateAndRunNextCustomerStep>> | null
}

// A continuation failure must retain the validated result of the committed
// RPC. Callers can distinguish it from a rejected or failed completion.
export class FacilityLookupPostCommitError extends Error {
  constructor(
    readonly companyId: string,
    readonly requestId: string,
    readonly completion: SuccessfulFacilityLookupCompletion,
    cause: unknown,
  ) {
    super('facility_lookup_continuation_failed', { cause })
    this.name = 'FacilityLookupPostCommitError'
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

function isMissingSchema(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  const message = String((error as { message?: unknown } | null)?.message ?? '')
  return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(code) || /schema cache|does not exist|column .* does not exist/i.test(message)
}

function normalizePriceArea(value: unknown): 'SE1' | 'SE2' | 'SE3' | 'SE4' | null {
  const area = String(value ?? '').trim().toUpperCase()
  return area === 'SE1' || area === 'SE2' || area === 'SE3' || area === 'SE4' ? area : null
}

function atomicResult(value: unknown): AtomicFacilityCompletion {
  const row = asRecord(value)
  return {
    ok: row.ok === true,
    code: text(row.code),
    alreadyCompleted: row.alreadyCompleted === true,
    alreadyApplied: row.alreadyApplied === true,
    requestId: text(row.requestId) ?? '',
    customerId: text(row.customerId) ?? '',
    customerSiteId: text(row.customerSiteId) ?? '',
    meteringPointRecordId: text(row.meteringPointRecordId),
    operationId: text(row.operationId),
    facilityId: text(row.facilityId),
    meteringPointExternalId: text(row.meteringPointExternalId),
    gridAreaCode: text(row.gridAreaCode),
    priceAreaCode: text(row.priceAreaCode),
    resolutionId: text(row.resolutionId),
  }
}

// Both facility lookup channels use the same completion workflow:
// 'facility_lookup' (Ediel/PRODAT Z01) and 'facility_identifier_lookup'
// (default manual grid-owner e-mail pipeline).
export const FACILITY_LOOKUP_REQUEST_TYPES = ['facility_lookup', 'facility_identifier_lookup'] as const

export function isFacilityLookupRequestType(value: unknown): boolean {
  return FACILITY_LOOKUP_REQUEST_TYPES.includes(String(value ?? '') as (typeof FACILITY_LOOKUP_REQUEST_TYPES)[number])
}

function checkFacilityWriteError(error: { code?: string; message?: string }) {
  if (error.code !== '23514') return
  if (error.message === SITE_ADDRESS_REVIEW.code) throw new Error(SITE_ADDRESS_REVIEW.message)
  if (error.message === 'grid_owner_verification_required') {
    throw new Error('Kontrollera nätägaren och den tidigare begäran innan du går vidare.')
  }
}

async function loadFacilityRequest(companyId: string, requestId: string): Promise<FacilityLookupRequestRow> {
  const { data, error } = await supabaseService
    .from('grid_owner_information_requests')
    .select('*')
    .eq('id', requestId)
    .eq('company_id', companyId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Anläggningsbegäran hittades inte för bolaget.')
  const row = data as FacilityLookupRequestRow
  if (!isFacilityLookupRequestType(row.request_type)) {
    throw new Error('Begäran är inte en anläggningsuppgiftsbegäran.')
  }
  return row
}

async function updateWebsiteApplication(input: {
  companyId: string
  request: FacilityLookupRequestRow
}) {
  const applicationId = text(input.request.customer_application_id)
  if (!applicationId) return
  const { error } = await supabaseService
    .from('website_customer_applications')
    .update({
      status: 'facility_data_received',
      facility_data_verified_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', applicationId)
    .eq('company_id', input.companyId)
  if (error && !isMissingSchema(error)) throw error
}

export async function markFacilityLookupSentManually(input: MarkFacilityLookupSentManuallyInput) {
  const request = await loadFacilityRequest(input.companyId, input.requestId)
  if (!canMarkFacilityLookupSentManually(request.status)) {
    throw new Error('Anläggningsbegäran kan inte längre markeras som skickad.')
  }

  const previousMetadata = asRecord(request.metadata)
  const previousSentAt = request.status === 'waiting_response' ? text(previousMetadata.manual_sent_at) : null
  const previousActorId = text(previousMetadata.manual_sent_by)
  const recordedManually = previousSentAt && previousActorId
    ? { sentAt: previousSentAt, actorId: previousActorId, channel: text(previousMetadata.manual_channel), note: text(previousMetadata.manual_note) }
    : null
  const mark = recordedManually ?? {
    sentAt: new Date().toISOString(), actorId: input.actorUserId,
    channel: input.manualChannel, note: text(input.note),
  }

  if (recordedManually) {
    const issue = await facilityReplyIssue(input.companyId, request)
    if (issue) throw new Error(issue.message)
  } else {
    let update = supabaseService
      .from('grid_owner_information_requests')
      .update({
        status: 'waiting_response',
        sent_at: mark.sentAt,
        metadata: {
          ...previousMetadata,
          manual_sent_by: mark.actorId,
          manual_sent_at: mark.sentAt,
          manual_channel: mark.channel,
          manual_note: mark.note,
          auto_send_allowed: false,
        },
        updated_at: mark.sentAt,
        updated_by: mark.actorId,
      })
      .eq('id', request.id)
      .eq('company_id', input.companyId)
      .eq('status', request.status)
    update = request.updated_at
      ? update.eq('updated_at', request.updated_at)
      : update.is('updated_at', null)

    const { data, error } = await update.select('id').maybeSingle()
    if (error) {
      checkFacilityWriteError(error)
      throw error
    }
    if (!data) throw new Error('Anläggningsbegäran har ändrats. Ladda om innan du markerar den som skickad.')
  }

  if (request.customer_id) {
    await emitCustomerProcessEvent({
      companyId: input.companyId,
      customerId: request.customer_id,
      customerSiteId: text(request.customer_site_id),
      eventType: 'facility_lookup.manual_sent',
      title: 'Anläggningsbegäran skickad manuellt',
      message: 'Begäran har markerats som skickad till nätägaren.',
      actorUserId: mark.actorId,
      status: 'waiting_response',
      severity: 'info',
      source: 'facility_lookup_workflow',
      payload: {
        request_id: request.id,
        manual_channel: mark.channel,
        manual_note: mark.note,
      },
      idempotencyKey: `facility_lookup.manual_sent:${request.id}:${mark.sentAt.slice(0, 16)}`,
    })
  }

  revalidatePath('/admin/facility-requests')
  if (request.customer_id) revalidatePath(`/admin/customers/${request.customer_id}`)
  return { ok: true, status: 'waiting_response' as const, requestId: request.id }
}

export async function completeFacilityLookup(input: CompleteFacilityLookupInput) {
  const request = await loadFacilityRequest(input.companyId, input.requestId)
  const facilityId = text(input.facilityId) ?? text(request.facility_id)
  const meteringPointId = text(input.meteringPointId) ?? text(request.metering_point_id)
  const gridAreaCode = text(input.gridAreaCode) ?? text(request.grid_area_code)
  const priceAreaCode = normalizePriceArea(input.priceAreaCode) ?? normalizePriceArea(request.price_area)

  if (!facilityId && !meteringPointId) {
    throw new Error('Anläggnings-ID eller mätpunkt måste anges innan begäran kan slutföras.')
  }
  // Ett automatiskt svar har redan prövats och går annars till granskning.
  if (!input.automaticInbound) {
    assertChangedIdCheckDigit(facilityId)
    assertChangedIdCheckDigit(meteringPointId)
  }

  // The RPC owns the complete transactional write: it validates the canonical
  // geographical owner, creates a facility_verified customer_site_resolution,
  // binds the site to that resolution, and commits facility/metering data.
  // TypeScript must not mutate that resolution in a second step.
  const rpcClient = supabaseService as unknown as {
    rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>
  }
  const automatic = input.automaticInbound
  const { data, error } = await rpcClient.rpc(automatic ? 'gridex_apply_manual_facility_reply_v1' : 'gridex_complete_facility_response', automatic ? {
    p_company_id: input.companyId, p_request_id: input.requestId, p_inbound_id: automatic.inboundId,
    p_payload: { sourceHash: automatic.sourceHash, facility_id: facilityId, metering_point_id: meteringPointId,
      grid_area_code: gridAreaCode, price_area_code: priceAreaCode, raw_payload: input.rawPayload ?? {},
      extracted: asRecord(input.rawPayload?.extracted), facts: automatic.facts ?? {} },
  } : {
    p_company_id: input.companyId,
    p_request_id: input.requestId,
    p_actor_user_id: input.actorUserId ?? null,
    p_source: input.source,
    p_ediel_message_id: text(input.edielMessageId),
    p_facility_id: facilityId,
    p_metering_point_external_id: meteringPointId,
    p_grid_area_code: gridAreaCode,
    p_price_area_code: priceAreaCode,
    p_source_party_grid_owner_id: text(input.sourcePartyGridOwnerId),
    p_raw_payload: input.rawPayload ?? {},
    p_note: text(input.note),
  })
  if (error) {
    checkFacilityWriteError(error)
    throw new Error(`facility_completion_failed:${error.code ?? 'unknown'}:${error.message ?? 'unknown'}`)
  }

  const completion = atomicResult(data)
  if (!completion.requestId || completion.requestId !== input.requestId || !completion.customerId || !completion.customerSiteId) {
    throw new Error('facility_completion_invalid_result')
  }

  if (!completion.ok) {
    await emitCustomerProcessEvent({
      companyId: input.companyId,
      customerId: completion.customerId,
      customerSiteId: completion.customerSiteId,
      operationId: completion.operationId ?? text(request.operation_id),
      eventType: 'facility_data.conflict',
      title: 'Anläggningssvar kräver granskning',
      message: `Svaret stoppades säkert: ${completion.code ?? 'data_conflict'}.`,
      actorUserId: input.actorUserId ?? null,
      status: 'needs_review',
      severity: 'critical',
      actionRequired: true,
      source: 'facility_lookup_workflow',
      payload: { request_id: input.requestId, code: completion.code ?? 'data_conflict', source: input.source },
      idempotencyKey: `facility_data.conflict:${input.requestId}:${completion.code ?? 'data_conflict'}`,
    })
    return {
      ok: false as const,
      requestId: input.requestId,
      status: 'needs_review' as const,
      blockerCode: completion.code ?? 'data_conflict',
      facilityId: completion.facilityId ?? facilityId,
      meteringPointId: completion.meteringPointExternalId ?? meteringPointId,
      meteringPointRecordId: completion.meteringPointRecordId ?? null,
      customerId: completion.customerId,
      customerSiteId: completion.customerSiteId,
      operationId: completion.operationId ?? text(request.operation_id),
      nextStep: null,
    }
  }

  // An automatic retry returns the saved result of the original write,
  // so alreadyCompleted can still be false when alreadyApplied is true.
  if (completion.alreadyCompleted || completion.alreadyApplied) {
    const issue = await facilityReplyIssue(input.companyId, request)
    if (issue) throw new Error(issue.message)
  }

  const result: SuccessfulFacilityLookupCompletion = {
    ok: true,
    requestId: completion.requestId,
    status: 'completed',
    facilityId: completion.facilityId ?? facilityId,
    meteringPointId: completion.meteringPointExternalId ?? meteringPointId,
    meteringPointRecordId: completion.meteringPointRecordId ?? null,
    customerId: completion.customerId,
    customerSiteId: completion.customerSiteId,
    operationId: completion.operationId ?? text(request.operation_id),
    nextStep: null,
  }

  try {
    // Funktionen i databasen sätter inte fältet som nätägarens svar söker på.
    await fillEdielMeteringPointId({
      companyId: input.companyId,
      meteringPointId: completion.meteringPointRecordId,
      meterPointId: completion.meteringPointExternalId ?? meteringPointId,
      facilityId: completion.facilityId ?? facilityId,
    })

    // Only the website application is an ancillary projection now. The canonical
    // facility resolution is already committed atomically by the RPC.
    await updateWebsiteApplication({ companyId: input.companyId, request })

    await emitFacilityLookupCompletedEvent({
      companyId: input.companyId,
      customerId: completion.customerId,
      customerSiteId: completion.customerSiteId,
      meteringPointId: completion.meteringPointRecordId ?? null,
      operationId: completion.operationId ?? text(request.operation_id),
      requestId: input.requestId,
      actorUserId: input.actorUserId ?? null,
      source: input.source,
      payload: {
        facility_id: completion.facilityId ?? facilityId,
        metering_point_id: completion.meteringPointExternalId ?? meteringPointId,
        metering_point_record_id: completion.meteringPointRecordId ?? null,
        grid_area_code: completion.gridAreaCode ?? gridAreaCode,
        price_area_code: completion.priceAreaCode ?? priceAreaCode,
        resolution_id: completion.resolutionId ?? null,
        ediel_message_id: text(input.edielMessageId),
        atomic_completion: true,
        already_completed: completion.alreadyCompleted === true,
      },
    })

    await emitCustomerProcessEvent({
      companyId: input.companyId,
      customerId: completion.customerId,
      customerSiteId: completion.customerSiteId,
      meteringPointId: completion.meteringPointRecordId ?? null,
      operationId: completion.operationId ?? text(request.operation_id),
      eventType: 'facility_data.verified',
      title: 'Anläggningsuppgifter verifierade',
      message: 'Anläggnings-ID och/eller mätpunkt har sparats atomärt och processen kan fortsätta.',
      actorUserId: input.actorUserId ?? null,
      status: 'completed',
      severity: 'info',
      source: 'facility_lookup_workflow',
      payload: {
        request_id: input.requestId,
        source: input.source,
        facility_id: completion.facilityId ?? facilityId,
        metering_point_id: completion.meteringPointExternalId ?? meteringPointId,
        resolution_id: completion.resolutionId ?? null,
        atomic_completion: true,
      },
      idempotencyKey: `facility_data.verified:${input.requestId}:${completion.facilityId ?? completion.meteringPointExternalId ?? facilityId ?? meteringPointId}`,
    })

    if (input.triggerNextStep !== false) {
      result.nextStep = await evaluateAndRunNextCustomerStep({
        companyId: input.companyId,
        customerId: completion.customerId,
        siteId: completion.customerSiteId,
        operationId: completion.operationId ?? text(request.operation_id),
        trigger: 'facility_data_received',
        actorUserId: input.actorUserId ?? null,
        source: input.source,
      })
    }

    revalidatePath('/admin/facility-requests')
    revalidatePath(`/admin/customers/${completion.customerId}`)
  } catch (cause) {
    throw new FacilityLookupPostCommitError(input.companyId, input.requestId, result, cause)
  }
  return result
}
