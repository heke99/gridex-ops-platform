// lib/operations/edielAutomation.ts

import { isQueuedNormalSwitch, prepareQueuedSwitch } from './prepareQueuedSwitch'
import { supabaseService } from '@/lib/supabase/service'
import type { SupplierSwitchRequestRow } from '@/lib/operations/types'
import type { EdielEnvironment } from '@/lib/ediel/types'
import { findOpenOutboundBySource } from '@/lib/cis/db'
import { createSupplierSwitchEvent, getSupplierSwitchRequestById } from '@/lib/operations/db'
import { getCustomerSiteById, getGridOwnerById, getMeteringPointById } from '@/lib/masterdata/db'
import { prepareAndQueueEdielZ03, prepareAndQueueEdielZ05, prepareAndQueueEdielZ09 } from '@/lib/ediel/orchestrator'
import { evaluateSupplierSwitchSchedule } from '@/lib/operations/supplierSwitchScheduler'
import {
  checkSupplierSwitchReadiness,
  persistSwitchReadinessSnapshot,
} from '@/lib/customer-operations/switchReadiness'

export type EnsureSwitchAutomationInput = {
  manualZ03?: true
  actorUserId: string
  switchRequestId: string
  /** Company authorized by the initial customer action, never a form field. */
  queuedCompanyId?: string
  communicationRouteId?: string | null
  /** Explicit server-selected environment for both validation and origination. */
  environment?: EdielEnvironment | null
  /**
   * Skips the schedule + readiness gate when the SAME operation AND environment already ran it
   * (e.g. the next-step engine validates readiness right before dispatch). The
   * reason is recorded on the switch event trail — never pass user input here.
   */
  gateAlreadyChecked?: { by: string } | null
}

export type SwitchDispatchBlocker = { code: string; message: string }

export type ContinueSwitchAutomationInput = {
  actorUserId: string
  switchRequestId: string
  step: 'Z03' | 'Z05' | 'Z09'
  communicationRouteId?: string | null
}

function ensureJson(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return {}
}

async function loadSwitchContext(
  switchRequestId: string
): Promise<{
  switchRequest: SupplierSwitchRequestRow
  site: Awaited<ReturnType<typeof getCustomerSiteById>> | null
  meteringPoint: Awaited<ReturnType<typeof getMeteringPointById>> | null
  gridOwner: Awaited<ReturnType<typeof getGridOwnerById>> | null
}> {
  const switchRequest = await getSupplierSwitchRequestById(supabaseService, switchRequestId)
  if (!switchRequest) {
    throw new Error('Switch request hittades inte')
  }

  const [site, meteringPoint, gridOwner] = await Promise.all([
    switchRequest.site_id ? getCustomerSiteById(supabaseService, switchRequest.site_id) : null,
    switchRequest.metering_point_id
      ? getMeteringPointById(supabaseService, switchRequest.metering_point_id)
      : null,
    switchRequest.grid_owner_id && switchRequest.company_id
      ? getGridOwnerById(supabaseService, switchRequest.grid_owner_id, switchRequest.company_id)
      : null,
  ])

  return {
    switchRequest,
    site,
    meteringPoint,
    gridOwner,
  }
}

function buildSwitchReadinessSnapshot(params: {
  switchRequest: SupplierSwitchRequestRow
  site: Awaited<ReturnType<typeof getCustomerSiteById>> | null
  meteringPoint: Awaited<ReturnType<typeof getMeteringPointById>> | null
  gridOwner: Awaited<ReturnType<typeof getGridOwnerById>> | null
}) {
  return {
    switchRequestId: params.switchRequest.id,
    switchStatus: params.switchRequest.status,
    requestType: params.switchRequest.request_type,
    customerId: params.switchRequest.customer_id,
    siteId: params.switchRequest.site_id,
    meteringPointId: params.switchRequest.metering_point_id,
    gridOwnerId: params.switchRequest.grid_owner_id,
    hasSite: Boolean(params.site),
    hasMeteringPoint: Boolean(params.meteringPoint),
    hasGridOwner: Boolean(params.gridOwner),
    siteName: params.site?.site_name ?? null,
    meterPointId: params.meteringPoint?.meter_point_id ?? null,
    gridOwnerName: params.gridOwner?.name ?? null,
    gridOwnerEdielId: params.gridOwner?.ediel_id ?? null,
    requestedStartDate: params.switchRequest.requested_start_date,
    externalReference: params.switchRequest.external_reference ?? null,
  }
}

async function writeSwitchValidationSnapshot(params: {
  actorUserId: string
  companyId: string | null
  switchRequestId: string
  validationSnapshot: Record<string, unknown>
}) {
  const { error } = await supabaseService
    .from('supplier_switch_requests')
    .update({
      validation_snapshot: params.validationSnapshot,
      updated_at: new Date().toISOString(),
      updated_by: params.actorUserId,
    })
    .eq('id', params.switchRequestId)
    .eq('company_id', params.companyId)

  if (error) throw error
}

