// Extracted from automation.ts; keep public imports on the facade module.

import { gridOwnerSwitchBlockerLabel } from '@/lib/grid-owners/switchBlockerLabel'
import { manualSwitchOwner } from '@/lib/grid-owners/manualSwitchOwner'
import { siteStartKind, START_KIND_CONFLICT } from './siteStartKind'
import { resolveSwitchRuntimeEnvironment } from '@/lib/ediel/flows/switchEnvironment'
import { isQueuedNormalSwitch, prepareQueuedSwitch } from '@/lib/operations/prepareQueuedSwitch'
import { evaluateSwitchRequestReadiness } from '@/lib/operations/switchRequestReadiness'
import { expiredNormalStart } from '@/lib/operations/retrySwitchStart'
import { InvalidSwitchStart, resolveSwitchReadinessDate, signedSwitchStart } from '@/lib/operations/switchStartIntent'
import { supabaseService } from '@/lib/supabase/service'


import { normalSupplierSwitch } from '@/lib/grid-owners/verifiedSupplierSwitch'
import { getGridOwnerVerification } from '@/lib/grid-owners/verification'



import { createSupplierSwitchRequest, findCustomerSiteById, findOpenSupplierSwitchRequestForSite, listMeteringPointsForSite, listPowersOfAttorneyByCustomerId, syncOperationTasksFromReadiness } from '@/lib/operations/db'
import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'
import { startSupplierSwitchForWorker } from '@/lib/operations/businessActions/startSupplierSwitch'
import { authorizeSupplierSwitchWorkerJob } from '@/lib/operations/businessActions/supplierSwitchWorkerAuthority'
import type { SupplierSwitchRequestType } from '@/lib/operations/types'
import { emitCustomerOperationEvent } from '@/lib/customers/customerOperationEvents'
import { transitionCorrelatedCustomerApplicationWorkflow } from '@/lib/website/customerApplicationWorkflowBridge'

import { getMeteringPointIdentity } from '@/lib/customers/meteringIdentity'
import { resumeCustomerIntake } from '@/lib/customer-operations/customerIntakeOrchestrator'




import { makeCustomerOperationBlocker } from '@/lib/customer-operations/blockers'
import { AUTOMATION_USER_REQUIRED_ADMIN_ACTION, isAutomationConfigurationError, missingAutomationUserJobResult } from '@/lib/customer-operations/automationConfig'
import { CUSTOMER_PROCESSING_RESTRICTED, isCustomerProcessingRestricted } from '@/lib/gdpr/restriction'
import type { JobOutcome, JobRow } from './automation.part-1'
import { blockerResult, clean, missingSchema, nowIso, operationEventStatus, operationOutcomeMessage, operationTitle, projectCustomerApplicationContinuationState, record, retryAt, safeRunAfter, staleSnapshotReason, updateJob } from './automation.part-1'
import { classifySupplierSwitchDispatch, linkOperationResources, normalizeVerifiedMeteringPointIdentity, persistSupplierSwitchBlockerMetadata, processCustomerDataRequest, processInboundResponse } from './automation.part-2'

function contractOriginalUrl(contractId: string) {
  return `/admin/ediel/contract-originals?contractId=${encodeURIComponent(contractId)}`
}

function companyBrpUrl(companyId: string) {
  return `/admin/ediel/signed-brp-declarations?companyId=${encodeURIComponent(companyId)}#balansansvariga`
}

function switchCorrectionUrl(customerId: string, requestId: string | null, codes: string[]) {
  if (codes.some(code => code === 'switch_contract_missing' || code.startsWith('contract_'))) {
    return `/admin/customers/${customerId}?tab=contracts#contracts`
  }
  if (codes.some(code => code.startsWith('power_of_attorney_') || code === 'authorization_scope_missing')) {
    return `/admin/customers/${customerId}?tab=authorization-documents`
  }
  if (requestId && codes.some(code => ['switch_start_date_invalid', 'supplier_switch_send_window_expired'].includes(code))) {
    return `/admin/operations/switches/${requestId}`
  }
  if (codes.some(code => /^(?:meter|facility|grid_|price_area)/.test(code))) {
    return `/admin/customers/${customerId}?tab=sites`
  }
  return `/admin/customers/${customerId}?tab=supplier-switch`
}

