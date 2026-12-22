// Extracted from automation.ts; keep public imports on the facade module.

import { takeOverOngoingOwnSupply } from '@/lib/customer-operations/ongoingOwnSupply'
import { automaticSwitchRequestType, siteRequestedStartDate, supplyStartTypeConflict } from '@/lib/operations/supplyStartType'
import { supabaseService } from '@/lib/supabase/service'


import { getGridOwnerVerification } from '@/lib/grid-owners/verification'



import { createSupplierSwitchRequest, findCustomerSiteById, findOpenSupplierSwitchRequestForSite, listMeteringPointsForSite, listPowersOfAttorneyByCustomerId, syncOperationTasksFromReadiness } from '@/lib/operations/db'
import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'
import { startSupplierSwitchForWorker } from '@/lib/operations/businessActions/startSupplierSwitch'
import { authorizeSupplierSwitchWorkerJob, SwitchOrdererNotAuthorizedError } from '@/lib/operations/businessActions/supplierSwitchWorkerAuthority'
import { closeSwitchOrdererTask, openSwitchOrdererTask, SWITCH_ORDERER_CODE, SWITCH_ORDERER_MESSAGE } from '@/lib/customer-operations/switchOrderer'
import type { SupplierSwitchRequestType } from '@/lib/operations/types'
import { emitCustomerOperationEvent } from '@/lib/customers/customerOperationEvents'
import { transitionCorrelatedCustomerApplicationWorkflow } from '@/lib/website/customerApplicationWorkflowBridge'

import { getMeteringPointIdentity } from '@/lib/customers/meteringIdentity'
import { resumeCustomerIntake } from '@/lib/customer-operations/customerIntakeOrchestrator'
import { payloadContractId } from '@/lib/customer-operations/payloadContract'




import { makeCustomerOperationBlocker } from '@/lib/customer-operations/blockers'
import { AutomationAccountCompanyError } from '@/lib/customer-operations/automationAccountInCompany'
import { AUTOMATION_USER_REQUIRED_ADMIN_ACTION, isAutomationConfigurationError, missingAutomationUserJobResult } from '@/lib/customer-operations/automationConfig'
import { CUSTOMER_PROCESSING_RESTRICTED, isCustomerProcessingRestricted } from '@/lib/gdpr/restriction'
import type { JobOutcome, JobRow } from './automation.part-1'
import { prepareSiteForSwitch, siteNeedsPreparation } from '@/lib/customer-operations/siteSwitchPreparation'
import { FACILITY_WAITING_CODE } from '@/lib/customers/facilityHolder'
import { blockerResult, clean, missingSchema, nowIso, operationEventStatus, operationOutcomeMessage, operationTitle, projectCustomerApplicationContinuationState, record, retryAt, safeRunAfter, staleSnapshotReason, updateJob } from './automation.part-1'
import { classifySupplierSwitchDispatch, linkOperationResources, normalizeVerifiedMeteringPointIdentity, persistSupplierSwitchBlockerMetadata, processCustomerDataRequest, processInboundResponse } from './automation.part-2'