async function createAutomationEvent(params: {
  actorUserId: string
  companyId: string | null
  switchRequestId: string
  message: string
  payload?: Record<string, unknown>
}) {
  return createSupplierSwitchEvent(supabaseService, {
    switchRequestId: params.switchRequestId,
    companyId: params.companyId,
    eventType: 'automation',
    eventStatus: 'info',
    message: params.message,
    payload: {
      ...(ensureJson(params.payload)),
      automationSource: 'lib/operations/edielAutomation.ts',
    },
  })
}

export async function ensureSwitchAutomationReadiness(
  input: EnsureSwitchAutomationInput
) {
  const context = await loadSwitchContext(input.switchRequestId)

  const snapshot = buildSwitchReadinessSnapshot(context)

  await writeSwitchValidationSnapshot({
    companyId: context.switchRequest.company_id ?? null,
    actorUserId: input.actorUserId,
    switchRequestId: context.switchRequest.id,
    validationSnapshot: {
      ...(ensureJson(context.switchRequest.validation_snapshot)),
      edielAutomationReadiness: snapshot,
      updatedVia: 'lib/operations/edielAutomation.ts',
    },
  })

  await createAutomationEvent({
    companyId: context.switchRequest.company_id ?? null,
    actorUserId: input.actorUserId,
    switchRequestId: context.switchRequest.id,
    message: 'Switch readiness sparat underlag uppdaterad för Ediel-automation.',
    payload: snapshot,
  })

  return snapshot
}

export async function ensureInitialSwitchEdielAutomation(
  input: EnsureSwitchAutomationInput
) {
  const context = await loadSwitchContext(input.switchRequestId)
  if (input.queuedCompanyId && (context.switchRequest.company_id !== input.queuedCompanyId ||
      !isQueuedNormalSwitch(context.switchRequest))) {
    throw new Error('Bytets status eller bolag har ändrats. Öppna ärendet på nytt.')
  }
  if (!isQueuedNormalSwitch(context.switchRequest)) return prepareInitial(input, context)

  const result = await prepareQueuedSwitch(context.switchRequest, input.actorUserId, switchRequest =>
    prepareInitial({ ...input, gateAlreadyChecked: null }, { ...context, switchRequest }))
  if (result.kind === 'prepared') return result.value
  if (result.kind === 'confirmed') {
    return { alreadyQueued: true, blocked: false as const, blockers: [] as SwitchDispatchBlocker[],
      outboundRequestId: result.outboundRequestId, message: null }
  }
  return { alreadyQueued: false, blocked: true as const, blockers: [{ code: result.code, message: result.message }],
    outboundRequestId: null, message: null }
}

