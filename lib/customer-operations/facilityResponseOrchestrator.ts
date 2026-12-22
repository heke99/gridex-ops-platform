import { completeFacilityLookup, FacilityLookupPostCommitError, type CompleteFacilityLookupInput } from '@/lib/facility/facilityLookupWorkflow'
import { evaluateCustomerIntake } from '@/lib/customer-operations/customerIntakeOrchestrator'
import { evaluateAndRunNextCustomerStep } from '@/lib/customer-operations/customerProcessNextStepEngine'
import { emitCustomerProcessEvent } from '@/lib/customer-operations/customerProcessEvents'
import { transitionCorrelatedCustomerApplicationWorkflow } from '@/lib/website/customerApplicationWorkflowBridge'
import { ensureManualSupplierInformationForSite } from '@/lib/customer-operations/ensureManualSupplierInformation'
import { GRIDEX_OWN_REVIEW_REASONS } from '@/lib/customer-operations/manualSupplierReadiness'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantUpdate } from '@/lib/supabase/tenantQuery'

type JsonRecord = Record<string, unknown>
type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>

/**
 * The contract the completed information request was made for, read inside the
 * company and only when the request still belongs to the same customer and site.
 * The intake then decides for that contract: a site with two contracts is no
 * ambiguity stop (samlad åtgärdsplan 2026-12-19, avsnitt 13 delspår 7).
 */
async function informationRequestContractId(input: {
  companyId: string
  requestId: string
  customerId: string
  siteId: string
}): Promise<string | null> {
  const { data, error } = await (tenantDb(input.companyId)
    .from('grid_owner_information_requests')
    .select('id,customer_id,customer_site_id,customer_contract_id') as ScopedSelect)
    .eq('id', input.requestId)
    .maybeSingle()
  if (error) throw error
  const row = (data as JsonRecord | null) ?? null
  if (!row || row.customer_id !== input.customerId || row.customer_site_id !== input.siteId) return null
  const contractId = row.customer_contract_id
  return typeof contractId === 'string' && contractId.trim() ? contractId.trim() : null
}

/**
 * The signed contract's switch job was parked until the grid owner answered,
 * and nothing else wakes it. When only the way out is closed, the job goes on:
 * it creates the switch and holds it for the same reason, and the held switch
 * is then checked again by itself until it can be sent.
 */
async function resumeParkedSwitchJob(input: { companyId: string; customerId: string; siteId: string; contractId: string | null }) {
  const now = new Date().toISOString()
  let query = tenantUpdate(input.companyId, 'customer_operation_jobs', { status: 'queued', attempts: 0, run_after: now, updated_at: now })
    .eq('customer_id', input.customerId).eq('customer_site_id', input.siteId)
    .eq('job_type', 'start_supplier_switch').eq('status', 'waiting_response')
    .eq('result->>redirect', 'manual_facility_information_request')
  if (input.contractId) query = query.eq('payload->>contract_id', input.contractId)
  const { error } = await query
  if (error) throw error
}

export type FacilityResponseOrchestratorResult = Awaited<ReturnType<typeof completeFacilityLookup>> & {
  intakeDecision: Awaited<ReturnType<typeof evaluateCustomerIntake>> | null
  supplierSwitchResult: Awaited<ReturnType<typeof evaluateAndRunNextCustomerStep>> | null
}

/**
 * Single business entrypoint for facility lookup responses.
 *
 * It keeps manual and inbound Z02 handling on the same path:
 * 1. complete the facility lookup request,
 * 2. write facility/metering data to the customer site,
 * 3. refresh the customer intake source-of-truth,
 * 4. start supplier-switch automation when the customer is ready.
 *
 * Z01/customer-masterdata repair remains available in its own flow; facility
 * lookup responses should not create a second Z01 before supplier switch.
 */