export async function processSupplierSwitch(job: JobRow): Promise<JobOutcome> {
  const siteId = job.customer_site_id
  if (!siteId) return { status: 'failed', result: { reason: 'missing_site_id' } }
  const authority = await authorizeSupplierSwitchWorkerJob(job, supabaseService)
  const actorUserId = authority.actorUserId
  await closeSwitchOrdererTask({ companyId: job.company_id, customerId: job.customer_id, siteId, actorUserId: job.created_by })
  let site = await findCustomerSiteById(supabaseService, siteId)
  if (!site || site.company_id !== job.company_id || site.customer_id !== job.customer_id) {
    return { status: 'failed', result: { reason: 'site_not_found_or_wrong_tenant' } }
  }
  const operationId = job.operation_id ?? job.id
  // N7: never a switch from the company to itself. The new contract takes over the supply.
  const ownSupply = await takeOverOngoingOwnSupply({
    companyId: job.company_id, customerId: job.customer_id, siteId, contractId: payloadContractId(job.payload),
    meteringPointId: clean(job.metering_point_id), actorUserId, origin: 'automation', source: 'customer_operation_job',
  })
  if (ownSupply) {
    return { status: ownSupply.status === 'needs_staff' ? 'needs_review' : 'completed', result: {
      reason_code: ownSupply.code, reason: ownSupply.message, blockers: ownSupply.status === 'needs_staff' ? [ownSupply.message] : [],
      contract_id: ownSupply.contractId, supply_contract_change_id: ownSupply.changeId, supplier_switch_created: false,
    } }
  }
  const [initialPoints, powers] = await Promise.all([
    listMeteringPointsForSite(supabaseService, siteId),
    listPowersOfAttorneyByCustomerId(supabaseService, job.customer_id),
  ])
  let meteringPoints = initialPoints
  let sitePrepared = false
  // What the system can find itself is filled in first: grid owner, grid area and
  // price area from the address, the metering point from the anläggnings-ID.
  let waitingFacility: { code: string; message: string } | null = null
  if ((payloadContractId(job.payload) || clean(site.claimed_facility_id)) && siteNeedsPreparation(site, meteringPoints)) {
    try {
      const prepared = await prepareSiteForSwitch({ companyId: job.company_id, customerId: job.customer_id, siteId, actorUserId, operationId, customerOperationJobId: job.id })
      sitePrepared = true
      waitingFacility = prepared.blockers.find((item) => item.code === FACILITY_WAITING_CODE) ?? null
      site = await findCustomerSiteById(supabaseService, siteId) ?? site
      meteringPoints = await listMeteringPointsForSite(supabaseService, siteId)
    } catch (error) {
      console.error('[customer-operations] site preparation before supplier switch failed', {
        companyId: job.company_id, siteId, error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  // Another customer's supply has not ended. The review task is open; the job looks again
  // later and is also started at once by the database when that supply ends.
  if (waitingFacility) {
    return { status: 'queued', resetAttempts: true, runAfter: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(), result: {
      reason_code: waitingFacility.code, reason: waitingFacility.message, blockers: [waitingFacility], supplier_switch_created: false,
    } }
  }
  // Plan §11 phase 2: the contract's own metering point (set on the job from the signed
  // contract) is the switch's point when it belongs to this site; the Z03 start authority
  // requires that same point. Without one the site's candidate rule applies as before.
  const contractPoint = clean(job.metering_point_id)
    ? meteringPoints.find((point) => point.id === job.metering_point_id) ?? null
    : null
  const readiness = evaluateSiteSwitchReadiness(contractPoint
    ? { site, meteringPoints: [contractPoint], poaMeteringPoints: meteringPoints, powersOfAttorney: powers, requireSupplyStartType: true }
    : { site, meteringPoints, powersOfAttorney: powers, requireSupplyStartType: true })
  await syncOperationTasksFromReadiness(supabaseService, readiness)
  let candidate = meteringPoints.find((point) => point.id === readiness.candidateMeteringPointId) ?? null
  candidate = await normalizeVerifiedMeteringPointIdentity({ companyId: job.company_id, point: candidate })
  const meteringIdentity = getMeteringPointIdentity(candidate)
  // Signed-contract triggers enqueue directly, bypassing the enqueue helper's
  // facility gate. Resume the same scoped intake for already-claimed jobs too;
  // it verifies the contract, archived POA and recipient before queuing mail.
  // The job's contract is read by the same rule as the customer data worker.
  // A known anläggnings-ID without grid area or price area is asked for the same way.
  const gridFactsMissing = readiness.issues.some((issue) => issue.code === 'grid_area_missing' || issue.code === 'price_area_missing')
  if (!site.facility_id || !meteringIdentity || gridFactsMissing) {
    const intakeDecision = await resumeCustomerIntake({
      companyId: job.company_id,
      customerId: job.customer_id,
      siteId,
      contractId: payloadContractId(job.payload),
      actorUserId,
      sitePrepared,
    })
    const waiting = intakeDecision.nextAction === 'wait_for_grid_owner'
    await emitCustomerOperationEvent({
      companyId: job.company_id, customerId: job.customer_id, actorUserId,
      eventType: waiting ? 'supplier_switch.facility_lookup_waiting' : 'supplier_switch.facility_lookup_needs_review',
      title: waiting ? 'Anläggningsuppgifter begärda från nätägaren' : 'Anläggningsuppgifter behöver kompletteras',
      message: intakeDecision.customerMessage,
      customerSiteId: siteId, meteringPointId: candidate?.id ?? null,
      customerOperationJobId: job.id, operationId,
      status: waiting ? 'waiting_response' : 'needs_review',
      actionRequired: !waiting,
      actionUrl: `/admin/customers/${job.customer_id}?tab=data-requests`,
      payload: { redirect: 'manual_facility_information_request',
        grid_owner_information_request_id: intakeDecision.references.gridOwnerInformationRequestId,
        intake_state: intakeDecision.state, next_action: intakeDecision.nextAction, blockers: intakeDecision.blockers },
      idempotencyKey: `supplier-switch-facility-intake:${job.id}:${intakeDecision.state}`,
    })
    return { status: waiting ? 'waiting_response' : 'needs_review', result: {
      redirect: 'manual_facility_information_request', reason_code: !site.facility_id || !meteringIdentity ? 'facility_or_metering_point_missing' : 'grid_area_or_price_area_missing',
      grid_owner_information_request_id: intakeDecision.references.gridOwnerInformationRequestId,
      intake_state: intakeDecision.state, next_action: intakeDecision.nextAction, blockers: intakeDecision.blockers,
    } }
  }
  const gridOwnerId = clean(candidate?.grid_owner_id) ?? clean(site.grid_owner_id)
  const verification = await getGridOwnerVerification(gridOwnerId).catch(() => null)
  const isGridOwnerReady = Boolean(verification?.canStartSupplierSwitch || (verification?.verificationStatus === 'verified' && verification?.verifiedForCustomerFlow))

  if (!site.facility_id || !meteringIdentity || !readiness.isReady || !candidate || !isGridOwnerReady) {
    const labels = [
      !site.facility_id ? 'anläggnings-ID' : null,
      !meteringIdentity ? 'mätpunkt' : null,
      !isGridOwnerReady ? 'verifierad nätägare' : null,
      ...readiness.issues.map((issue) => issue.title),
    ].filter((value, index, values): value is string => Boolean(value) && values.indexOf(value) === index)
    await emitCustomerOperationEvent({
      companyId: job.company_id,
      customerId: job.customer_id,
      actorUserId,
      eventType: 'supplier_switch.blocked',
      title: 'Leverantörsbyte kan inte startas ännu',
      message: `Saknas eller behöver kompletteras: ${labels.join(', ') || 'uppgifter för leverantörsbyte'}.`,
      customerSiteId: siteId,
      meteringPointId: candidate?.id ?? null,
      customerOperationJobId: job.id,
      operationId,
      actionUrl: `/admin/customers/${job.customer_id}?tab=supplier-switch`,
      payload: { readiness, grid_owner_verification: verification, operation_id: operationId },
      idempotencyKey: `supplier-switch-blocked:${job.id}`,
    })
    return { status: 'needs_review', result: { readiness, grid_owner_verification: verification, blockers: labels } }
  }

  let existing = await findOpenSupplierSwitchRequestForSite(supabaseService, { companyId: job.company_id, customerId: job.customer_id, siteId })
  if (existing?.lifecycle_blocked && !existing.submitted_at) {
    // The reason for the hold is evaluated again before the request is used.
    const { ensureSupplierSwitchRequestForReadySite, isAutomaticSwitchHold } = await import('@/lib/customer-operations/supplierSwitchOrchestration')
    if (isAutomaticSwitchHold(existing)) {
      const released = await ensureSupplierSwitchRequestForReadySite({
        companyId: job.company_id, customerId: job.customer_id, siteId, actorUserId, operationId, source: 'customer_operation_job',
        context: { contractId: payloadContractId(job.payload) },
      } as Parameters<typeof ensureSupplierSwitchRequestForReadySite>[0])
      const held = released.blockers.find((item) => item.code === FACILITY_WAITING_CODE) ?? released.blockers[0]
      if (held) {
        const result = { reason_code: held.code, reason: held.message, blockers: released.blockers, supplier_switch_request_id: existing.id }
        if (held.code === FACILITY_WAITING_CODE) {
          return { status: 'queued', resetAttempts: true, runAfter: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(), result }
        }
        await emitCustomerOperationEvent({
          companyId: job.company_id, customerId: job.customer_id, actorUserId,
          eventType: 'supplier_switch.blocked', title: 'Leverantörsbyte kan inte skickas ännu',
          message: released.blockers.map((item) => item.message).join(', '),
          customerSiteId: siteId, meteringPointId: candidate.id, customerOperationJobId: job.id, operationId,
          status: 'needs_review', severity: 'warning', actionRequired: true,
          actionUrl: `/admin/customers/${job.customer_id}?tab=supplier-switch`,
          payload: { supplier_switch_request_id: existing.id, blockers: released.blockers, operation_id: operationId },
          idempotencyKey: `supplier-switch-dispatch-blocked:${job.id}:${held.code}`,
        })
        return { status: 'needs_review', result }
      }
      existing = released.request ?? existing
    }
  }
  const jobPayload = record(job.payload)
  const requestedStartDate = clean(jobPayload.requested_start_date) ?? siteRequestedStartDate(site)
  // The type is the one chosen on the site, never read from a date. A takeover,
  // or an unsent request of another type than the chosen one, goes to staff.
  const automaticType = automaticSwitchRequestType(site)
  const unsent = existing && !existing.submitted_at && !record(existing).outbound_z03_message_id
  const typeBlocker = existing ? (unsent ? supplyStartTypeConflict(site, existing) : null) : automaticType.blocker
  if (typeBlocker || (!existing && !automaticType.requestType)) {
    const blocker = typeBlocker ?? { code: 'supply_start_type_unclear', message: 'Välj byte, inflyttning eller övertagande på anläggningen och spara.' }
    await emitCustomerOperationEvent({
      companyId: job.company_id,
      customerId: job.customer_id,
      actorUserId,
      eventType: 'supplier_switch.blocked',
      title: 'Leverantörsbyte kan inte startas ännu',
      message: blocker.message,
      customerSiteId: siteId,
      meteringPointId: candidate.id,
      customerOperationJobId: job.id,
      operationId,
      status: 'needs_review',
      actionRequired: true,
      actionUrl: `/admin/customers/${job.customer_id}?tab=sites`,
      payload: { blockers: [blocker], operation_id: operationId },
      idempotencyKey: `supplier-switch-blocked:${job.id}:${blocker.code}`,
    })
    return { status: 'needs_review', result: { reason_code: blocker.code, reason: blocker.message, blockers: [blocker.message] } }
  }
  const requestType: SupplierSwitchRequestType = automaticType.requestType ?? 'switch'
  // Plan §11 (phase 1): a switch request in an active status must name its
  // exact contract (gridex_guard_supplier_switch_dispatch raises
  // supplier_switch_exact_contract_required otherwise). The job's contract is
  // the one that was signed (customer_contracts_signed_operation_v1), read by
  // the same rule as above; no contract is guessed when the payload has none.
  const request = existing ?? await createSupplierSwitchRequest(supabaseService, {
    readiness,
    site,
    meteringPoint: candidate,
    requestType,
    requestedStartDate,
    companyId: job.company_id,
    contractId: payloadContractId(job.payload),
    automationOrigin: 'customer_operation_job',
    automationKey: `customer-operation:${job.customer_id}:${siteId}:${candidate.id}`,
  })

  await linkOperationResources({
    companyId: job.company_id,
    operationId,
    supplierSwitchRequestId: String(request.id),
  })

  const started = await startSupplierSwitchForWorker({
    actorUserId,
    customerId: job.customer_id,
    switchRequestId: request.id,
    siteId,
    meteringPointId: candidate.id,
    idempotencyKey: `customer-operation-start:${request.id}`,
  }, authority)
  if (!started.ok) {
    const classification = classifySupplierSwitchDispatch(started as unknown as Parameters<typeof classifySupplierSwitchDispatch>[0])

    // Send window not open (and nothing else wrong): this is scheduling, not a
    // failure. The switch request stays open/queued and the job automatically
    // resumes when the window opens — no manual review, no burned attempts.
    if (classification.scheduleWindowOnly && !classification.routeBlocked) {
      const resumeAt = classification.sendNotBefore ?? retryAt(job.attempts)
      await emitCustomerOperationEvent({
        companyId: job.company_id,
        customerId: job.customer_id,
        actorUserId,
        eventType: 'supplier_switch.scheduled',
        title: 'Leverantörsbyte schemalagt',
        message: classification.blockers[0]?.message ?? 'Leverantörsbytet skickas automatiskt när sändfönstret öppnar.',
        customerSiteId: siteId,
        meteringPointId: candidate.id,
        customerOperationJobId: job.id,
        operationId,
        status: 'waiting_response',
        severity: 'info',
        actionRequired: false,
        actionUrl: `/admin/customers/${job.customer_id}?tab=supplier-switch`,
        payload: {
          supplier_switch_request_id: request.id,
          send_not_before: classification.sendNotBefore,
          blockers: classification.blockers,
          operation_id: operationId,
        },
        idempotencyKey: `supplier-switch-scheduled:${request.id}:${classification.sendNotBefore ?? 'window'}`,
      })
      return {
        status: 'queued',
        runAfter: resumeAt,
        result: {
          supplier_switch_request_id: request.id,
          reason: 'supplier_switch_send_window_not_open',
          reason_code: 'supplier_switch_send_window_not_open',
          send_not_before: classification.sendNotBefore,
          blockers: classification.blockers,
        },
      }
    }

    // Route/configuration family (route_profile_missing, environment_not_resolved,
    // sender_ediel_id_missing, certificate_missing, production_send_locked, ...):
    // block with the EXACT blocker + admin next action instead of a generic
    // technical/needs-review outcome. The switch request row remains open so the
    // customer stays visible in company_switch_queue_v.
    if (classification.routeBlocked && classification.primary) {
      const primary = classification.primary
      await persistSupplierSwitchBlockerMetadata({
        companyId: job.company_id,
        switchRequestId: String(request.id),
        blocker: {
          ...primary,
          blockers: classification.blockers,
          blocked_at: nowIso(),
          operation_id: operationId,
        },
      })
      await emitCustomerOperationEvent({
        companyId: job.company_id,
        customerId: job.customer_id,
        actorUserId,
        eventType: 'supplier_switch.route_blocked',
        title: 'Leverantörsbyte blockerat av route-konfiguration',
        message: primary.blocker_reason,
        customerSiteId: siteId,
        meteringPointId: candidate.id,
        customerOperationJobId: job.id,
        operationId,
        status: 'blocked',
        severity: 'error',
        actionRequired: true,
        actionUrl: `/admin/ediel/route-readiness`,
        payload: {
          supplier_switch_request_id: request.id,
          ...primary,
          blockers: classification.blockers,
          operation_id: operationId,
        },
        idempotencyKey: `supplier-switch-route-blocked:${request.id}:${primary.blocker_code}`,
      })
      return {
        status: 'blocked',
        result: {
          switch_request_id: request.id,
          supplier_switch_request_id: request.id,
          ...primary,
          reason: primary.reason_code,
          blockers: classification.blockers,
          preflight: started.preflight,
        },
      }
    }

    // Remaining business/data blockers: exact issues, manual review.
    await emitCustomerOperationEvent({
      companyId: job.company_id,
      customerId: job.customer_id,
      actorUserId,
      eventType: 'supplier_switch.blocked',
      title: 'Leverantörsbyte kan inte skickas ännu',
      message: classification.blockers.map((entry) => entry.message).join(', ') || 'Leverantörsbytet är inte redo att skickas.',
      customerSiteId: siteId,
      meteringPointId: candidate.id,
      customerOperationJobId: job.id,
      operationId,
      status: 'needs_review',
      severity: 'warning',
      actionRequired: true,
      actionUrl: `/admin/customers/${job.customer_id}?tab=supplier-switch`,
      payload: {
        supplier_switch_request_id: request.id,
        blockers: classification.blockers,
        operation_id: operationId,
      },
      idempotencyKey: `supplier-switch-dispatch-blocked:${job.id}:${classification.blockers[0]?.code ?? 'unknown'}`,
    })
    return {
      status: 'needs_review',
      result: {
        switch_request_id: request.id,
        supplier_switch_request_id: request.id,
        reason: classification.blockers[0]?.code ?? 'supplier_switch_dispatch_blocked',
        reason_code: classification.blockers[0]?.code ?? 'supplier_switch_dispatch_blocked',
        blockers: classification.blockers,
        preflight: started.preflight,
      },
    }
  }

  // Successful dispatch clears any previously recorded dispatch blocker.
  await persistSupplierSwitchBlockerMetadata({
    companyId: job.company_id,
    switchRequestId: String(request.id),
    blocker: null,
  })

  await emitCustomerOperationEvent({
    companyId: job.company_id,
    customerId: job.customer_id,
    actorUserId,
    eventType: 'supplier_switch.requested',
    title: 'Leverantörsbyte förberett',
    message: 'Systemet har kontrollerat uppgifterna och förberett teknisk sändning.',
    customerSiteId: siteId,
    meteringPointId: candidate.id,
    customerOperationJobId: job.id,
    operationId,
    actionUrl: `/admin/customers/${job.customer_id}?tab=supplier-switch`,
    payload: { supplier_switch_request_id: request.id, duplicate: Boolean(started.duplicate), operation_id: operationId },
    idempotencyKey: `supplier-switch-requested:${request.id}`,
  })

  await transitionCorrelatedCustomerApplicationWorkflow({
    companyId: job.company_id,
    customerId: job.customer_id,
    siteId,
    operationId,
    state: 'waiting_for_switch_response',
    eventCode: 'workflow.supplier_switch_dispatched',
    idempotencyKey: `workflow.supplier_switch_dispatched:${request.id}`,
    snapshotPatch: {
      next_action: 'wait_for_switch_response',
      supplier_switch_request_id: request.id,
      supplier_switch_dispatched_at: new Date().toISOString(),
    },
  })

  return { status: 'completed', result: { supplier_switch_request_id: request.id, duplicate: Boolean(started.duplicate) } }
}

export async function processJob(job: JobRow): Promise<JobOutcome> {
  // The continuation payload is a workflow snapshot, not a site-operation
  // snapshot. Site freshness is evaluated by the selected downstream operation.
  const staleReason = ['customer_application_continuation', 'dispatch_lifecycle_notification'].includes(job.job_type)
    ? null
    : await staleSnapshotReason(job)
  if (staleReason) {
    const blocker = makeCustomerOperationBlocker('invalid_customer_site_snapshot', {
      blocker_reason: 'Kundens anläggningssnapshot är inte längre giltig.',
    })
    return {
      status: 'needs_review',
      result: {
        stale_reason: staleReason,
        operation_id: job.operation_id,
        action: 'refresh_site_address_and_restart_operation',
        ...blocker,
        reason: blocker.reason_code,
      },
    }
  }
  switch (job.job_type) {
    case 'dispatch_lifecycle_notification': {
      const payload = record(job.payload)
      const eventType = clean(payload.event_type)
      const sourceEventId = clean(payload.source_event_id)
      if (!eventType || !sourceEventId) {
        return {
          status: 'needs_review',
          result: blockerResult('application_validation_failed', {
            blocker_reason: 'Notifieringsjobbet saknar event_type eller source_event_id.',
          }, { operation_id: job.operation_id }),
        }
      }
      const { notifyCustomerForLifecycleEvent } = await import('@/lib/customer-notifications/notificationOrchestrator')
      const dispatched = await notifyCustomerForLifecycleEvent({
        companyId: job.company_id,
        customerId: job.customer_id,
        eventType,
        sourceEventId,
        siteId: job.customer_site_id,
        meteringPointId: job.metering_point_id,
        contractId: clean(payload.contract_id),
        payload: record(payload.payload),
      })
      // An intentionally withheld notice (the switch has ended) is done. One
      // withheld for now (cancellation pending, a hold) is rechecked later, so
      // a rejected cancellation or a released hold still gets it.
      if (dispatched.skippedReason === 'switch_no_longer_active') return { status: 'completed', result: dispatched }
      if (dispatched.skippedReason === 'switch_notice_deferred') {
        return { status: 'queued', runAfter: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(), result: dispatched }
      }
      if (dispatched.skippedReason) {
        return { status: 'needs_review', result: { ...dispatched, reason_code: dispatched.skippedReason } }
      }
      return { status: 'completed', result: dispatched }
    }
    case 'customer_application_continuation': {
      const applicationId = clean(record(job.payload).application_id)
      if (!applicationId) {
        return {
          status: 'needs_review',
          result: blockerResult('application_validation_failed', {
            blocker_reason: 'Fortsättningsjobbet saknar application_id.',
          }, { operation_id: job.operation_id }),
        }
      }
      // Dynamic import avoids a static cycle: customerApplications enqueues
      // canonical operation jobs, while this worker executes the continuation.
      const { continueWebsiteCustomerApplication } = await import('@/lib/website/customerApplications')
      return continueWebsiteCustomerApplication({
        companyId: job.company_id,
        applicationId,
        operationId: job.operation_id,
        workflowId: clean(job.workflow_id) ?? clean(record(job.payload).workflow_id),
        jobId: job.id,
      })
    }
    case 'request_customer_data': return processCustomerDataRequest(job)
    case 'apply_inbound_grid_owner_response': return processInboundResponse(job)
    case 'start_supplier_switch':
    case 'recheck_switch_readiness': return processSupplierSwitch(job).catch((error) => ordererWithoutAccess(job, error))
  }
}

/** Staff start the switch themselves instead. Every other error is retried as before. */
async function ordererWithoutAccess(job: JobRow, error: unknown): Promise<JobOutcome> {
  if (!(error instanceof SwitchOrdererNotAuthorizedError) || !job.customer_site_id) throw error
  await openSwitchOrdererTask({ companyId: job.company_id, customerId: job.customer_id, siteId: job.customer_site_id })
  return { status: 'needs_review', result: {
    reason_code: SWITCH_ORDERER_CODE, reason: SWITCH_ORDERER_MESSAGE, blockers: [{ code: SWITCH_ORDERER_CODE, message: SWITCH_ORDERER_MESSAGE }],
  } }
}

type WorkerJobResult = {
  outcome: JobOutcome | null
  error: string | null
  terminal: boolean
  statusNotPersisted: boolean
  followUpEventFailed: boolean
}

const CUSTOMER_OPERATION_HEARTBEAT_MS = 60_000

// GDPR art. 18: a restriction covering background_jobs stops the job before
// any business step; it waits for manual review. A failed check throws and the
// job is retried later, never processed on an unknown answer.
async function restrictedJobOutcome(job: JobRow): Promise<JobOutcome | null> {
  const restricted = await isCustomerProcessingRestricted({
    companyId: job.company_id, customerId: job.customer_id, operation: 'background_jobs',
  })
  if (!restricted) return null
  return {
    status: 'needs_review',
    result: { stale_reason: CUSTOMER_PROCESSING_RESTRICTED, reason_code: CUSTOMER_PROCESSING_RESTRICTED, operation: 'background_jobs' },
  }
}

// Renews the token-bound heartbeat while the job runs so the claim does not
// treat a long, live job as a stale lock (API-206). A lost token stops renewal.
function startJobHeartbeat(job: JobRow): () => void {
  if (!job.lock_token) return () => undefined
  let stopped = false
  const timer = setInterval(() => {
    if (stopped) return
    void supabaseService
      .from('customer_operation_jobs')
      .update({ heartbeat_at: nowIso() })
      .eq('id', job.id)
      .eq('lock_token', job.lock_token as string)
      .eq('status', 'running')
      .select('id')
      .maybeSingle()
      .then(({ data, error }) => {
        if (error || !data) {
          stopped = true
          clearInterval(timer)
        }
      }, () => undefined)
  }, CUSTOMER_OPERATION_HEARTBEAT_MS)
  return () => {
    stopped = true
    clearInterval(timer)
  }
}

// Exhausted jobs are terminalized in a separate, bounded batch whose size is
// reported in the run result (API-207).
async function terminalizeExhaustedJobs(limit: number): Promise<number> {
  const { data, error } = await supabaseService.rpc('gridex_terminalize_exhausted_customer_operation_jobs', { p_limit: limit })
  if (error) {
    if (missingSchema(error) || (error as { code?: string }).code === 'PGRST202') return 0
    throw error
  }
  return Number(data ?? 0) || 0
}

export async function processCustomerOperationJobs(input: { workerId: string; limit?: number } = { workerId: 'customer-operation-worker' }) {
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 100)
  const exhaustedTerminalized = await terminalizeExhaustedJobs(limit)
  const concurrency = Math.max(1, Math.min(Math.floor(Number(process.env.CUSTOMER_OPERATION_JOB_CONCURRENCY ?? 3)) || 1, limit))

  // A job is claimed (attempt charged, lock taken) only when a worker slot is
  // free, never while it waits behind other jobs (API-205).
  const jobs: JobRow[] = []
  let remaining = limit
  let drained = false
  let schemaMissing = false
  let claimError: unknown = null
  async function claimOne(): Promise<JobRow | null> {
    if (drained || remaining <= 0) return null
    remaining -= 1
    const { data, error } = await supabaseService.rpc('gridex_claim_customer_operation_jobs', {
      p_worker_id: input.workerId,
      p_limit: 1,
    })
    if (error) {
      drained = true
      if (missingSchema(error)) schemaMissing = true
      else claimError ??= error
      return null
    }
    const row = ((data ?? []) as unknown as JobRow[])[0]
    if (!row) {
      drained = true
      return null
    }
    jobs.push(row)
    return row
  }

  let completed = 0
  let needsReview = 0
  let failed = 0
  const errors: string[] = []

  const outcomes: WorkerJobResult[] = []
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (;;) {
      const job = await claimOne()
      if (!job) return
      const stopHeartbeat = startJobHeartbeat(job)
      try {
        outcomes.push(await runClaimedJob(job))
      } catch (error) {
        // Failure handling itself failed (lost lock, unpersisted status...).
        // Report it for this job instead of rejecting the whole batch.
        const message = error instanceof Error ? error.message : 'Kundautomation misslyckades.'
        console.error('[customer-operation] job failure handling failed', { jobId: job.id, error })
        outcomes.push({ outcome: null, error: `${job.id}: ${message}`, terminal: false, statusNotPersisted: false, followUpEventFailed: false })
      } finally {
        stopHeartbeat()
      }
    }
  }))

  if (jobs.length === 0) {
    if (claimError) throw claimError
    if (schemaMissing) {
      return { claimed: 0, completed: 0, needsReview: 0, failed: 0, statusNotPersisted: 0, followUpEventFailures: 0, exhaustedTerminalized, errors: ['customer_operation_jobs_schema_missing'] }
    }
  } else if (claimError) {
    errors.push(`claim: ${claimError instanceof Error ? claimError.message : String((claimError as { message?: unknown }).message ?? 'claim_failed')}`)
  }

  async function runClaimedJob(job: JobRow): Promise<WorkerJobResult> {
      let outcome: JobOutcome
      let restrictedByGdpr = false
      try {
        const restricted = await restrictedJobOutcome(job)
        restrictedByGdpr = restricted !== null
        outcome = restricted ?? await processJob(job)
      } catch (error) {
        return handleJobError(job, error)
      }
      const storedStatus = operationEventStatus(outcome.status)
      try {
        await updateJob(job, {
          status: operationEventStatus(outcome.status),
          result: outcome.result ?? {},
          stale_reason: outcome.status === 'needs_review' ? clean((outcome.result ?? {}).stale_reason) : null,
          run_after: safeRunAfter(outcome.runAfter),
          ...(outcome.resetAttempts ? { attempts: 0 } : {}),
          locked_at: null,
          locked_by: null,
          lock_token: null,
          last_error: null,
          last_error_code: null,
          last_error_message: null,
          completed_at: ['completed', 'needs_review', 'blocked', 'delivery_uncertain', 'failed', 'skipped', 'cancelled'].includes(outcome.status) ? nowIso() : null,
        })
      } catch (error) {
        // The business step ran but its status transition was not acknowledged.
        // Publish nothing: the job is still claimable and is not reported done.
        const message = error instanceof Error ? error.message : 'customer_operation_job_status_not_persisted'
        console.error('[customer-operation] job status transition not acknowledged', { jobId: job.id, status: storedStatus, error })
        return {
          outcome: null,
          error: `${job.id}: customer_operation_job_status_not_persisted: ${message}`,
          terminal: false,
          statusNotPersisted: true,
          followUpEventFailed: false,
        }
      }
      // A restricted customer gets no follow-up event (no further processing).
      if (restrictedByGdpr) return { outcome, error: null, terminal: false, statusNotPersisted: false, followUpEventFailed: false }
      try {
        await emitCustomerOperationEvent({
          companyId: job.company_id,
          customerId: job.customer_id,
          eventType: `operation.${outcome.status}`,
          title: operationTitle(job.job_type),
          message: operationOutcomeMessage(outcome.status, outcome.result),
          customerSiteId: job.customer_site_id,
          meteringPointId: job.metering_point_id,
          customerOperationJobId: job.id,
          operationId: job.operation_id ?? job.id,
          status: operationEventStatus(outcome.status),
          actionUrl: `/admin/customers/${job.customer_id}`,
          payload: { job_type: job.job_type, result: outcome.result ?? {} },
          idempotencyKey: `operation-status:${job.id}:${outcome.status}`,
        })
      } catch (error) {
        // The status transition is durable; only the follow-up event is
        // missing. Never route this into the retry branch (its lock token is
        // already cleared). The stable idempotency key allows a later replay.
        console.error('[customer-operation] follow-up event failed after persisted status', { jobId: job.id, status: storedStatus, error })
        return {
          outcome,
          error: `${job.id}: customer_operation_follow_up_event_failed`,
          terminal: false,
          statusNotPersisted: false,
          followUpEventFailed: true,
        }
      }
      return { outcome, error: null, terminal: false, statusNotPersisted: false, followUpEventFailed: false }
  }

  async function handleJobError(job: JobRow, error: unknown): Promise<WorkerJobResult> {
        const message = error instanceof Error ? error.message : 'Kundautomation misslyckades.'

        // Missing/invalid GRIDEX_AUTOMATION_USER_ID is a configuration error,
        // not a technical error: fail fast on the FIRST attempt with a clear,
        // non-retryable admin-action blocker instead of burning max_attempts.
        if (isAutomationConfigurationError(error)) {
          // The account exists but may not act in this company: say so, and what to do about it.
          const inCompany = error instanceof AutomationAccountCompanyError
          const configurationResult = {
            ...missingAutomationUserJobResult({
              stage: job.job_type,
              company_id: job.company_id,
              customer_id: job.customer_id,
              site_id: job.customer_site_id,
              metering_point_id: job.metering_point_id,
              job_id: job.id,
              operation_id: job.operation_id ?? job.id,
              worker_id: input.workerId,
              attempt: job.attempts,
              max_attempts: job.max_attempts,
              last_attempted_at: nowIso(),
            }),
            ...(inCompany ? { blocker_reason: message, next_required_action: error.nextRequiredAction } : {}),
          }
          await updateJob(job, {
            status: 'needs_review',
            result: configurationResult,
            stale_reason: null,
            run_after: nowIso(),
            locked_at: null,
            locked_by: null,
            lock_token: null,
            heartbeat_at: null,
            last_error: message,
            last_error_code: 'automation_configuration_missing',
            last_error_message: message,
            completed_at: nowIso(),
          })
          await projectCustomerApplicationContinuationState({
            job,
            state: 'manual_review',
            reasonCode: 'automation_configuration_missing',
            message,
          })
          await emitCustomerOperationEvent({
            companyId: job.company_id,
            customerId: job.customer_id,
            eventType: 'automation.configuration_missing',
            title: inCompany ? 'Automationskontot får inte arbeta i bolaget' : 'Automationskonfiguration saknas',
            message: inCompany ? `${message} ${error.nextRequiredAction}` : 'GRIDEX_AUTOMATION_USER_ID saknas eller är ogiltigt. Automatiska Ediel-/leverantörsbytessteg kan inte köras förrän plattformsadministratören konfigurerar automationskontot.',
            customerSiteId: job.customer_site_id,
            meteringPointId: job.metering_point_id,
            customerOperationJobId: job.id,
            operationId: job.operation_id ?? job.id,
            status: 'needs_review',
            severity: 'critical',
            actionRequired: true,
            actionUrl: `/admin/customers/${job.customer_id}`,
            payload: {
              job_type: job.job_type,
              error: message,
              terminal_status: 'needs_review',
              ...configurationResult,
              required_admin_action: AUTOMATION_USER_REQUIRED_ADMIN_ACTION,
            },
            idempotencyKey: `automation-configuration-missing:${job.id}`,
          })
          return { outcome: null, error: `${job.id}: ${message}`, terminal: true, statusNotPersisted: false, followUpEventFailed: false }
        }

        const terminal = job.attempts >= job.max_attempts
        const reviewTerminal = terminal && job.job_type === 'request_customer_data'
        // Preserve the real database/provider error: Postgres code, details and
        // hint plus the full stage/ID context. Collapsing to Error.message made
        // production failures undebuggable ("Kundautomation misslyckades").
        const pgError = error as { code?: unknown; details?: unknown; hint?: unknown } | null
        const technicalError = {
          stage: job.job_type,
          code: clean(pgError?.code as string | null) ?? null,
          message,
          details: clean(pgError?.details as string | null) ?? null,
          hint: clean(pgError?.hint as string | null) ?? null,
          company_id: job.company_id,
          customer_id: job.customer_id,
          site_id: job.customer_site_id,
          metering_point_id: job.metering_point_id,
          job_id: job.id,
          operation_id: job.operation_id ?? job.id,
          worker_id: input.workerId,
          attempt: job.attempts,
          max_attempts: job.max_attempts,
          retryable: !terminal,
          next_retry_at: terminal ? null : retryAt(job.attempts),
          last_attempted_at: nowIso(),
          environment: process.env.NODE_ENV ?? null,
          error_class: 'technical_error',
          required_admin_action: terminal ? 'review_operation_failure' : null,
        }
        await updateJob(job, {
          status: reviewTerminal ? 'needs_review' : terminal ? 'failed' : 'queued',
          result: terminal
            ? {
                ...blockerResult('technical_error', { blocker_reason: message }),
                technical_error: technicalError,
              }
            : undefined,
          stale_reason: null,
          run_after: terminal ? nowIso() : retryAt(job.attempts),
          locked_at: null,
          locked_by: null,
          lock_token: null,
          heartbeat_at: null,
          // Terminal states keep the last error too: an operator must see WHY
          // the job ended in needs_review/failed without digging into logs.
          last_error: message,
          last_error_code: clean(pgError?.code as string | null) ?? (terminal ? 'customer_operation_failed' : 'customer_operation_retry'),
          last_error_message: message,
          completed_at: terminal ? nowIso() : null,
        })
        if (terminal) {
          await projectCustomerApplicationContinuationState({
            job,
            state: reviewTerminal ? 'manual_review' : 'failed',
            reasonCode: clean(pgError?.code as string | null) ?? 'customer_operation_failed',
            message,
          })
          await emitCustomerOperationEvent({
            companyId: job.company_id,
            customerId: job.customer_id,
            eventType: reviewTerminal ? 'operation.needs_review' : 'operation.failed',
            title: operationTitle(job.job_type),
            message: reviewTerminal ? 'Automationssteget behöver granskas innan ny körning.' : 'Automationssteget kunde inte slutföras och behöver granskas.',
            customerSiteId: job.customer_site_id,
            meteringPointId: job.metering_point_id,
            customerOperationJobId: job.id,
            operationId: job.operation_id ?? job.id,
            status: reviewTerminal ? 'needs_review' : 'failed',
            actionUrl: `/admin/customers/${job.customer_id}`,
            payload: {
              job_type: job.job_type,
              error: message,
              terminal_status: reviewTerminal ? 'needs_review' : 'failed',
              technical_error: technicalError,
            },
            idempotencyKey: `operation-terminal:${job.id}:${reviewTerminal ? 'needs_review' : 'failed'}`,
          })
        }
        return { outcome: null, error: `${job.id}: ${message}`, terminal, statusNotPersisted: false, followUpEventFailed: false }
  }

  let statusNotPersisted = 0
  let followUpEventFailures = 0
  for (const item of outcomes) {
    if (item.error) errors.push(item.error)
    if (item.statusNotPersisted) statusNotPersisted += 1
    if (item.followUpEventFailed) followUpEventFailures += 1
    if (!item.outcome) {
      if (item.terminal) failed += 1
      continue
    }
    // Count by the status that was stored (delivery_uncertain -> needs_review).
    const stored = operationEventStatus(item.outcome.status)
    if (stored === 'completed') completed += 1
    else if (stored === 'needs_review') needsReview += 1
    else if (stored === 'failed') failed += 1
  }

  return { claimed: jobs.length, completed, needsReview, failed, statusNotPersisted, followUpEventFailures, exhaustedTerminalized, errors }
}