async function prepareInitial(input: EnsureSwitchAutomationInput, context: Awaited<ReturnType<typeof loadSwitchContext>>) {
  await ensureSwitchAutomationReadiness(input)

  // Single dispatch policy: every Z03 path (admin "Prepare Z03", POA-upload
  // automation, next-step engine) passes the same send-window + readiness gate
  // that startSupplierSwitch enforces. Previously this path was ungated.
  if (!input.gateAlreadyChecked) {
    const blockers: SwitchDispatchBlocker[] = []

    const schedule = await evaluateSupplierSwitchSchedule({
      switchRequestId: context.switchRequest.id,
      companyId: context.switchRequest.company_id ?? null,
      requestedStartDate: context.switchRequest.requested_start_date ?? null,
      status: context.switchRequest.status ?? null,
      requestType: context.switchRequest.request_type,
      transactionSubtype: context.switchRequest.prodat_variant ?? context.switchRequest.prodat_reason ?? null,
      environment: input.environment ?? undefined,
      siteId: context.switchRequest.site_id ?? null,
      meteringPointId: context.switchRequest.metering_point_id ?? null,
    })
    if (!schedule.ok) blockers.push(...schedule.blockers)

    const readinessCompanyId = context.switchRequest.company_id ?? null
    const readinessSiteId = context.switchRequest.site_id ?? null
    if (readinessCompanyId && readinessSiteId && context.switchRequest.customer_id) {
      const readiness = await checkSupplierSwitchReadiness({
        companyId: readinessCompanyId,
        customerId: context.switchRequest.customer_id,
        siteId: readinessSiteId,
        switchRequestId: context.switchRequest.id,
        requestedStartDate: context.switchRequest.requested_start_date ?? null,
        environment: input.environment,
        treatNormalIssuesAsBlockers: false,
        dispatchQueuedSwitch: true,
      })
      await persistSwitchReadinessSnapshot({
        switchRequestId: context.switchRequest.id,
        companyId: readinessCompanyId,
        snapshot: readiness.readinessSnapshot,
      }).catch(() => undefined)
      if (!readiness.ready) blockers.push(...readiness.blockers)
    }

    if (blockers.length > 0) {
      await createAutomationEvent({
        companyId: context.switchRequest.company_id ?? null,
        actorUserId: input.actorUserId,
        switchRequestId: context.switchRequest.id,
        message: 'Z03 blockerades av sändfönster/readiness-kontrollen.',
        payload: { blockers },
      })
      return {
        alreadyQueued: false,
        blocked: true as const,
        blockers,
        outboundRequestId: null,
        message: null,
      }
    }
  } else {
    await createAutomationEvent({
      companyId: context.switchRequest.company_id ?? null,
      actorUserId: input.actorUserId,
      switchRequestId: context.switchRequest.id,
      message: `Z03-gate hoppades över: kontroll redan utförd av ${input.gateAlreadyChecked.by}.`,
      payload: { gateAlreadyCheckedBy: input.gateAlreadyChecked.by },
    })
  }

  // Queued Z03L has already checked the complete dispatch receipt under
  // the shared lease. Never infer a successful queue from a loose draft.
  const existingOutbound = isQueuedNormalSwitch(context.switchRequest) ? null : await findOpenOutboundBySource({
    sourceType: 'supplier_switch_request',
    sourceId: context.switchRequest.id,
    requestType: 'supplier_switch',
  })

  if (existingOutbound) {
    const { data: existingMessages, error: existingMessageError } = await supabaseService
      .from('ediel_messages')
      .select('id')
      .eq('outbound_request_id', existingOutbound.id)
      .eq('message_family', 'PRODAT')
      .eq('message_code', 'Z03')
      .neq('status', 'cancelled')
      .limit(1)

    if (existingMessageError) throw existingMessageError

    if ((existingMessages ?? []).length > 0) {
      await createAutomationEvent({
        companyId: context.switchRequest.company_id ?? null,
        actorUserId: input.actorUserId,
        switchRequestId: context.switchRequest.id,
        message: 'Befintlig outbound och bytesanmälan Z03 hittades för switch request. Ingen ny fil skapades.',
        payload: {
          outboundRequestId: existingOutbound.id,
          edielMessageId: existingMessages?.[0]?.id ?? null,
          status: existingOutbound.status,
        },
      })

      return {
        alreadyQueued: true,
        blocked: false as const,
        blockers: [] as SwitchDispatchBlocker[],
        outboundRequestId: existingOutbound.id,
        message: null,
      }
    }

    await createAutomationEvent({
      companyId: context.switchRequest.company_id ?? null,
      actorUserId: input.actorUserId,
      switchRequestId: context.switchRequest.id,
      message: 'Befintlig outbound hittad, men ingen bytesanmälan Z03. Skapar Ediel-fil från samma outbound.',
      payload: {
        outboundRequestId: existingOutbound.id,
        status: existingOutbound.status,
      },
    })
  }

  const message = await prepareAndQueueEdielZ03({
    ...(input.manualZ03 === true ? { manualZ03: true as const } : {}),
    actorUserId: input.actorUserId,
    switchRequestId: context.switchRequest.id,
    communicationRouteId: input.communicationRouteId ?? null,
    environment: input.environment ?? undefined,
  })

  await createAutomationEvent({
    companyId: context.switchRequest.company_id ?? null,
    actorUserId: input.actorUserId,
    switchRequestId: context.switchRequest.id,
    message: 'Initial switch automation körd och Z03 förberedd/köad.',
    payload: {
      edielMessageId: message.id,
      messageCode: message.message_code,
      outboundRequestId: message.outbound_request_id,
      communicationRouteId: message.communication_route_id,
    },
  })

  return {
    alreadyQueued: false,
    blocked: false as const,
    blockers: [] as SwitchDispatchBlocker[],
    outboundRequestId: message.outbound_request_id ?? null,
    message,
  }
}

export async function continueSwitchEdielAutomation(
  input: ContinueSwitchAutomationInput
) {
  const context = await loadSwitchContext(input.switchRequestId)

  await ensureSwitchAutomationReadiness({
    actorUserId: input.actorUserId,
    switchRequestId: context.switchRequest.id,
    communicationRouteId: input.communicationRouteId ?? null,
  })

  const message =
    input.step === 'Z03'
      ? await prepareAndQueueEdielZ03({
          actorUserId: input.actorUserId,
          switchRequestId: context.switchRequest.id,
          communicationRouteId: input.communicationRouteId ?? null,
        })
      : input.step === 'Z05'
        ? await prepareAndQueueEdielZ05({
            actorUserId: input.actorUserId,
            switchRequestId: context.switchRequest.id,
            communicationRouteId: input.communicationRouteId ?? null,
          })
        : await prepareAndQueueEdielZ09({
            actorUserId: input.actorUserId,
            switchRequestId: context.switchRequest.id,
            communicationRouteId: input.communicationRouteId ?? null,
          })

  await createAutomationEvent({
    companyId: context.switchRequest.company_id ?? null,
    actorUserId: input.actorUserId,
    switchRequestId: context.switchRequest.id,
    message: `Switch automation fortsatte med ${input.step}.`,
    payload: {
      edielMessageId: message.id,
      messageCode: message.message_code,
      outboundRequestId: message.outbound_request_id,
      communicationRouteId: message.communication_route_id,
    },
  })

  return message
}

// The legacy syncInboundProdatToSwitchStatus helper was removed. Inbound PRODAT
// switch status transitions have exactly one writer:
// applyInboundBusinessStateMachine in lib/ediel/flows/inboundBusinessStateMachine.ts.