function pausedSignedSwitch(): JobOutcome {
  return { status: 'skipped', result: {
    reason_code: 'z03_automation_paused',
    blocker_reason: 'Automatiskt leverantörsbyte är inte tillåtet för det här avtalet. Kontrollera bolagets inställningar och starta vid behov bytet manuellt.',
  } }
}

export async function processSupplierSwitch(job: JobRow): Promise<JobOutcome> {
  const siteId = job.customer_site_id
  if (!siteId) return { status: 'failed', result: { reason: 'missing_site_id' } }
  const authority = await authorizeSupplierSwitchWorkerJob(job, supabaseService)
  const actorUserId = authority.actorUserId
  const site = await findCustomerSiteById(supabaseService, siteId)
  if (!site || site.company_id !== job.company_id || site.customer_id !== job.customer_id) {
    return { status: 'failed', result: { reason: 'site_not_found_or_wrong_tenant' } }
  }
  const operationId = job.operation_id ?? job.id
  const jobPayload = record(job.payload)
  const expectedId = clean(jobPayload.supplier_switch_request_id)
  const contractId = clean(jobPayload.contract_id)
  let existing = await findOpenSupplierSwitchRequestForSite(supabaseService, { companyId: job.company_id, customerId: job.customer_id, siteId })

  async function review(code: string, message: string, requestId: string | null, originalContractId?: string, sourceReasonCode?: string): Promise<JobOutcome> {
    const result = {
      supplier_switch_request_id: requestId, reason_code: code, blocker_reason: message, blockers: [{ code, message }],
      ...(originalContractId ? { contract_id: originalContractId } : {}),
      ...(sourceReasonCode ? { source_reason_code: sourceReasonCode } : {}),
    }
    await emitCustomerOperationEvent({
      companyId: job.company_id, customerId: job.customer_id, actorUserId,
      eventType: 'supplier_switch.blocked', title: 'Leverantörsbytet behöver kontrolleras', message,
      customerSiteId: siteId, meteringPointId: job.metering_point_id, customerOperationJobId: job.id, operationId,
      status: 'needs_review', severity: 'warning', actionRequired: true,
      actionUrl: code === 'prodat_new_agreement_brp_held' ? companyBrpUrl(job.company_id)
        : originalContractId ? contractOriginalUrl(originalContractId)
        : requestId ? `/admin/operations/switches/${requestId}` : `/admin/customers/${job.customer_id}?tab=supplier-switch`,
      payload: result, idempotencyKey: `supplier-switch-review:${job.id}:${code}`,
    })
    return { status: 'needs_review', result }
  }

  // A queued job may outlive its request. Never dispatch a later switch for
  // this site in its place or create a new request to satisfy a stale job.
  if ((jobPayload.requestedFrom === 'customer_card_normal_switch' &&
       (!expectedId || !contractId || !existing || !isQueuedNormalSwitch(existing))) ||
      (expectedId && existing?.id !== expectedId) ||
      (existing && contractId && contractId !== (existing.contract_id ?? existing.customer_contract_id)) ||
      (existing && job.metering_point_id && job.metering_point_id !== existing.metering_point_id)) {
    return review('supplier_switch_reconcile_changed', 'Kontrollera vilket byte, avtal och vilken mätpunkt som gäller för anläggningen.', null)
  }

  const [meteringPoints, powers] = await Promise.all([
    listMeteringPointsForSite(supabaseService, siteId, job.company_id),
    listPowersOfAttorneyByCustomerId(supabaseService, job.customer_id, { companyId: job.company_id }),
  ])
  const queued = existing && isQueuedNormalSwitch(existing)
    ? await evaluateSwitchRequestReadiness(supabaseService, { request: existing, site, meteringPoints, powersOfAttorney: powers })
    : null
  let readiness = queued?.readiness ?? evaluateSiteSwitchReadiness({ site, meteringPoints, powersOfAttorney: powers })
  if (!queued) {
    try {
      readiness = await resolveSwitchReadinessDate(supabaseService, {
        readiness, companyId: job.company_id, customerId: job.customer_id, siteId, contractId, normalSwitch: !site.move_in_date,
      })
    } catch (error) {
      // A manual switch can finish while the original signed-contract job is waiting.
      // An active contract must never serve as a signed start for another Z03.
      if (!(error instanceof InvalidSwitchStart) || error.field !== 'contract' || existing ||
          job.job_type !== 'start_supplier_switch' || jobPayload.trigger !== 'contract_signed' || !contractId ||
          job.idempotency_key !== 'contract-signed:' + contractId || !readiness.candidateMeteringPointId) throw error
      const { completedSignedSwitch } = await import('./signedSwitchCompletion')
      const proof = await completedSignedSwitch(job, actorUserId, contractId, siteId, readiness.candidateMeteringPointId)
      if (proof) return { status: 'completed', result: proof }
      return review('supplier_switch_reconcile_changed',
        'Avtalet kan inte användas för ett nytt byte. Kontrollera avtalet, nätägarens svar och den pågående leveransen.', null)
    }
  }
  await syncOperationTasksFromReadiness(supabaseService, readiness, job.company_id)
  let candidate = meteringPoints.find((point) => point.id === readiness.candidateMeteringPointId) ?? null
  candidate = await normalizeVerifiedMeteringPointIdentity({ companyId: job.company_id, point: candidate })
  const meteringIdentity = getMeteringPointIdentity(candidate)
  // Signed-contract triggers enqueue directly, bypassing the enqueue helper's
  // facility gate. Resume the same scoped intake for already-claimed jobs too;
  // it verifies the contract, archived POA and recipient before queuing mail.
  if (!queued && (!site.facility_id || !meteringIdentity)) {
    const intakeDecision = await resumeCustomerIntake({
      companyId: job.company_id,
      customerId: job.customer_id,
      siteId,
      contractId,
      actorUserId,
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
      redirect: 'manual_facility_information_request', reason_code: 'facility_or_metering_point_missing',
      grid_owner_information_request_id: intakeDecision.references.gridOwnerInformationRequestId,
      intake_state: intakeDecision.state, next_action: intakeDecision.nextAction, blockers: intakeDecision.blockers,
    } }
  }
  const gridOwnerId = clean(candidate?.grid_owner_id) ?? clean(site.grid_owner_id)
  // Beviset för vanligt byte måste gälla den anläggning och det
  // signerade avtal som jobbet faktiskt avser, även efter väntan i kön.
  const boundContractId = existing ? existing.contract_id ?? existing.customer_contract_id : contractId
  const exact = !existing || (boundContractId && (!existing.customer_contract_id || existing.customer_contract_id === boundContractId))
  const intent = candidate && exact && normalSupplierSwitch(existing, site)
    ? await signedSwitchStart(supabaseService, {
      companyId: job.company_id, customerId: job.customer_id, siteId, pointId: candidate.id, contractId: boundContractId,
    }).catch(error => {
      if (error instanceof InvalidSwitchStart) return null
      throw error
    })
    : null
  const verification = await getGridOwnerVerification(gridOwnerId, job.company_id, {
    normalSwitch: intent !== null && normalSupplierSwitch(existing, site, intent.contract), environment: 'company',
  }).catch(() => null)
  const isGridOwnerReady = Boolean(verification?.canStartSupplierSwitch || (verification?.verificationStatus === 'verified' && verification?.verifiedForCustomerFlow))

  if (manualSwitchOwner(verification, gridOwnerId) && normalSupplierSwitch(existing, site)) {
    if (!intent || !candidate || !gridOwnerId || !boundContractId || (existing && !queued) ||
        (job.metering_point_id && job.metering_point_id !== candidate.id)) {
      return review('manual_switch_check', 'Kontrollera det undertecknade avtalet, mätpunkten och eventuella pågående byten.', existing?.id ?? null)
    }
    const { switchMailDraft } = await import('./manualSwitchDraft')
    const draft = await switchMailDraft({ companyId: job.company_id, customerId: job.customer_id, siteId,
      pointId: candidate.id, contractId: boundContractId, gridOwnerId })
    if (!draft || (existing?.requested_start_date && existing.requested_start_date !== draft.start)) {
      return review('manual_switch_check', 'Kontrollera anläggningen, fullmakten och avtalets startdatum före manuell anmälan.', existing?.id ?? null)
    }
    const { requestMissingFacilityInformation } = await import('./requestMissingFacilityInformationCore')
    const mail = await requestMissingFacilityInformation({ companyId: job.company_id, customerId: job.customer_id,
      siteId, actorUserId, switchDraft: draft, source: 'manual_supplier_switch' })
    const sent = mail.status === 'waiting_manual_response'
    const message = sent ? 'Anmälan är skickad. Invänta nätägarens svar.'
      : mail.status === 'blocked_missing_grid_owner_contact' ? 'Nätägarens kontaktadress saknas. Lägg till och verifiera adressen före utskick.'
      : mail.status === 'manual_email_queued' ? 'Mejlet är köat. Bolagets ägare måste godkänna det första mejlet. Därefter skickas mejl automatiskt när alla kontroller är klara.'
      : 'Kontrollera mottagare, avsändare, fullmakt och leveransstatus i ärendet innan du fortsätter.'
    const result = { grid_owner_information_request_id: mail.requestId, reason_code: mail.nextAction.code,
      contract_id: draft.contractId, supplier_switch_request_id: existing?.id ?? null, blocker_reason: sent ? null : message }
    const status = sent ? 'waiting_response' : 'needs_review'
    await emitCustomerOperationEvent({ companyId: job.company_id, customerId: job.customer_id, actorUserId,
      eventType: 'supplier_switch.manual_mail', title: 'Leverantörsbyte via mejl', message,
      customerSiteId: siteId, meteringPointId: candidate.id, customerOperationJobId: job.id, operationId,
      status, actionRequired: !sent, actionUrl: '/admin/customers/' + job.customer_id + '?tab=data-requests',
      payload: result, idempotencyKey: 'manual-switch:' + job.id + ':' + mail.status })
    return { status, result }
  }

  if (!site.facility_id || !meteringIdentity || !readiness.isReady || !candidate || !isGridOwnerReady) {
    const codes = [
      ...readiness.issues.map(issue => issue.code),
      ...(!site.facility_id ? ['facility_id_missing'] : []),
      ...(!isGridOwnerReady ? ['grid_owner_not_verified'] : []),
    ]
    const labels = [
      !site.facility_id ? 'anläggnings-ID' : null,
      !meteringIdentity ? 'mätpunkt' : null,
      !isGridOwnerReady
        ? await gridOwnerSwitchBlockerLabel(verification, job.company_id, gridOwnerId)
        : null,
      ...readiness.issues.map(issue => issue.code === 'switch_start_date_invalid' ? issue.description : issue.title),
    ].filter((value, index, values): value is string => Boolean(value) && values.indexOf(value) === index)
    const message = `Saknas eller behöver kompletteras: ${labels.join(', ') || 'uppgifter för leverantörsbyte'}`
    await emitCustomerOperationEvent({
      companyId: job.company_id,
      customerId: job.customer_id,
      actorUserId,
      eventType: 'supplier_switch.blocked',
      title: 'Leverantörsbyte kan inte startas ännu',
      message,
      customerSiteId: siteId,
      meteringPointId: candidate?.id ?? null,
      customerOperationJobId: job.id,
      operationId,
      status: 'needs_review', severity: 'warning', actionRequired: true,
      actionUrl: switchCorrectionUrl(job.customer_id, existing?.id ?? null, codes),
      payload: { readiness, grid_owner_verification: verification, operation_id: operationId, supplier_switch_request_id: existing?.id ?? null },
      idempotencyKey: `supplier-switch-blocked:${job.id}`,
    })
    return { status: 'needs_review', result: {
      readiness, grid_owner_verification: verification, blockers: labels, blocker_reason: message,
      supplier_switch_request_id: existing?.id ?? null,
    } }
  }

  // Cron may pick up the original job after a disabled or interrupted immediate run.
  // Never infer permission from the fact that the job was queued.
  if (jobPayload.trigger === 'contract_signed' && contractId &&
      await resolveSwitchRuntimeEnvironment({ companyId: job.company_id }) === 'production') {
    const { data, error } = await supabaseService.rpc('gridex_z03_automation_contract_v1', {
      p_company_id: job.company_id, p_contract_id: contractId,
    })
    if (error) throw error
    if (data !== true) return pausedSignedSwitch()
  }
  const requestedStartDate = clean(jobPayload.requested_start_date) ?? site.move_in_date ?? null
  const startKind = siteStartKind(site)
  if (!existing && startKind === 'conflict') return review(START_KIND_CONFLICT.code, START_KIND_CONFLICT.message, null)
  const requestType: SupplierSwitchRequestType = startKind === 'move_in' ? 'move_in' : 'switch'
  if (existing && !queued && expiredNormalStart(existing)) {
    const {ensureSupplierSwitchRequestForReadySite} = await import('./supplierSwitchOrchestration')
    const checked = await ensureSupplierSwitchRequestForReadySite({
      companyId:job.company_id,customerId:job.customer_id,siteId,meteringPointId:candidate.id,actorUserId,
      expectedRequestId:existing.id,requestedStartDate:existing.requested_start_date,
      automationOrigin:'customer_operation_job',automationKey:job.id,source:'customer_operation_job',
      context:{contractId:existing.contract_id ?? existing.customer_contract_id},
    })
    if (!checked.request || checked.blockers.length) {
      return {status:'needs_review',result:{supplier_switch_request_id:existing.id,blockers:checked.blockers}}
    }
    existing = checked.request
  }
  const request = existing ?? await createSupplierSwitchRequest(supabaseService, {
    readiness,
    site,
    meteringPoint: candidate,
    requestType,
    requestedStartDate,
    companyId: job.company_id,
    contractId,
    automationOrigin: 'customer_operation_job',
    automationKey: `customer-operation:${job.customer_id}:${siteId}:${candidate.id}`,
  })

  const linkRequest = () => linkOperationResources({
    companyId: job.company_id,
    operationId,
    supplierSwitchRequestId: String(request.id),
  })
  const queuedNormal = isQueuedNormalSwitch(request)
  if (!queuedNormal) await linkRequest()

  if (!queued && request.metadata?.pending_review_reason === 'supplier_switch_send_window_expired') {
    return {status:'needs_review',result:{supplier_switch_request_id:request.id,blockers:request.metadata.supplier_switch_blockers}}
  }
  const dispatch = async () => {
    // Only the writer may link a queued switch to its operation. A concurrent
    // job or a later receipt check must keep the original link intact.
    if (queuedNormal) await linkRequest()
    return startSupplierSwitchForWorker({
      actorUserId,
      customerId: job.customer_id,
      switchRequestId: request.id,
      siteId,
      meteringPointId: candidate.id,
      idempotencyKey: `customer-operation-start:${request.id}`,
    }, authority)
  }
  const preparation = queuedNormal
    ? await prepareQueuedSwitch(request, actorUserId, dispatch)
    : { kind: 'prepared' as const, value: await dispatch() }
  if (preparation.kind === 'review') {
    return review(preparation.code, preparation.message, request.id, preparation.originalContractId, preparation.sourceReasonCode)
  }
  if (preparation.kind === 'busy') {
    if (job.attempts >= job.max_attempts) return review(preparation.code, preparation.message, request.id)
    return { status: 'queued', runAfter: preparation.retryAfter, result: {
      supplier_switch_request_id: request.id, reason_code: preparation.code, message: preparation.message,
    } }
  }
  const started = preparation.kind === 'confirmed'
    ? { ok: true as const, duplicate: true, dispatchReceipt: preparation.receipt }
    : preparation.value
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
      actionUrl: switchCorrectionUrl(job.customer_id, request.id, classification.blockers.map(entry => entry.code)),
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

  if (job.locked_by?.startsWith('signed-switch-') && job.attempts === 1 && contractId
      && jobPayload.trigger === 'contract_signed' && job.idempotency_key === 'contract-signed:' + contractId
      && (request.contract_id ?? request.customer_contract_id) === contractId
      && (!request.customer_contract_id || request.customer_contract_id === contractId)) {
    // Never re-send a held, attempted or uncertain row. A concurrent cron
    // worker must win the same single-row claim, not a second transport.
    try {
      const { readSupplierSwitchDispatchReceipt } = await import('@/lib/operations/businessActions/supplierSwitchDispatchReceipt')
      const receipt = await readSupplierSwitchDispatchReceipt({
        companyId: job.company_id, customerId: job.customer_id, siteId, meteringPointId: candidate.id,
        switchRequestId: request.id, actorUserId,
      })
      if (receipt?.state === 'queued' && receipt.outboxId && job.lock_token) {
        const [{ claimEdielOutboxItem }, { sendOutboxItem }] = await Promise.all([
          import('@/lib/ediel/outbox/claimOutboxItems'), import('@/lib/ediel/outbox/sendOutboxItem'),
        ])
        const params = { actorUserId, outboxItemId: receipt.outboxId, workerId: 'signed-z03-' + job.id }
        const item = await claimEdielOutboxItem({ ...params,
          signedJob: { companyId: job.company_id, id: job.id, lockToken: job.lock_token },
        })
        if (item?.company_id === job.company_id && item.id === receipt.outboxId && item.ediel_message_id === receipt.messageId
            && item.status === 'sending' && item.locked_by === params.workerId && item.current_send_attempt_id) {
          await sendOutboxItem({ ...params, alreadyClaimed: true, sendAttemptId: item.current_send_attempt_id })
        }
      }
    } catch {
      // The durable outbox, never a new switch, owns transport recovery.
      console.error('[customer-operation] signed_switch_transport_followup_required')
    }
  }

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
    case 'recheck_switch_readiness':
      try {
        return await processSupplierSwitch(job)
      } catch (error) {
        if (error instanceof Error && error.message === 'z03_automation_paused') return pausedSignedSwitch()
        throw error
      }
  }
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

