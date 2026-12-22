// lib/operations/edielAutomation.ts

import { supabaseService } from '@/lib/supabase/service'
import type { SupplierSwitchRequestRow } from '@/lib/operations/types'
import type { EdielEnvironment } from '@/lib/ediel/types'
import { findOpenOutboundBySource } from '@/lib/cis/db'
import { createSupplierSwitchEvent, getSupplierSwitchRequestById } from '@/lib/operations/db'
import { getCustomerSiteById, getGridOwnerById, getMeteringPointById } from '@/lib/masterdata/db'
import { prepareAndQueueEdielZ03, prepareAndQueueEdielZ05, prepareAndQueueEdielZ09 } from '@/lib/ediel/orchestrator'
import { resolveSwitchEnvironment } from '@/lib/operations/switchEnvironment'
import { closeLeftoverTestOutbound } from '@/lib/operations/leftoverTestOutbound'
import { ensureSwitchSendBasis } from '@/lib/operations/switchSendBasis'
import { evaluateSupplierSwitchSchedule } from '@/lib/operations/supplierSwitchScheduler'
import {
  checkSupplierSwitchReadiness,
  persistSwitchReadinessSnapshot,
} from '@/lib/customer-operations/switchReadiness'

export type EnsureSwitchAutomationInput = {
  actorUserId: string
  switchRequestId: string
  communicationRouteId?: string | null
  /**
   * Set only by a server-side caller that means a named environment. Otherwise
   * the company's activation and the selected route decide (resolveSwitchEnvironment).
   */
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
    switchRequest.grid_owner_id
      ? getGridOwnerById(supabaseService, switchRequest.grid_owner_id)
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

  if (error) throw error
}

async function createAutomationEvent(params: {
  actorUserId: string
  switchRequestId: string
  message: string
  payload?: Record<string, unknown>
}) {
  return createSupplierSwitchEvent(supabaseService, {
    switchRequestId: params.switchRequestId,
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
    actorUserId: input.actorUserId,
    switchRequestId: context.switchRequest.id,
    validationSnapshot: {
      ...(ensureJson(context.switchRequest.validation_snapshot)),
      edielAutomationReadiness: snapshot,
      updatedVia: 'lib/operations/edielAutomation.ts',
    },
  })

  await createAutomationEvent({
    actorUserId: input.actorUserId,
    switchRequestId: context.switchRequest.id,
    message: 'Switch readiness snapshot uppdaterad för Ediel-automation.',
    payload: snapshot,
  })

  return snapshot
}

