import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { applySupplyMarketSource, type SupplyCommitScope } from './supplyMarketTransition'
import { projectLegacySupplyEndFollowup, projectSupplyEndFollowup } from './supplyEndFollowup'
import {publishSourceSwitchCommit, type SourceSwitchCommitObserver} from './sourceSwitchCommit'
import { supabaseService } from '@/lib/supabase/service'
import { createEdielMessageEvent } from '@/lib/ediel/db'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { productionReceiptReasons } from '@/lib/ediel/production/productionReceipt'
import { gridexBusinessMessageLabel } from '@/lib/ediel/businessLabels'
import { decideProdatLifecycle } from '@/lib/ediel/stateMachines/prodatLifecycle'
import { applyInboundZ15PermissionState } from '@/lib/ediel/flows/prodatPermissionLifecycle'
import { enqueueCustomerLifecycleNotification } from '@/lib/customer-notifications/notificationOrchestrator'
import { startAssignedSupplyInformationDurably } from '@/lib/customer-notifications/assignedSupplyDelivery'
import { transitionCorrelatedCustomerApplicationWorkflow } from '@/lib/website/customerApplicationWorkflowBridge'
import { deriveEdielReviewProcessDecision } from '@/lib/ediel/operations/processNextAction'

export type InboundBusinessOutcome =
  | 'grid_owner_information_received'
  | 'supplier_switch_accepted'
  | 'supplier_switch_completed'
  | 'supplier_switch_cancelled_before_start'
  | 'production_receipt_cancelled'
  | 'assigned_supply_started'
  | 'mandatory_purchase_supply_started'
  | 'supply_termination_requested'
  | 'supply_terminated'
  | 'supply_continuation_confirmed'
  | 'masterdata_update_received'
  | 'meter_change_received'
  | 'permission_requested'
  | 'permission_confirmed'
  | 'permission_rejected'
  | 'permission_ended'
  | 'permission_continues'
  | 'unexpected_direction_review'
  | 'metering_values_received'
  | 'business_rejection'
  | 'technical_rejection'
  | 'metering_values_error'
  | 'manual_review_required'
  | 'ignored'