type OperationJobInput = { workerId: string; limit?: number; claimUntil?: number; job?: { id: string; companyId: string } }

export async function processCustomerOperationJobs(input: OperationJobInput = { workerId: 'customer-operation-worker' }) {
  return runOperationJobs(input)
}

// The signature path may only run its one already leased job. It must not
// terminalize or claim unrelated work, even if the worker has spare capacity.
export async function processClaimedSignedSwitch(job: JobRow) {
  if (job.job_type !== 'start_supplier_switch' || job.status !== 'running' || !job.lock_token ||
      !job.locked_by?.startsWith('signed-switch-') || job.payload?.trigger !== 'contract_signed' ||
      !job.payload.contract_id || job.idempotency_key !== 'contract-signed:' + job.payload.contract_id) {
    throw new Error('signed_switch_claim_required')
  }
  return runOperationJobs({ workerId: job.locked_by, limit: 1 }, job)
}

async function runOperationJobs(input: OperationJobInput, signedJob?: JobRow) {
  const limit = input.job ? 1 : Math.min(Math.max(input.limit ?? 20, 1), 100)
  // Only new work has a deadline. Once a claim starts, finish the job and persist its result even if the lock arrives late.
  const mayClaim = () => input.claimUntil === undefined || Date.now() < input.claimUntil
  const exhaustedTerminalized = !input.job && !signedJob && mayClaim() ? await terminalizeExhaustedJobs(limit) : 0
  const concurrency = Math.max(1, Math.min(6, Math.floor(Number(process.env.CUSTOMER_OPERATION_JOB_CONCURRENCY ?? 3)) || 1, limit))

  // A job is claimed (attempt charged, lock taken) only when a worker slot is
  // free, never while it waits behind other jobs (API-205).
  const jobs: JobRow[] = []
  let remaining = limit
  let drained = false
  let schemaMissing = false
  let claimError: unknown = null
  async function claimOne(): Promise<JobRow | null> {
    if (drained || remaining <= 0 || !mayClaim()) return null
    remaining -= 1
    if (signedJob) {
      drained = true
      jobs.push(signedJob)
      return signedJob
    }
    const { data, error } = input.job
      ? await (supabaseService.rpc.bind(supabaseService) as unknown as (
          name: 'gridex_claim_customer_operation_job_v1',
          args: { p_worker_id: string; p_company_id: string; p_job_id: string },
        ) => PromiseLike<{ data: JobRow[] | null; error: unknown }>)('gridex_claim_customer_operation_job_v1', {
          p_worker_id: input.workerId, p_company_id: input.job.companyId, p_job_id: input.job.id,
        })
      : await supabaseService.rpc('gridex_claim_customer_operation_jobs', { p_worker_id: input.workerId, p_limit: 1 })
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
    if (input.job && (row.company_id !== input.job.companyId || row.id !== input.job.id || data?.length !== 1)) {
      throw new Error('Databasen lämnade fel jobb. Ingen åtgärd startades.')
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
        const heldContract = job.job_type === 'start_supplier_switch' && outcome.status === 'needs_review'
          && ['customer_masterdata_source_held', 'prodat_new_agreement_requested_method_held'].includes(String(outcome.result?.reason_code))
          ? clean(outcome.result?.contract_id) : null
        const heldBrp = job.job_type === 'start_supplier_switch' && outcome.status === 'needs_review'
          && outcome.result?.reason_code === 'prodat_new_agreement_brp_held'
        await emitCustomerOperationEvent({
          companyId: job.company_id,
          customerId: job.customer_id,
          eventType: `operation.${outcome.status}`,
          title: operationTitle(job.job_type),
          message: ((heldContract || heldBrp || outcome.result?.reason_code === 'z03_automation_paused') && clean(outcome.result?.blocker_reason)) || operationOutcomeMessage(outcome.status, outcome.result),
          customerSiteId: job.customer_site_id,
          meteringPointId: job.metering_point_id,
          customerOperationJobId: job.id,
          operationId: job.operation_id ?? job.id,
          status: operationEventStatus(outcome.status),
          // The switch event already requests action. Keep this status entry informational.
          ...(heldBrp ? { actionRequired: false } : {}),
          actionUrl: heldBrp ? companyBrpUrl(job.company_id)
            : heldContract ? contractOriginalUrl(heldContract) : `/admin/customers/${job.customer_id}`,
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
            title: 'Automationskonfiguration saknas',
            message: 'GRIDEX_AUTOMATION_USER_ID saknas eller är ogiltigt. Automatiska Ediel-/leverantörsbytessteg kan inte köras förrän plattformsadministratören konfigurerar automationskontot.',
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
          const actorIssue = job.job_type === 'start_supplier_switch' &&
            ['supplier_switch_worker_scope_forbidden', 'ediel_tenant_actor_forbidden', 'ediel_tenant_permission_forbidden'].includes(message)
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
            message: actorIssue
              ? 'Bytet kunde inte förberedas. Kontrollera att jobbet gäller rätt bolag, att bolaget är aktivt och att utföraren har ett godkänt medlemskap och behörighet för drift och kommunikation.'
              : reviewTerminal ? 'Automationssteget behöver granskas innan ny körning.' : 'Automationssteget kunde inte slutföras och behöver granskas.',
            customerSiteId: job.customer_site_id,
            meteringPointId: job.metering_point_id,
            customerOperationJobId: job.id,
            operationId: job.operation_id ?? job.id,
            status: reviewTerminal ? 'needs_review' : 'failed',
            actionUrl: actorIssue ? `/admin/companies/${job.company_id}/users` : `/admin/customers/${job.customer_id}`,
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