export async function ensureInitialSwitchEdielAutomation(
  input: EnsureSwitchAutomationInput
) {
  const context = await loadSwitchContext(input.switchRequestId)

  await ensureSwitchAutomationReadiness(input)

  // Never skipped, also when the gate below was run by the caller: the
  // environment is decided once and used for the gate and for the Z03.
  const companyId = context.switchRequest.company_id
  if (!companyId) throw new Error('Leverantörsbytet saknar bolag.')
  const dispatch = await resolveSwitchEnvironment({
    companyId, communicationRouteId: input.communicationRouteId, requested: input.environment,
  })
  const environment = dispatch.ok ? dispatch.environment : 'production'
  const stopWith = async (blockers: SwitchDispatchBlocker[], message: string) => {
    await createAutomationEvent({ actorUserId: input.actorUserId, switchRequestId: context.switchRequest.id, message, payload: { blockers } })
    return { alreadyQueued: false, blocked: true as const, blockers, outboundRequestId: null, message: null }
  }

  // Single dispatch policy: every Z03 path (admin "Prepare Z03", POA-upload
  // automation, next-step engine) passes the same send-window + readiness gate
  // that startSupplierSwitch enforces. Previously this path was ungated.
  if (!input.gateAlreadyChecked) {
    const blockers: SwitchDispatchBlocker[] = dispatch.ok ? [] : [...dispatch.blockers]

    const schedule = await evaluateSupplierSwitchSchedule({
      switchRequestId: context.switchRequest.id,
      companyId: context.switchRequest.company_id ?? null,
      requestedStartDate: context.switchRequest.requested_start_date ?? null,
      status: context.switchRequest.status ?? null,
      requestType: context.switchRequest.request_type,
      transactionSubtype: context.switchRequest.prodat_variant ?? context.switchRequest.prodat_reason ?? null,
      environment,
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
        environment,
        actorUserId: input.actorUserId,
        treatNormalIssuesAsBlockers: false,
      })
      await persistSwitchReadinessSnapshot({
        switchRequestId: context.switchRequest.id,
        companyId: readinessCompanyId,
        snapshot: readiness.readinessSnapshot,
      }).catch(() => undefined)
      if (!readiness.ready) blockers.push(...readiness.blockers)
    }

    if (blockers.length > 0) return stopWith(blockers, 'Z03 blockerades av sändfönster/readiness-kontrollen.')
  } else {
    if (!dispatch.ok) return stopWith(dispatch.blockers, 'Z03 stoppades: bolaget eller vägen är inte klar för skarp sändning.')
    await createAutomationEvent({
      actorUserId: input.actorUserId,
      switchRequestId: context.switchRequest.id,
      message: `Z03-gate hoppades över: kontroll redan utförd av ${input.gateAlreadyChecked.by}.`,
      payload: { gateAlreadyCheckedBy: input.gateAlreadyChecked.by },
    })
  }

  let existingOutbound = await findOpenOutboundBySource({
    sourceType: 'supplier_switch_request',
    sourceId: context.switchRequest.id,
    requestType: 'supplier_switch',
  })
  // A dispatch made in the test environment is never the customer's real switch.
  if (await closeLeftoverTestOutbound({ companyId, switchRequestId: context.switchRequest.id, actorUserId: input.actorUserId, environment, open: existingOutbound })) existingOutbound = null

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
        actorUserId: input.actorUserId,
        switchRequestId: context.switchRequest.id,
        message: 'Befintlig outbound och PRODAT Z03 hittades för switch request. Ingen ny fil skapades.',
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
      actorUserId: input.actorUserId,
      switchRequestId: context.switchRequest.id,
      message: 'Befintlig outbound hittad, men ingen PRODAT Z03. Skapar Ediel-fil från samma outbound.',
      payload: {
        outboundRequestId: existingOutbound.id,
        status: existingOutbound.status,
      },
    })
  }

  const basis = await ensureSwitchSendBasis({ companyId, switchRequestId: context.switchRequest.id, actorUserId: input.actorUserId, environment })
  if (!basis.ok) return stopWith(basis.blockers, 'Z03 stoppades: uppgifter om fakturamottagare eller fullmakt saknas.')

  const message = await prepareAndQueueEdielZ03({
    actorUserId: input.actorUserId,
    switchRequestId: context.switchRequest.id,
    communicationRouteId: input.communicationRouteId ?? null,
    environment,
  })

  await createAutomationEvent({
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
  // Z03 has one way out: the gate, the environment and the send basis above.
  if (input.step === 'Z03') {
    const automation = await ensureInitialSwitchEdielAutomation(input)
    if (automation.blocked) throw new Error(automation.blockers[0]?.message ?? 'Bytet kan inte skickas än.')
    return automation.message
  }

  const context = await loadSwitchContext(input.switchRequestId)

  await ensureSwitchAutomationReadiness({
    actorUserId: input.actorUserId,
    switchRequestId: context.switchRequest.id,
    communicationRouteId: input.communicationRouteId ?? null,
  })

  // Z05 and Z09 come from the grid owner; Ediel refuses to send them.
  const params = { actorUserId: input.actorUserId, switchRequestId: context.switchRequest.id, communicationRouteId: input.communicationRouteId ?? null }
  return input.step === 'Z05' ? prepareAndQueueEdielZ05(params) : prepareAndQueueEdielZ09(params)
}

// The legacy syncInboundProdatToSwitchStatus helper was removed. Inbound PRODAT
// switch status transitions have exactly one writer:
// applyInboundBusinessStateMachine in lib/ediel/flows/inboundBusinessStateMachine.ts.