export type InboundBusinessStateResult = {
  outcome: InboundBusinessOutcome
  tenantMessage: string
  reviewRequired: boolean
  updated: string[]
  metadata: Record<string, unknown>
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function readPayloadRecord(message: EdielMessageRow): Record<string, unknown> {
  const parsed = message.parsed_payload
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
}

async function strictInsert(table: string, values: Record<string, unknown>) {
  const { data, error } = await supabaseService.from(table).insert(values).select('id').single()
  if (error) throw error
  const id = text((data as { id?: string } | null)?.id)
  if (!id) throw new Error(`business_state_insert_missing_id:${table}`)
  return id
}

async function recordEvent(input: {
  actorUserId: string
  message: EdielMessageRow
  result: InboundBusinessStateResult
}) {
  await createEdielMessageEvent({
    actorUserId: input.actorUserId,
    edielMessageId: input.message.id,
    eventType: 'manual_note',
    eventStatus: input.result.reviewRequired ? 'warning' : 'success',
    message: input.result.tenantMessage,
    payload: {
      businessStateMachine: true,
      outcome: input.result.outcome,
      tenantMessage: input.result.tenantMessage,
      updated: input.result.updated,
      reviewRequired: input.result.reviewRequired,
      ...input.result.metadata,
    },
  })
}



async function createReviewCase(input: {
  message: EdielMessageRow
  companyId: string
  switchRequestId?: string | null
  caseType: 'other' | 'business_rejection' | 'technical_rejection' | 'metering_values_error'
  reviewIntent?: 'final_metering_and_billing' | 'supply_continuation_review' | 'meter_change_review' | 'masterdata_update_review' | 'ediel_unexpected_direction'
  title: string
  description: string
  nextAction?: string | null
  priority?: 'normal' | 'high'
}) {
  return strictInsert('customer_cases', {
    company_id: input.companyId,
    customer_id: input.message.customer_id ?? null,
    site_id: input.message.site_id ?? null,
    metering_point_id: input.message.metering_point_id ?? null,
    supplier_switch_request_id: input.switchRequestId ?? input.message.switch_request_id ?? null,
    case_type: input.caseType,
    status: 'open',
    priority: input.priority ?? 'normal',
    title: input.title,
    description: input.description,
    reason_category: input.reviewIntent ?? 'ediel_inbound_review',
    next_action: input.nextAction ?? null,
    source: 'ediel_inbound_state_machine',
    metadata: {
      process_next_action: deriveEdielReviewProcessDecision({message:input.message,reviewIntent:input.reviewIntent,nextAction:input.nextAction}),
      ...(input.reviewIntent ? { review_intent: input.reviewIntent } : {}),
      source_ediel_message_id: input.message.id,
      message_family: input.message.message_family,
      message_code: input.message.message_code,
      payload: readPayloadRecord(input.message),
    },
  })
}

function outcomeForMessage(message: EdielMessageRow): InboundBusinessOutcome {
  const family = String(message.message_family ?? '').toUpperCase()
  const code = String(message.message_code ?? '').toUpperCase()
  const outcome = String(message.ack_outcome ?? '').toLowerCase()
  const status = String(message.status ?? '').toLowerCase()

  if (family === 'APERAK' && (outcome === 'negative' || status === 'failed')) return 'business_rejection'
  if (family === 'CONTRL' && (outcome === 'negative' || status === 'failed')) return 'technical_rejection'
  if (family === 'UTILTS_ERR') return 'metering_values_error'
  if (family === 'UTILTS' && code === 'E66') return 'metering_values_received'
  if (family === 'PRODAT') {
    const lifecycle = decideProdatLifecycle(message)
    if (lifecycle) return lifecycle.outcome
  }
  return 'ignored'
}

function tenantMessageForOutcome(outcome: InboundBusinessOutcome, message: EdielMessageRow): string {
  if (outcome === 'grid_owner_information_received') return 'Svar från nätägaren mottaget.'
  if (outcome === 'supplier_switch_accepted') return 'Leverantörsbytet är bekräftat av nätägaren.'
  if (outcome === 'supplier_switch_cancelled_before_start') return 'Leverantörsbytet har återtagits och ska inte starta.'
  if (outcome === 'production_receipt_cancelled') return 'Mottagningen av el har återtagits från den ursprungliga startdagen.'
  if (outcome === 'assigned_supply_started') return 'Anvisad elleverans har registrerats.'
  if (outcome === 'mandatory_purchase_supply_started') return 'Mottagningspliktig leverans har registrerats.'
  if (outcome === 'supply_termination_requested') return 'Begäran om att avsluta leveransen är registrerad.'
  if (outcome === 'supply_terminated') return 'Leveransen upphör enligt nätägarens besked.'
  if (outcome === 'supply_continuation_confirmed') return 'Nätägaren har återtagit det tidigare leveransslutet. Kontrollera att avtalet gäller innan faktureringen fortsätter.'
  if (outcome === 'masterdata_update_received') return 'Ändrade kund-/anläggningsuppgifter är mottagna och väntar på säker granskning.'
  if (outcome === 'meter_change_received') return 'Mätarbyte är mottaget och väntar på säker granskning.'
  if (outcome === 'permission_requested') return 'Begäran om mätvärdesrapportering är registrerad.'
  if (outcome === 'permission_confirmed') return 'Mätvärdesåtkomsten är godkänd.'
  if (outcome === 'permission_rejected') return 'Mätvärdesåtkomsten har nekats.'
  if (outcome === 'permission_ended') return 'Mätvärdesrapporteringen har avslutats.'
  if (outcome === 'permission_continues') return 'Mätvärdesrapporteringen fortsätter. Tidigare avslut har återtagits.'
  if (outcome === 'unexpected_direction_review') return 'Ediel-meddelandet har oväntad riktning för Gridex marknadsroll och har stoppats för granskning.'
  if (['supplier_switch_completed'].includes(outcome)) return 'Leveransförändringen är mottagen.'
  if (outcome === 'metering_values_received') return 'Mätvärden är mottagna och behandlas för fakturering.'
  if (outcome === 'business_rejection') return 'Mottagaren har avvisat meddelandet. Åtgärd krävs.'
  if (outcome === 'technical_rejection') return 'Meddelandet har tekniskt formatfel. Plattformsadministratör behöver granska.'
  if (outcome === 'metering_values_error') return 'Fel i mätvärdesmeddelande. Plattformsadministratör behöver granska.'
  const lifecycle = decideProdatLifecycle(message)
  return gridexBusinessMessageLabel({
    family: message.message_family,
    code: message.message_code,
    subtype: lifecycle?.subtype ?? null,
  }, 'tenant')
}

// The inbox row may lack a point. Only the native Z04 commit and its own
// recorded switch and period can bind a confirmation to a contract and date.
async function confirmedNotice(message: EdielMessageRow, commits: SupplyCommitScope[], matchedId?: string | null) {
  const company = message.company_id
  if (!company || !message.customer_id || message.direction !== 'inbound' || message.message_family !== 'PRODAT' ||
      message.message_code !== 'Z04') return null
  const matches = commits.filter(scope => scope.customerId === message.customer_id &&
    (message.site_id == null || scope.siteId === message.site_id) &&
    (message.metering_point_id == null || scope.meteringPointId === message.metering_point_id) &&
    (message.switch_request_id == null || scope.switchRequestId === message.switch_request_id) &&
    (matchedId == null || scope.switchRequestId === matchedId))
  if (matches.length !== 1) return null
  const [scope] = matches
  const [switchRead, periodRead] = await Promise.all([
    tenantSelect(company, 'supplier_switch_requests',
      'id,company_id,customer_id,site_id,customer_site_id,metering_point_id,contract_id,customer_contract_id,status,inbound_z04_message_id,confirmed_start_date')
      .eq('id', scope.switchRequestId).eq('customer_id', scope.customerId).eq('site_id', scope.siteId)
      .eq('metering_point_id', scope.meteringPointId).eq('inbound_z04_message_id', message.id).maybeSingle<Record<string, unknown>>(),
    tenantSelect(company, 'customer_supply_periods',
      'id,company_id,customer_id,metering_point_id,contract_id,customer_contract_id,status,source,source_process,source_switch_request_id,source_message_id,start_date')
      .eq('id', scope.supplyPeriodId).eq('customer_id', scope.customerId).eq('metering_point_id', scope.meteringPointId)
      .eq('source_message_id', message.id).eq('source_switch_request_id', scope.switchRequestId).maybeSingle<Record<string, unknown>>(),
  ])
  const request = switchRead.data
  const period = periodRead.data
  if (switchRead.error || periodRead.error || switchRead.status !== 200 || periodRead.status !== 200 || !request || !period ||
      request.company_id !== company || period.company_id !== company || request.customer_id !== scope.customerId ||
      period.customer_id !== scope.customerId || request.id !== scope.switchRequestId || period.id !== scope.supplyPeriodId ||
      request.site_id !== scope.siteId || (request.customer_site_id != null && request.customer_site_id !== scope.siteId) ||
      request.metering_point_id !== scope.meteringPointId || period.metering_point_id !== scope.meteringPointId ||
      request.inbound_z04_message_id !== message.id || period.source_message_id !== message.id ||
      period.source_switch_request_id !== request.id || period.source !== 'ediel_qualified_source' ||
      period.source_process !== 'supplier_switch_confirmation' || !period.start_date || period.start_date !== request.confirmed_start_date ||
      !((request.status === 'accepted' && period.status === 'confirmed_by_grid_owner') ||
        (request.status === 'completed' && period.status === 'active'))) return null
  const contractId = text(period.contract_id)
  if (!contractId || period.customer_contract_id !== contractId || (request.contract_id ?? request.customer_contract_id) !== contractId ||
      (request.customer_contract_id != null && request.customer_contract_id !== contractId)) return null
  return { ...scope, contractId, startDate: period.start_date }
}

export async function applyInboundBusinessStateMachine(input: {
  actorUserId: string
  message: EdielMessageRow
  matchedSwitchRequestId?: string | null
  customerInfoRequestId?: string | null
  permissionSourceResult?: { applied: boolean; targetId: string | null; reason?: string | null }
  source?: string
  onSourceSwitchCommitted?: SourceSwitchCommitObserver
  committedSupplyResult?: Awaited<ReturnType<typeof applySupplyMarketSource>>
}): Promise<InboundBusinessStateResult> {
  let outcome = outcomeForMessage(input.message)
  const updated: string[] = []
  let reviewRequired = [
    'business_rejection',
    'technical_rejection',
    'metering_values_error',
    'manual_review_required',
    'permission_rejected',
    'masterdata_update_received',
    'meter_change_received',
    'unexpected_direction_review',
  ].includes(outcome)
  let tenantMessage = tenantMessageForOutcome(outcome, input.message)
  const companyId = input.message.company_id ?? text(readPayloadRecord(input.message).resolved_company_id) ?? null
  if (!companyId && outcome !== 'ignored') throw new Error('business_state_company_required')
  const prodatLifecycle = String(input.message.message_family ?? '').toUpperCase() === 'PRODAT'
    ? decideProdatLifecycle(input.message)
    : null
  // H is a bilateral process. Its policy projection remains a review hint;
  // only the protected native owner may establish an actual own supply effect.
  // Source identity is the entire RPC input: parsed capability flags, dates and
  // correlation hints cannot select or qualify a period or sent original.
  // A result committed earlier in this same reception is the first apply,
  // not a replay; reuse it instead of re-reading an idempotent outcome.
  let sourceSupplyResult: Awaited<ReturnType<typeof applySupplyMarketSource>> | undefined = input.committedSupplyResult
  if (outcome === 'manual_review_required' && prodatLifecycle?.subtype === 'H'
    && input.message.direction === 'inbound' && ['Z04','Z05'].includes(String(input.message.message_code ?? '').toUpperCase())) {
    sourceSupplyResult ??= await applySupplyMarketSource({ actorUserId: input.actorUserId,message: input.message })
    if (sourceSupplyResult.applied) {
      outcome = input.message.message_code === 'Z04' ? 'supplier_switch_accepted' : 'supply_terminated'
      reviewRequired = false
      tenantMessage = tenantMessageForOutcome(outcome,input.message)
    } else tenantMessage = 'Det bilaterala svaret inväntar aktuellt dokumenterat avtal och källbunden koppling till egna objekt och giltighetstid.'
  }

  if (outcome === 'permission_confirmed' || outcome === 'permission_rejected') {
    if (!input.permissionSourceResult?.applied) {
      reviewRequired = true
      tenantMessage = 'Mottaget tillståndssvar inväntar säker koppling till originalbegäran och berörda objekt.'
      outcome = 'manual_review_required'
    } else updated.push('metering_permissions', 'metering_permission_sites')
  }

  // Z02 request status and verified data belong to the canonical atomic core.
  // This semantic projection cannot upgrade a held response or replace its
  // committed snapshot using a cached request hint.

  let confirmedScopes: SupplyCommitScope[] = []
  if (outcome === 'supplier_switch_accepted') {
    const sourceResult = sourceSupplyResult ?? await applySupplyMarketSource({ actorUserId: input.actorUserId,message: input.message })
    if (!sourceResult.applied) {
      outcome = 'manual_review_required';reviewRequired = true
      tenantMessage = 'Leverantörsbytet inväntar källbunden koppling till hela svaret, skickat original och rätt avtal.'
    } else {
      updated.push('supplier_switch_requests','customer_supply_periods')
      confirmedScopes = sourceResult.commits
      // A native whole-source transaction names every exact committed scope.
      // Correlation hints and mutable parsed dates cannot select a different row.
      for (const scope of sourceResult.commits) await publishSourceSwitchCommit(input.onSourceSwitchCommitted, {
        message: { ...input.message,customer_id: scope.customerId,metering_point_id: scope.meteringPointId,site_id: scope.siteId },
        switchRequestId: scope.switchRequestId,supplyPeriodId: scope.supplyPeriodId,
      })
    }
  }

  if (['assigned_supply_started', 'mandatory_purchase_supply_started', 'supplier_switch_cancelled_before_start', 'supply_terminated', 'supply_continuation_confirmed'].includes(outcome)) {
    const sourceResult = sourceSupplyResult ?? await applySupplyMarketSource({ actorUserId: input.actorUserId, message: input.message })
    if (!sourceResult.applied) {
      const production = outcome === 'mandatory_purchase_supply_started'
      reviewRequired = true; outcome = 'manual_review_required'
      tenantMessage = sourceResult.reason === 'regulated_supply_authentic_ground_required'
        ? 'Anvisning eller mottagningsplikt inväntar dokumenterat mandat, rätt nätområde och verifierad rättslig grund.'
        : production ? `Mottagningen av el inväntar en handläggare. ${productionReceiptReasons(sourceResult).join(' ')}`
        : 'Leveranshändelsen inväntar säker koppling till rätt original, objekt och giltighetstid.'
    } else if (outcome === 'supplier_switch_cancelled_before_start' && sourceResult.planKind === 'cancel_receipt') {
      outcome = 'production_receipt_cancelled'
      tenantMessage = tenantMessageForOutcome(outcome, input.message)
      if (sourceResult.periods.length) updated.push('customer_supply_periods')
    } else {
      updated.push('customer_supply_periods')
      if (outcome === 'supplier_switch_cancelled_before_start') updated.push('supplier_switch_requests')
      if (outcome === 'assigned_supply_started' || outcome === 'mandatory_purchase_supply_started') {
        tenantMessage = outcome === 'assigned_supply_started' ? 'Anvisningsprocessen och nätägarens starttid är registrerade.' : 'Den separata produktions- och mottagningsrelationen är registrerad.'
      }
      if (outcome === 'supply_terminated' && sourceResult.periods.some(p => p.status === 'ending')) tenantMessage = 'Leveransslutet är registrerat och träder i kraft vid nätägarens giltiga sluttid.'
      if (outcome === 'supply_terminated' && companyId && input.message.company_id === companyId) {
        const scope = { companyId, actorUserId: input.actorUserId }
        // An exact current transition owns legacy final work. Partition-owned
        // reception already projects its immutable object receipts.
        if (sourceResult.partition === null) {
          const periods = new Set(sourceResult.periods
            .filter(period => period.status === 'ending' || period.status === 'ended')
            .map(period => period.id))
          for (const supplyPeriodId of periods) {
            const result = await projectLegacySupplyEndFollowup({ ...scope, sourceMessageId: input.message.id, supplyPeriodId })
            if (result.status === 'created') updated.push('customer_cases')
          }
        } else if (!input.committedSupplyResult) {
          for (const effectReceiptId of sourceResult.effectReceiptIds) {
            const result = await projectSupplyEndFollowup({ ...scope, effectReceiptId })
            if (result.sourceMessageId !== input.message.id) throw Error('supply_followup_result_source_mismatch')
            if (result.status === 'created') updated.push('customer_cases')
          }
        }
      }
    }
  }


  if (outcome === 'permission_ended' || outcome === 'permission_continues') {
    const permissionResult = await applyInboundZ15PermissionState({
      actorUserId: input.actorUserId,
      message: input.message,
    })
    if (permissionResult.applied) updated.push('metering_permissions')
    if (!permissionResult.applied) {
      reviewRequired = true; outcome = 'manual_review_required'
      tenantMessage = 'Tillståndshändelsen inväntar säker original- och objektkoppling.'
    } else if (permissionResult.status === 'active' && outcome === 'permission_ended') {
      tenantMessage = 'Tillståndets upphörandetid är registrerad; övriga giltiga objekt och framtida rapporteringstider bevaras.'
    }
  }

  if ((outcome === 'masterdata_update_received' || outcome === 'meter_change_received') && companyId) {
    const caseId = await createReviewCase({
      message: input.message,
      companyId,
      caseType: 'other',
      reviewIntent: outcome === 'meter_change_received' ? 'meter_change_review' : 'masterdata_update_review',
      title: outcome === 'meter_change_received'
        ? 'Mätarbyte mottaget – granska säker uppdatering'
        : 'Masterdataändring mottagen – granska säker uppdatering',
      description: outcome === 'meter_change_received'
        ? 'PRODAT Z10M mottogs. Nuvarande mätarhistorik får inte skrivas över destruktivt; använd safe-apply/granskning.'
        : 'PRODAT Z06 mottogs. Uppdatera endast verifierade fält via safe-apply och bevara historik/effective date.',
      nextAction: 'Granska Ediel safe-apply-förslaget innan masterdata ändras.',
    })
    if (caseId) updated.push('customer_cases')
  }

  if (outcome === 'unexpected_direction_review' && companyId) {
    const caseId = await createReviewCase({
      message: input.message,
      companyId,
      caseType: 'other',
      reviewIntent: 'ediel_unexpected_direction',
      title: 'Ediel-meddelande med oväntad marknadsriktning',
      description: 'Meddelandekoden ska normalt origineras av Gridex i den här marknadsrollen och får därför inte automatiskt ändra kund-, leverans- eller tillståndsstatus när den kommer inbound.',
      nextAction: 'Verifiera avsändarroll, meddelandekod, subtype och route innan någon affärseffekt tillåts.',
      priority: 'high',
    })
    if (caseId) updated.push('customer_cases')
  }

  if (outcome === 'business_rejection' || outcome === 'technical_rejection' || outcome === 'metering_values_error') {
    if (!companyId) throw new Error('business_state_company_required')
    await createReviewCase({
      message: input.message,
      companyId,
      switchRequestId: input.matchedSwitchRequestId ?? null,
      caseType: outcome,
      title: tenantMessage,
      description: tenantMessage,
      priority: outcome === 'technical_rejection' ? 'high' : 'normal',
    }).then((id) => { if (id) updated.push('customer_cases') })
  }

  const receiptCancelled = outcome === 'production_receipt_cancelled'
  const result: InboundBusinessStateResult = {
    outcome,
    tenantMessage,
    reviewRequired,
    updated,
    metadata: {
      companyId,
      messageFamily: input.message.message_family,
      messageCode: input.message.message_code,
      matchedSwitchRequestId: receiptCancelled ? null : input.matchedSwitchRequestId ?? null,
      customerInfoRequestId: input.customerInfoRequestId ?? null,
      source: input.source ?? null,
      prodatProcess: receiptCancelled ? 'mandatory_purchase' : prodatLifecycle?.process ?? null,
      prodatSubtype: prodatLifecycle?.subtype ?? null,
      prodatState: receiptCancelled ? outcome : prodatLifecycle?.state ?? null,
    },
  }

  if (outcome !== 'ignored') await recordEvent({ actorUserId: input.actorUserId, message: input.message, result })

  const workflowState =
    outcome === 'supplier_switch_accepted' ? 'switch_confirmed'
      : outcome === 'supplier_switch_completed' ? 'completed'
        : outcome === 'business_rejection' || outcome === 'technical_rejection' ? 'switch_rejected'
          : outcome === 'manual_review_required' || outcome === 'unexpected_direction_review' ? 'manual_review'
            : null
  if (workflowState && companyId && input.message.customer_id) {
    await transitionCorrelatedCustomerApplicationWorkflow({
      companyId,
      customerId: input.message.customer_id,
      siteId: input.message.site_id ?? null,
      operationId: text(readPayloadRecord(input.message).operation_id),
      state: workflowState,
      eventCode: `workflow.ediel.${outcome}`,
      reasonCode: workflowState === 'switch_rejected' || workflowState === 'manual_review' ? outcome : null,
      idempotencyKey: `workflow.ediel:${input.message.id}:${outcome}`,
      snapshotPatch: {
        next_action: workflowState === 'completed' ? 'none' : workflowState,
        ediel_message_id: input.message.id,
        supplier_switch_request_id: input.matchedSwitchRequestId ?? null,
        inbound_outcome: outcome,
      },
    })
  }

  const notificationEvent =
    outcome === 'supplier_switch_accepted' ? 'supplier_switch.accepted'
      : outcome === 'supplier_switch_completed' ? 'supply_period.activated'
        : outcome === 'business_rejection' || outcome === 'technical_rejection' ? 'supplier_switch.rejected'
          : null
  if (notificationEvent && companyId && input.message.customer_id) {
    const accepted = notificationEvent === 'supplier_switch.accepted'
    const notice = accepted
      ? await confirmedNotice(input.message, confirmedScopes, input.matchedSwitchRequestId).catch(() => null)
      : null
    if (accepted && !notice) {
      // Preserve the committed outcome and the T24 watch. Never invent a recipient.
      console.warn('[inbound-business-state] switch confirmation notice requires verified supply scope')
      return result
    }
    await enqueueCustomerLifecycleNotification({
      companyId,
      customerId: input.message.customer_id,
      eventType: notificationEvent,
      sourceEventId: `ediel:${input.message.id}:${outcome}`,
      siteId: notice?.siteId ?? input.message.site_id ?? null,
      meteringPointId: notice?.meteringPointId ?? input.message.metering_point_id ?? null,
      contractId: notice?.contractId ?? text(readPayloadRecord(input.message).contract_id),
      payload: {
        ediel_message_id: input.message.id,
        supplier_switch_request_id: notice?.switchRequestId ?? input.matchedSwitchRequestId ?? null,
        outcome,
        ...result.metadata,
        ...(notice && { start_date: notice.startDate }),
      },
    }).catch((error) => {
      console.warn('[inbound-business-state] lifecycle notification enqueue skipped', error)
    })
  }
  // G2-ANVISAD-INFO: anvisningen är registrerad. Kunden får notisen direkt, och
  // kvartalsinformationen schemaläggs. Idempotent per meddelande.
  if (outcome === 'assigned_supply_started' && companyId && input.message.customer_id) {
    // PROD-03: ett fel här sparas som en uppgift och försöks igen av det schemalagda jobbet.
    await startAssignedSupplyInformationDurably({
      companyId,
      customerId: input.message.customer_id,
      siteId: input.message.site_id ?? null,
      meteringPointId: input.message.metering_point_id ?? null,
      sourceMessageId: input.message.id,
      assignedAt: String(input.message.message_received_at ?? input.message.created_at ?? new Date().toISOString()),
    }).catch((error) => {
      console.error('[inbound-business-state] information vid anvisning kunde varken startas eller sparas', error)
    })
  }
  // Uppgiften om ett mottaget Z04A eller Z04D skapas i inboundProcessing, innan svaret (NY.35, NY.60, SV.08).
  return result
}