export async function completeFacilityLookupAndRunNextSteps(input: CompleteFacilityLookupInput): Promise<FacilityResponseOrchestratorResult> {
  const completion = await completeFacilityLookup({
    ...input,
    triggerNextStep: false,
  })

  let intakeDecision: Awaited<ReturnType<typeof evaluateCustomerIntake>> | null = null
  let supplierSwitchResult: Awaited<ReturnType<typeof evaluateAndRunNextCustomerStep>> | null = null

  if (completion.ok && (completion.meteringPointRecordId || input.automaticInbound)) {
    try {
      let actorUserId = input.actorUserId ?? null
      const continuation = input.automaticInbound ? await import('@/lib/inbound-mail/manualReplyApplication') : null
      const continuationScope = input.automaticInbound ? {
        companyId: input.companyId, customerId: completion.customerId, siteId: completion.customerSiteId,
        requestId: input.requestId, inboundId: input.automaticInbound.inboundId,
      } : null
      if (continuation && continuationScope) {
        const context = await continuation.readAppliedManualReplyContext(continuationScope)
        if (!context || context.sourceHash !== input.automaticInbound?.sourceHash) throw new Error('manual_reply_continuation_context_changed')
        actorUserId = context.actorUserId
        const supplier = await ensureManualSupplierInformationForSite({
          companyId: input.companyId, customerId: completion.customerId, siteId: completion.customerSiteId,
          actorUserId, operationId: completion.operationId, sourceRequestId: input.requestId,
        })
        // EU 2026/855 III.1 steg 1.2–1.4: the inquiry to the current supplier
        // runs in parallel and never stops the switch. Only Gridex's own check
        // of the customer (identity, inactive customer, automation actor) holds.
        if (supplier.status === 'needs_review' && supplier.blockerCode && GRIDEX_OWN_REVIEW_REASONS.has(supplier.blockerCode)) {
          supplierSwitchResult = {
            decision: 'manual_review',
            actionTaken: 'gridex_customer_review_required',
            blockers: [{ code: supplier.blockerCode,
              message: 'Gridex egen kontroll av kunden behöver granskas innan leverantörsbytet kan fortsätta.',
              metadata: { supplier_information_request_id: supplier.requestId ?? null } }],
          }
        }
      }

      if (!supplierSwitchResult) {
        const contractId = await informationRequestContractId({
          companyId: input.companyId,
          requestId: input.requestId,
          customerId: completion.customerId,
          siteId: completion.customerSiteId,
        })
        intakeDecision = await evaluateCustomerIntake({
          companyId: input.companyId,
          customerId: completion.customerId,
          siteId: completion.customerSiteId,
          contractId,
          actorUserId,
          apply: true,
          autoEnsureFacilityLookup: false,
        })

        if (completion.meteringPointRecordId && (intakeDecision.nextAction === 'start_supplier_switch' || intakeDecision.state === 'ready_for_supplier_switch')) {
          supplierSwitchResult = await evaluateAndRunNextCustomerStep({
            companyId: input.companyId,
            customerId: completion.customerId,
            siteId: completion.customerSiteId,
            operationId: completion.operationId,
            trigger: 'facility_data_received',
            actorUserId,
            source: input.source === 'ediel_inbound' ? 'ediel_inbound' : input.source === 'manual' ? 'manual' : 'system',
            skipZ01Finalization: true,
          })
        } else if (completion.meteringPointRecordId && intakeDecision.blockers.length > 0
          && intakeDecision.blockers.every((blocker) => blocker.source === 'route_readiness')) {
          await resumeParkedSwitchJob({ companyId: input.companyId, customerId: completion.customerId, siteId: completion.customerSiteId, contractId })
        }
      }

      const reviewRequired = supplierSwitchResult?.decision === 'manual_review'
        || supplierSwitchResult?.decision === 'blocked'
        || intakeDecision?.state === 'needs_admin_review' || intakeDecision?.nextAction === 'review_blocker'
      const reviewReasons = [...(supplierSwitchResult?.blockers ?? []), ...(intakeDecision?.blockers ?? [])].map(blocker => blocker.code)
      const workflowState = reviewRequired ? 'manual_review' : supplierSwitchResult?.decision === 'prepare_supplier_switch'
        ? 'switch_request_queued'
        : supplierSwitchResult?.decision === 'prepare_z01' || supplierSwitchResult?.decision === 'wait_for_ack'
          ? 'waiting_for_customer_data_response'
          : supplierSwitchResult?.decision === 'manual_review'
            ? 'manual_review'
            : supplierSwitchResult?.decision === 'blocked'
              ? 'switch_blocked'
              : 'facility_information_completed'
      await transitionCorrelatedCustomerApplicationWorkflow({
        companyId: input.companyId,
        customerId: completion.customerId,
        siteId: completion.customerSiteId,
        operationId: completion.operationId,
        state: workflowState,
        eventCode: `workflow.facility_response.${workflowState}`,
        reasonCode: supplierSwitchResult?.blockers?.[0]?.code ?? intakeDecision?.blockers?.[0]?.code ?? null,
        idempotencyKey: `workflow.facility_response:${input.requestId}:${workflowState}`,
        snapshotPatch: {
          next_action: supplierSwitchResult?.actionTaken ?? intakeDecision?.nextAction ?? 'facility_information_completed',
          facility_request_id: input.requestId,
          supplier_switch_request_id: supplierSwitchResult?.supplierSwitchRequestId ?? null,
        },
      })

      await emitCustomerProcessEvent({
        companyId: input.companyId,
        customerId: completion.customerId,
        customerSiteId: completion.customerSiteId,
        meteringPointId: completion.meteringPointRecordId ?? null,
        operationId: completion.operationId,
        eventType: 'facility_response.orchestrated',
        title: reviewRequired ? 'Anläggningssvar kräver fortsatt granskning' : supplierSwitchResult?.supplierSwitchRequestId ? 'Leverantörsbyte startat automatiskt' : 'Anläggningssvar behandlat',
        message: reviewRequired ? 'Anläggningsuppgifterna är mottagna. Ett hinder behöver granskas innan handläggningen kan fortsätta.' : supplierSwitchResult?.supplierSwitchRequestId
          ? 'Anläggningsuppgifter är mottagna och leverantörsbyte har startats automatiskt.'
          : 'Anläggningsuppgifter är mottagna och nästa steg har kontrollerats.',
        actorUserId,
        status: reviewRequired ? 'needs_review' : supplierSwitchResult?.supplierSwitchRequestId ? 'waiting_response' : 'completed',
        severity: reviewRequired ? 'warning' : 'info',
        actionRequired: reviewRequired,
        source: 'facility_response_orchestrator',
        payload: {
          request_id: input.requestId,
          intakeDecision: intakeDecision as unknown as JsonRecord | null,
          supplierSwitchResult: supplierSwitchResult as unknown as JsonRecord | null,
        },
        idempotencyKey: `facility_response.orchestrated:${input.requestId}:${supplierSwitchResult?.supplierSwitchRequestId ?? intakeDecision?.state ?? 'checked'}`,
      })
      if (continuation && continuationScope) {
        await continuation.markManualReplyContinuation({ ...continuationScope, supplierSwitchRequestId: supplierSwitchResult?.supplierSwitchRequestId ?? null,
          reviewRequired, reviewReasons })
      }
    } catch (cause) {
      throw new FacilityLookupPostCommitError(input.companyId, input.requestId, completion, cause)
    }
  }

  return { ...completion, intakeDecision, supplierSwitchResult }
}
