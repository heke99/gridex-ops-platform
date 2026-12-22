import { isSwitchPerson } from '@/lib/operations/businessActions/supplierSwitchWorkerAuthority'
import { takeOverOngoingOwnSupply, type OwnSupplyOutcome } from '@/lib/customer-operations/ongoingOwnSupply'
import { FACILITY_WAITING_CODE, FACILITY_START_REVIEW_MESSAGE, supplyStartAfterOtherCustomer } from '@/lib/customers/facilityHolder'
import { prepareSiteForSwitch, siteNeedsPreparation } from '@/lib/customer-operations/siteSwitchPreparation'
import { automaticSwitchRequestType, siteRequestedStartDate, supplyStartTypeConflict } from '@/lib/operations/supplyStartType'
import { estateGate } from '@/lib/customer-legal/gates'
import { supabaseService } from '@/lib/supabase/service'
import {
  createSupplierSwitchRequest,
  findCustomerSiteById,
  findOpenSupplierSwitchRequestForSite,
  listMeteringPointsForSite,
  listPowersOfAttorneyByCustomerId,
  syncOperationTasksFromReadiness,
} from '@/lib/operations/db'
import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'
import { STAFF_HOLD_RELEASED_SOURCE, SWITCH_ON_HOLD_CODE } from '@/lib/operations/switchHoldCodes'
import { evaluateSupplierSwitchSchedule } from '@/lib/operations/supplierSwitchScheduler'
import type { SupplierSwitchRequestRow, SupplierSwitchRequestStatus, SupplierSwitchRequestType, SwitchReadinessResult } from '@/lib/operations/types'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import { getMeteringPointIdentity } from '@/lib/customers/meteringIdentity'
import { emitCustomerOperationEvent } from '@/lib/customers/customerOperationEvents'
import { enqueueSupplierSwitchAutomation } from '@/lib/customer-operations/automation'
import { normalizeUuidOrNull, requireUuid } from '@/lib/validation/uuid'
import { checkSupplierSwitchReadiness } from '@/lib/customer-operations/switchReadiness'
import { payloadContractId } from '@/lib/customer-operations/payloadContract'
import { siteBoundContractId } from '@/lib/customer-operations/siteBoundContract'
import { currentSupplierCustomerMessage, currentSupplierInformationNotices, gridexOwnReviewBlockers, readOwnCustomerFacts, switchStillGoesAhead, CURRENT_SUPPLIER_CHECK_SOURCE, GRIDEX_OWN_REVIEW_BLOCKER_CODE, type CurrentSupplierInformationNotice } from '@/lib/customer-operations/manualSupplierReadiness'
import { enqueueCustomerLifecycleNotification } from '@/lib/customer-notifications/notificationOrchestrator'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import { strictIsoDate } from '@/lib/time/stockholm'
import {
  resolveSupplyStartWithdrawalFloor,
  supplyStartInsideWithdrawalPeriod,
  supplyStartWithdrawalEvidence,
  supplyStartWithdrawalRefusal,
  SUPPLY_START_INSIDE_WITHDRAWAL_PERIOD,
  SUPPLY_START_WITHDRAWAL_CHECK_UNAVAILABLE,
} from '@/lib/customer-operations/supplyStartWithdrawalHold'

type JsonRecord = Record<string, unknown>

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** Recover the first normal request's start intent from its exact signed contract. */
async function readCanonicalNormalStartDate(input: {
  companyId: string
  customerId: string
  siteId: string
  contractId: string | null
}): Promise<string | null> {
  if (!input.contractId) return null
  const result = await tenantSelect(input.companyId, 'customer_contracts',
    'id,company_id,customer_id,customer_site_id,site_id,status,requested_start_mode,requested_start_date,expected_start_at,starts_at')
    .eq('id', input.contractId).eq('company_id', input.companyId).eq('customer_id', input.customerId)
    .eq('status', 'signed').or(`customer_site_id.eq.${input.siteId},site_id.eq.${input.siteId}`).maybeSingle()
  if (result.error || !result.data) return null
  const contract = result.data as JsonRecord
  if (contract.id !== input.contractId || contract.company_id !== input.companyId
    || contract.customer_id !== input.customerId || contract.status !== 'signed'
    || (contract.customer_site_id != null && contract.customer_site_id !== input.siteId)
    || (contract.site_id != null && contract.site_id !== input.siteId)
    || (contract.customer_site_id !== input.siteId && contract.site_id !== input.siteId)) return null
  const mode = contract.requested_start_mode
  if (mode !== 'earliest_possible' && mode !== 'specific_date') return null
  // A specific date must be the customer's explicit choice. For earliest start,
  // use the same date precedence as canonical contract lifecycle readiness.
  const date = mode === 'specific_date' ? contract.requested_start_date
    : contract.requested_start_date ?? contract.expected_start_at ?? contract.starts_at
  try { return strictIsoDate(date, 'customer_requested_start_date') }
  catch { return null }
}

function missingSchema(error: unknown): boolean {
  const row = error as { code?: string; message?: string } | null
  return ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(row?.code ?? '') || /does not exist|schema cache|column .* does not exist/i.test(row?.message ?? '')
}

const NEGATIVE_ACK_CODE = 'unresolved_negative_ack'

/**
 * Readiness issues are not all equal. Some mean we cannot even create a
 * durable supplier_switch_requests row (missing legal/site/metering identity),
 * while others are business/review blockers that should stop dispatch only.
 *
 * current_supplier_missing is intentionally NOT in this set: the customer must
 * still appear in company_switch_queue_v so tenant/superadmin can complete the
 * missing supplier data from the switch queue.
 *
 * No current-supplier fact is produced as a blocker any more (EU 2026/855,
 * see currentSupplierInformationNotices); only Gridex's own customer review
 * (gridex_customer_review_required) holds. The current_supplier_* and
 * start-floor codes stay in this set so a hold written before that change is
 * recognised as managed and released on the next reconcile.
 */
const MANAGED_SWITCH_REVIEW_BLOCKER_CODES = new Set<string>([
  'current_supplier_missing',
  'move_in_date_missing',
  'supply_start_type_conflict',
  'current_supplier_response_pending',
  'current_supplier_waiting_response',
  'current_supplier_manual_review',
  'current_supplier_binding_period',
  'current_supplier_termination_fee',
  'current_supplier_blocked',
  'supplier_commercial_start_too_early',
  'gridex_customer_review_required',
  'current_supplier_poa_rejected',
  'current_supplier_poa_completion_required',
  // Withdrawal-period holds (ägarbeslut 2026-12-19): released by the next
  // reconcile once the start is moved or the facts can be read again.
  SUPPLY_START_INSIDE_WITHDRAWAL_PERIOD,
  SUPPLY_START_WITHDRAWAL_CHECK_UNAVAILABLE,
  // The other customer's confirmed end changed; released when it is confirmed again.
  FACILITY_WAITING_CODE,
  STAFF_HOLD_RELEASED_SOURCE,
  // Was also written for holds without any rejection; a real one is found again every time.
  NEGATIVE_ACK_CODE,
])

/** Holds set by a customer case, a decision or by hand. Staff release them; reconcile never does. */
const STAFF_HOLD_SOURCES = new Set(['customer_case', 'customer_lifecycle_decision', 'customer_operation_task', 'manual_review'])

/**
 * A hold written by this file or by the creator is evaluated again on every
 * reconcile and falls away with its reason, whichever reason it was. The codes
 * it was set for are stored in the request's metadata.
 */
export function isAutomaticSwitchHold(request: SupplierSwitchRequestRow): boolean {
  const source = clean(request.lifecycle_block_source)
  if (!request.lifecycle_blocked || !source || STAFF_HOLD_SOURCES.has(source) || clean(request.lifecycle_block_id)) return false
  if (MANAGED_SWITCH_REVIEW_BLOCKER_CODES.has(source)) return true
  const metadata = (request.metadata ?? {}) as JsonRecord
  const codes = Array.isArray(metadata.supplier_switch_blockers)
    ? metadata.supplier_switch_blockers.map((blocker) => clean((blocker as JsonRecord | null)?.code)) : []
  return codes.includes(source) || clean(metadata.pending_review_reason) === source
}

/** Reasons that concern the sending itself; they say nothing about a request that is already sent. */
const SENDING_SOURCES = new Set(['scheduler', 'route_readiness', 'grid_owner_verification'])
const SEND_WINDOW_EXPIRED_CODE = 'supplier_switch_send_window_expired'
/** Never a reason to hold: the hold itself, and a send window that opens by itself on a known day. */
const NOT_A_HOLD_REASON = new Set([SWITCH_ON_HOLD_CODE, 'supplier_switch_send_window_too_early'])

/** The status a sent request has when its hold is released. It never goes back to the send queue. */
function sentStatus(request: SupplierSwitchRequestRow): SupplierSwitchRequestStatus {
  if (request.status !== 'manual_followup_required') return request.status
  return (request as unknown as JsonRecord).inbound_z04_message_id ? 'accepted' : 'submitted'
}

/** Statuses whose start date has not been sent to the market and may still be moved. */
const UNSENT_SWITCH_STATUSES = new Set(['draft', 'queued', 'manual_followup_required'])

function switchStartStillMovable(request: SupplierSwitchRequestRow): boolean {
  // outbound_z03_message_id is a column the row type does not list; read it defensively.
  const sentMessage = (request as unknown as JsonRecord).outbound_z03_message_id
  return UNSENT_SWITCH_STATUSES.has(String(request.status)) && !request.submitted_at
    && !sentMessage && !request.completed_at
}

const SUPPLIER_SWITCH_CREATION_BLOCKER_CODES = new Set<string>([
  'power_of_attorney_missing',
  'power_of_attorney_not_signed',
  'metering_point_missing',
  'meter_point_id_missing',
  'grid_owner_missing',
  'grid_area_missing',
  'price_area_missing',
  'facility_or_metering_point_missing',
  'supply_start_type_unclear',
  'supply_start_takeover_manual',
])

/** Only Gridex's own customer review holds; waiting for or reviewing the current supplier is information. */
function currentSupplierResponseReviewBlockers(site: CustomerSiteRow): SupplierSwitchOrchestrationBlocker[] {
  return gridexOwnReviewBlockers(site)
}

/**
 * Steg 1.5 says the switch goes ahead. While Gridex's own check holds it, that
 * would be untrue, so the customer notice waits until the hold is released and
 * a later reconcile still finds something to tell (idempotent per request).
 */
function customerMessageUnlessGridexHold(site: CustomerSiteRow, blockers: SupplierSwitchOrchestrationBlocker[],
  request: Pick<SupplierSwitchRequestRow, 'request_type' | 'status' | 'prodat_variant' | 'prodat_reason'> | null): string | null {
  if (!switchStillGoesAhead(request)) return null
  return blockers.some(blocker => blocker.code === GRIDEX_OWN_REVIEW_BLOCKER_CODE) ? null : currentSupplierCustomerMessage(site)
}

/**
 * Steg 1.5 after a current-supplier reply that does not otherwise reconcile the
 * switch (for example a PoA denial): tell the customer about the current
 * supplier's restrictions for the open normal switch, unless Gridex's own check
 * holds it. Tenant-filtered; same idempotency key as the orchestration.
 */
export async function notifyCustomerOfCurrentSupplierFacts(input: { companyId: string; customerId: string; siteId: string }): Promise<boolean> {
  let companyId: string, customerId: string, siteId: string
  try {
    companyId = requireUuid(input.companyId, 'company_id')
    customerId = requireUuid(input.customerId, 'customer_id')
    siteId = requireUuid(input.siteId, 'site_id')
  } catch {
    return false // No real tenant scope, so nothing to tell.
  }
  const site = await findCustomerSiteById(supabaseService, siteId)
  if (!site || site.company_id !== companyId || site.customer_id !== customerId) return false
  const request = await findOpenSupplierSwitchRequestForSite(supabaseService, { companyId, customerId, siteId })
  if (!request || request.company_id !== companyId || request.customer_id !== customerId || !switchStillGoesAhead(request)) return false
  if (gridexOwnReviewBlockers(site, await readOwnCustomerFacts(companyId, customerId)).length > 0) return false
  const message = currentSupplierCustomerMessage(site)
  if (!message) return false
  await enqueueCustomerLifecycleNotification({
    companyId, customerId,
    eventType: 'supplier_switch.current_supplier_information',
    sourceEventId: `current_supplier_information:${companyId}:${request.id}`,
    siteId, meteringPointId: request.metering_point_id ?? null, contractId: null,
    payload: { supplier_switch_request_id: request.id, case_message: message, rule_source: CURRENT_SUPPLIER_CHECK_SOURCE },
  })
  return true
}

/**
 * EU 2026/855 III.1 steg 1.2–1.5: the current supplier's binding period, fee or
 * objection becomes one information task for the tenant's staff, never a hold.
 * Idempotent per company, switch request and set of facts.
 */
async function emitCurrentSupplierInformationTask(input: {
  companyId: string
  customerId: string
  siteId: string
  meteringPointId: string | null
  requestId: string
  actorUserId?: string | null
  source: string
  notices: CurrentSupplierInformationNotice[]
  /** Steg 1.5: the customer-facing text, or null when there is nothing to tell. */
  customerMessage: string | null
  contractId: string | null
}) {
  // Steg 1.5 (V46-EU-R24): the customer is told through the tenant's own
  // lifecycle mail channel (template and sender per company). One notice per
  // company and switch request; the staff task below stays.
  if (input.customerMessage) {
    await enqueueCustomerLifecycleNotification({
      companyId: input.companyId,
      customerId: input.customerId,
      eventType: 'supplier_switch.current_supplier_information',
      sourceEventId: `current_supplier_information:${input.companyId}:${input.requestId}`,
      siteId: input.siteId,
      meteringPointId: input.meteringPointId,
      contractId: input.contractId,
      payload: { supplier_switch_request_id: input.requestId, case_message: input.customerMessage, rule_source: CURRENT_SUPPLIER_CHECK_SOURCE },
    })
  }
  if (input.notices.length === 0) return
  const codes = input.notices.map(notice => notice.code).sort()
  await emitCustomerOperationEvent({
    companyId: input.companyId,
    customerId: input.customerId,
    actorUserId: input.actorUserId ?? null,
    eventType: 'supplier_switch.current_supplier_information',
    title: 'Information om kundens nuvarande avtal',
    message: `${input.notices.map(notice => notice.message).join(' ')} Källa: ${input.notices[0].source}.`,
    customerSiteId: input.siteId,
    meteringPointId: input.meteringPointId,
    status: 'in_progress',
    severity: 'info',
    actionRequired: true,
    source: input.source,
    actionUrl: `/admin/customers/${input.customerId}?tab=supplier-switch`,
    payload: { supplier_switch_request_id: input.requestId, current_supplier_information: input.notices },
    idempotencyKey: `supplier_switch.current_supplier_information:${input.companyId}:${input.requestId}:${codes.join(',')}`,
  })
}

function splitReadinessIssuesForSwitchRequestCreation(input: {
  readiness: SwitchReadinessResult
  requestedStartDate: string | null
}): {
  creationBlockers: SupplierSwitchOrchestrationBlocker[]
  reviewBlockers: SupplierSwitchOrchestrationBlocker[]
} {
  const creationBlockers: SupplierSwitchOrchestrationBlocker[] = []
  const reviewBlockers: SupplierSwitchOrchestrationBlocker[] = []

  for (const issue of input.readiness.issues) {
    const blocker = { code: issue.code, message: issue.title }

    // A requested start date supplied by the website payload/context is enough
    // to create the switch request. Dispatch can still block later if market
    // timing/preflight says it is not sendable yet.
    if (issue.code === 'move_in_date_missing' && input.requestedStartDate) {
      continue
    }

    if (SUPPLIER_SWITCH_CREATION_BLOCKER_CODES.has(issue.code)) {
      creationBlockers.push(blocker)
    } else {
      reviewBlockers.push(blocker)
    }
  }

  return { creationBlockers, reviewBlockers }
}

// Retain the exact request state for the reconciliation patch. A concurrent
// binding, hold or date edit must be retried rather than overwritten by a
// stale orchestration snapshot.
function matchingExistingSwitchUpdate(input: {
  companyId: string
  customerId: string
  siteId: string
  existing: SupplierSwitchRequestRow
  payload: JsonRecord
}) {
  let query = tenantUpdate(input.companyId, 'supplier_switch_requests', input.payload)
    .eq('id', input.existing.id)
    .eq('customer_id', input.customerId)
    .eq('site_id', input.siteId)
  const state: JsonRecord = { ...input.existing }
  for (const column of [
    'customer_site_id', 'status', 'request_type', 'prodat_variant', 'prodat_reason',
    'requested_start_date', 'submitted_at', 'completed_at', 'outbound_z03_message_id',
    'lifecycle_blocked', 'lifecycle_block_source', 'lifecycle_block_id',
    'paused_at', 'paused_by', 'pause_reason', 'updated_at', 'metadata',
  ]) {
    const value = state[column]
    query = value == null ? query.is(column, null)
      : query.eq(column, column === 'metadata' ? JSON.stringify(value) : value)
  }
  return query
}

/**
 * Business context carried from the website customer application (or another
 * intake source) into the supplier switch request metadata and the switch job
 * payload. All fields are optional; unknown values are simply omitted.
 */
export type SupplierSwitchOrchestrationContext = {
  applicationId?: string | null
  externalCustomerId?: string | null
  contractId?: string | null
  powerOfAttorneyId?: string | null
  requestedStartDate?: string | null
  requestedStartMode?: string | null
  moveInDate?: string | null
  facilityId?: string | null
  gridOwnerId?: string | null
  gridAreaCode?: string | null
  priceAreaCode?: string | null
  biddingZoneCode?: string | null
}

export type SupplierSwitchOrchestrationBlocker = {
  code: string
  message: string
}

export type SupplierSwitchOrchestrationResult = {
  ok: boolean
  /** True when a NEW supplier_switch_requests row was created by this call. */
  created: boolean
  /** True when an already-open switch request was reused (idempotent path). */
  reusedExisting: boolean
  supplierSwitchRequestId: string | null
  /** The enqueued (or deduplicated) start_supplier_switch job id, when a job was enqueued. */
  jobId: string | null
  jobDuplicate: boolean
  requestedStartDate: string | null
  blockers: SupplierSwitchOrchestrationBlocker[]
  blockedBeforeDispatch?: boolean
}

function blockedResult(blockers: SupplierSwitchOrchestrationBlocker[]): SupplierSwitchOrchestrationResult {
  return {
    ok: false,
    created: false,
    reusedExisting: false,
    supplierSwitchRequestId: null,
    jobId: null,
    jobDuplicate: false,
    requestedStartDate: null,
    blockers,
  }
}

function contextMetadata(input: {
  source: string
  context: SupplierSwitchOrchestrationContext
  site: CustomerSiteRow
  meteringPoint: MeteringPointRow | null
  requestedStartDate: string | null
}): JsonRecord {
  const { context, site, meteringPoint } = input
  return {
    source: input.source,
    application_id: clean(context.applicationId),
    external_customer_id: clean(context.externalCustomerId),
    contract_id: clean(context.contractId),
    power_of_attorney_id: clean(context.powerOfAttorneyId),
    requested_start_mode: clean(context.requestedStartMode),
    requested_start_date: input.requestedStartDate,
    move_in_date: clean(context.moveInDate) ?? clean(site.move_in_date),
    facility_id: clean(context.facilityId) ?? clean(site.facility_id),
    grid_area_code: clean(context.gridAreaCode) ?? clean(site.grid_area_code),
    price_area_code: clean(context.priceAreaCode) ?? clean(meteringPoint?.price_area_code) ?? clean(site.price_area_code),
    bidding_zone_code: clean(context.biddingZoneCode) ?? clean((site as unknown as JsonRecord).bidding_zone_code),
    grid_owner_id: clean(context.gridOwnerId) ?? clean(meteringPoint?.grid_owner_id) ?? clean(site.grid_owner_id),
  }
}

export type EnsureSupplierSwitchRequestInput = {
  companyId: string
  customerId: string
  siteId: string
  meteringPointId?: string | null
  actorUserId?: string | null
  operationId?: string | null
  /** e.g. 'website_customer_application', 'customer_process_next_step_engine' */
  automationOrigin: string
  /** Stable idempotency key, e.g. `website_application_<applicationId>_supplier_switch`. */
  automationKey: string
  source: string
  requestedStartDate?: string | null
  externalReference?: string | null
  context?: SupplierSwitchOrchestrationContext
}

export type EnsureSupplierSwitchRequestResult = {
  ok: boolean
  created: boolean
  reusedExisting: boolean
  request: SupplierSwitchRequestRow | null
  site: CustomerSiteRow | null
  meteringPoint: MeteringPointRow | null
  readiness: SwitchReadinessResult | null
  requestedStartDate: string | null
  blockers: SupplierSwitchOrchestrationBlocker[]
  blockedBeforeDispatch?: boolean
  /** Set when the company already supplies the customer at the site, so no switch exists. Already reported to staff. */
  ownSupply?: OwnSupplyOutcome
}

/**
 * Shared find-or-create core for supplier switch requests.
 *
 * Used by the website application intake (complete facility) AND the
 * missing-facility completion path so both flows produce identical
 * supplier_switch_requests rows. Idempotency is layered:
 *  1. findOpenSupplierSwitchRequestForSite reuses any open switch for the site,
 *  2. the partial unique index on (company_id, site_id) for open statuses
 *     blocks concurrent duplicates at the database level,
 *  3. automation_key recovery in createSupplierSwitchRequest resolves 23505
 *     races back to the existing row.
 *
 * Never creates a switch request without facility/metering identity.
 */
export async function ensureSupplierSwitchRequestForReadySite(
  input: EnsureSupplierSwitchRequestInput,
): Promise<EnsureSupplierSwitchRequestResult> {
  const companyId = requireUuid(input.companyId, 'company_id')
  const customerId = requireUuid(input.customerId, 'customer_id')
  const siteId = requireUuid(input.siteId, 'customer_site_id')
  const preferredMeteringPointId = normalizeUuidOrNull(input.meteringPointId, 'metering_point_id')
  const context = input.context ?? {}

  let site = await findCustomerSiteById(supabaseService, siteId)
  if (!site || site.company_id !== companyId || site.customer_id !== customerId) {
    return {
      ok: false,
      created: false,
      reusedExisting: false,
      request: null,
      site: null,
      meteringPoint: null,
      readiness: null,
      requestedStartDate: null,
      blockers: [{ code: 'site_not_found_or_wrong_tenant', message: 'Anläggningen kunde inte hittas i rätt tenant.' }],
    }
  }

  // G2-DODSBO-KONKURS: inget leverantörsbyte för en kund med öppet dödsbo eller
  // konkursbo förrän en verifierad företrädare beslutat att avtalet tas över.
  const estate = await estateGate(companyId, customerId)
  if (!estate.mayCreateContractForSurvivor) {
    return {
      ok: false, created: false, reusedExisting: false, request: null, site, meteringPoint: null, readiness: null, requestedStartDate: null,
      blockers: [{ code: 'customer_estate_open', message: `Kunden har ett öppet ${estate.recipient === 'konkursbo' ? 'konkursbo' : 'dödsbo'}; ${estate.nextAction === 'verifiera_behorig_foretradare' ? 'verifiera behörig företrädare' : 'begär besked om avtalet'} först.` }],
    }
  }

  // N7: never a switch from the company to itself. The new contract takes over the supply.
  const ownSupply = await takeOverOngoingOwnSupply({
    companyId, customerId, siteId, contractId: clean(context.contractId), meteringPointId: preferredMeteringPointId,
    actorUserId: input.actorUserId ?? null, origin: 'automation', source: input.source,
  })
  if (ownSupply) {
    return {
      ok: false, created: false, reusedExisting: false, request: null, site, meteringPoint: null, readiness: null, requestedStartDate: null,
      blockers: [{ code: ownSupply.code, message: ownSupply.message }], ownSupply,
    }
  }

  const [initialPoints, powers] = await Promise.all([
    listMeteringPointsForSite(supabaseService, siteId),
    listPowersOfAttorneyByCustomerId(supabaseService, customerId, { companyId }),
  ])
  let meteringPoints = initialPoints
  let preparationBlockers: SupplierSwitchOrchestrationBlocker[] = []
  if (siteNeedsPreparation(site, meteringPoints)) {
    try {
      preparationBlockers = (await prepareSiteForSwitch({ companyId, customerId, siteId, actorUserId: input.actorUserId, operationId: input.operationId })).blockers
      site = await findCustomerSiteById(supabaseService, siteId) ?? site
      meteringPoints = await listMeteringPointsForSite(supabaseService, siteId)
    } catch (error) {
      console.error('[supplier-switch-orchestration] site preparation failed', { companyId, siteId, error })
    }
  }
  if (preparationBlockers.some((item) => item.code === FACILITY_WAITING_CODE)) {
    return {
      ok: false, created: false, reusedExisting: false, request: null, site, meteringPoint: null, readiness: null, requestedStartDate: null,
      blockers: preparationBlockers,
    }
  }
  const readiness = evaluateSiteSwitchReadiness({ site, meteringPoints, powersOfAttorney: powers, requireSupplyStartType: true })
  await syncOperationTasksFromReadiness(supabaseService, readiness).catch(() => undefined)

  const candidate =
    (preferredMeteringPointId ? meteringPoints.find((point) => point.id === preferredMeteringPointId) : null) ??
    meteringPoints.find((point) => point.id === readiness.candidateMeteringPointId) ??
    meteringPoints.find((point) => Boolean(getMeteringPointIdentity(point))) ??
    null

  const facilityReady = Boolean(clean(site.facility_id) || (candidate && getMeteringPointIdentity(candidate)))
  if (!facilityReady || !candidate) {
    return {
      ok: false,
      created: false,
      reusedExisting: false,
      request: null,
      site,
      meteringPoint: candidate,
      readiness,
      requestedStartDate: null,
      blockers: preparationBlockers.length > 0 ? preparationBlockers : [{
        code: 'facility_or_metering_point_missing',
        message: 'Leverantörsbyte kan inte skapas utan anläggnings-ID/mätpunktsidentitet.',
      }],
    }
  }

  let requestedStartDate = clean(input.requestedStartDate) ?? clean(context.requestedStartDate) ?? siteRequestedStartDate(site)
  const { creationBlockers, reviewBlockers } = splitReadinessIssuesForSwitchRequestCreation({
    readiness,
    requestedStartDate,
  })
  const automaticType = automaticSwitchRequestType(site)
  for (const blocker of currentSupplierResponseReviewBlockers(site)) {
    if (!reviewBlockers.some((existingBlocker) => existingBlocker.code === blocker.code)) {
      reviewBlockers.push(blocker)
    }
  }
  const currentSupplierInformation = currentSupplierInformationNotices(site)

  const foundExisting = await findOpenSupplierSwitchRequestForSite(supabaseService, { companyId, customerId, siteId })
  // EU 2026/855 III.1 steg 1.2–1.4: a date from the current supplier no longer
  // raises an existing request's start date.
  const existing = foundExisting
  // A type automation cannot send, or an unsent request of another type than
  // the one chosen on the site, is handled by staff and never guessed.
  if (!existing && automaticType.blocker && !creationBlockers.some((blocker) => blocker.code === automaticType.blocker.code)) {
    creationBlockers.push(automaticType.blocker)
  }
  const typeConflict = existing && switchStartStillMovable(existing) ? supplyStartTypeConflict(site, existing) : null
  if (typeConflict) reviewBlockers.push(typeConflict)
  const canonicalReadiness = await checkSupplierSwitchReadiness({
    companyId,
    customerId,
    siteId,
    contractId: clean(context.contractId),
    switchRequestId: existing?.id ?? null,
    requestedStartDate,
    treatNormalIssuesAsBlockers: false,
  })
  const exactContractId = clean(canonicalReadiness.readinessSnapshot.contract_id)
  const commercial = canonicalReadiness.readinessSnapshot.manual_supplier_commercial
  if (!existing && !requestedStartDate && automaticType.requestType === 'switch'
    && commercial && typeof commercial === 'object' && !Array.isArray(commercial)
    && 'applies' in commercial && commercial.applies === true
    // The customer's own signed start intent is Gridex's floor; whether the
    // current supplier's reply is verified no longer matters (EU 2026/855).
    && 'manualTermsPresent' in commercial && commercial.manualTermsPresent === true) {
    requestedStartDate = await readCanonicalNormalStartDate({ companyId, customerId, siteId, contractId: exactContractId })
    if (!requestedStartDate) {
      return {
        ok: false, created: false, reusedExisting: false, request: null, site, meteringPoint: candidate, readiness,
        requestedStartDate: null,
        blockers: [
          ...canonicalReadiness.blockers.map(({ code, message }) => ({ code, message })),
          { code: 'customer_requested_start_intent_invalid', message: 'Kundens avtalade startdatum behöver verifieras innan bytet kan skapas.' },
        ],
      }
    }
    // The canonical creator still recalculates policy and verified supplier
    // floors. Only this stale site warning is resolved by the signed date.
    const missingDate = reviewBlockers.findIndex(blocker => blocker.code === 'move_in_date_missing')
    if (missingDate >= 0) reviewBlockers.splice(missingDate, 1)
  }
  // Ägarbeslut 2026-12-19 (samlad åtgärdsplan 8.1): without an explicit
  // early-start request at signing, a consumer's or sole trader's supply starts
  // no earlier than the day after the withdrawal period. An unsent request's
  // start is moved (and the reason recorded); a sent one is never rewritten
  // here, staff are told to act instead. The dispatch gate's refusal for the
  // old date is then handled and does not hold the request.
  let plannedStart = existing ? existing.requested_start_date ?? requestedStartDate : requestedStartDate
  // The last day to send the unsent request has passed: a later start that staff
  // have saved on the facility is used.
  let replacedExpiredStart: { previous: string; next: string } | null = null
  const chosenStart = siteRequestedStartDate(site)?.slice(0, 10) ?? null
  if (existing && plannedStart && chosenStart && chosenStart > plannedStart.slice(0, 10) && switchStartStillMovable(existing)
    && canonicalReadiness.blockers.some((blocker) => blocker.code === SEND_WINDOW_EXPIRED_CODE)) {
    replacedExpiredStart = { previous: plannedStart, next: chosenStart }
    plannedStart = chosenStart
  }
  let withdrawalHold: { previous: string; next: string; evidence: JsonRecord } | null = null
  let sentInsideWithdrawal: { evidence: JsonRecord; message: string } | null = null
  if (existing && plannedStart) {
    const floor = await resolveSupplyStartWithdrawalFloor({ companyId, customerId, siteId, contractId: exactContractId })
    if (!floor.unavailable && floor.earliestStartDay && supplyStartInsideWithdrawalPeriod(plannedStart, floor)) {
      if (switchStartStillMovable(existing)) {
        withdrawalHold = {
          previous: plannedStart,
          next: floor.earliestStartDay,
          evidence: supplyStartWithdrawalEvidence({ floor, requestedStartDate: plannedStart, effectiveStartDate: floor.earliestStartDay }),
        }
        plannedStart = floor.earliestStartDay
      } else {
        sentInsideWithdrawal = {
          evidence: supplyStartWithdrawalEvidence({ floor, requestedStartDate: plannedStart, effectiveStartDate: plannedStart }),
          message: supplyStartWithdrawalRefusal(plannedStart, floor),
        }
      }
    }
  }
  // Held because another customer's confirmed end changed (the database holds it): looked at again.
  // An unsent start never lies before the day after that end.
  let movedAfterOtherCustomer: { previous: string; next: string } | null = null
  if (existing?.lifecycle_block_source === FACILITY_WAITING_CODE) {
    const other = await supplyStartAfterOtherCustomer({ companyId, customerId, meteringPointId: candidate.id })
    const tooEarly = Boolean(other.earliestStartDate && plannedStart && plannedStart.slice(0, 10) < other.earliestStartDate)
    if (other.blocked || (tooEarly && !switchStartStillMovable(existing))) {
      reviewBlockers.push({ code: FACILITY_WAITING_CODE, message: FACILITY_START_REVIEW_MESSAGE })
    } else if (tooEarly && other.earliestStartDate && plannedStart) {
      movedAfterOtherCustomer = { previous: plannedStart, next: other.earliestStartDate }
      plannedStart = other.earliestStartDate
    }
  }
  // The dispatch check read the start the request had. A moved start is judged by its own last day to send.
  let movedStartCanBeSent = false
  if (existing && plannedStart !== existing.requested_start_date && canonicalReadiness.blockers.some((blocker) => blocker.code === SEND_WINDOW_EXPIRED_CODE)) {
    const again = await evaluateSupplierSwitchSchedule({
      switchRequestId: existing.id, companyId, requestedStartDate: plannedStart, status: existing.status, requestType: existing.request_type,
      transactionSubtype: existing.prodat_variant ?? existing.prodat_reason ?? null, siteId, meteringPointId: existing.metering_point_id ?? null,
    })
    movedStartCanBeSent = !again.blockers.some((blocker) => blocker.code.startsWith('supplier_switch_send_window_') && !NOT_A_HOLD_REASON.has(blocker.code))
  }
  for (const blocker of canonicalReadiness.blockers) {
    if (blocker.code === SUPPLY_START_INSIDE_WITHDRAWAL_PERIOD && (withdrawalHold || sentInsideWithdrawal || replacedExpiredStart)) continue
    if (blocker.code === SEND_WINDOW_EXPIRED_CODE && movedStartCanBeSent) continue
    if (NOT_A_HOLD_REASON.has(blocker.code)) continue
    if (existing && !switchStartStillMovable(existing) && SENDING_SOURCES.has(blocker.source) && blocker.code !== NEGATIVE_ACK_CODE) continue
    if (!reviewBlockers.some((item) => item.code === blocker.code)) {
      reviewBlockers.push({ code: blocker.code, message: blocker.message })
    }
  }

  if (creationBlockers.length > 0) {
    return {
      ok: false,
      created: false,
      reusedExisting: false,
      request: null,
      site,
      meteringPoint: candidate,
      readiness,
      requestedStartDate,
      blockers: creationBlockers,
    }
  }

  if (existing) {
    const existingMetadata = existing.metadata && typeof existing.metadata === 'object'
      ? existing.metadata
      : {}
    const previousBusinessBlockers = Array.isArray(existingMetadata.supplier_switch_blockers)
      ? existingMetadata.supplier_switch_blockers
      : []
    const previousBusinessBlockerCodes = new Set(
      previousBusinessBlockers
        .map((blocker) => clean((blocker as JsonRecord | null)?.code))
        .filter((code): code is string => Boolean(code)),
    )
    const previousPendingReviewReason = clean(existingMetadata.pending_review_reason)
    if (previousPendingReviewReason) previousBusinessBlockerCodes.add(previousPendingReviewReason)

    const lifecycleBlockSource = clean(existing.lifecycle_block_source)
    const previousManagedBusinessReview = Array.from(previousBusinessBlockerCodes)
      .some((code) => MANAGED_SWITCH_REVIEW_BLOCKER_CODES.has(code))
    const lifecycleManagedByBusinessRule = Boolean(
      isAutomaticSwitchHold(existing) ||
      (!existing.lifecycle_blocked && previousManagedBusinessReview),
    )
    const lifecycleBlockedByManagedBusinessRule = Boolean(
      existing.lifecycle_blocked && lifecycleManagedByBusinessRule,
    )
    const unrelatedLifecycleBlock = Boolean(
      existing.lifecycle_blocked && !lifecycleBlockedByManagedBusinessRule,
    )
    const effectiveBlockers = [...reviewBlockers]
    if (unrelatedLifecycleBlock) {
      effectiveBlockers.push({
        code: lifecycleBlockSource ?? 'lifecycle_blocked',
        message: 'Leverantörsbytet har en separat livscykelblockering som måste hanteras innan utskick.',
      })
    }

    const shouldBlockForBusinessReview = reviewBlockers.length > 0
    const shouldClearManagedBusinessBlock = !shouldBlockForBusinessReview && !unrelatedLifecycleBlock && Boolean(
      lifecycleManagedByBusinessRule ||
      (existing.status === 'manual_followup_required' && previousManagedBusinessReview),
    )
    const nextStatus = unrelatedLifecycleBlock
      ? existing.status
      : !switchStartStillMovable(existing)
        ? shouldBlockForBusinessReview ? existing.status : sentStatus(existing)
      : shouldBlockForBusinessReview
        ? 'manual_followup_required'
        : shouldClearManagedBusinessBlock || existing.status === 'manual_followup_required'
          ? 'queued'
          : existing.status

    const nextMetadata: JsonRecord = {
      ...existingMetadata,
      ...contextMetadata({
        source: input.source,
        context,
        site,
        meteringPoint: candidate,
        requestedStartDate: plannedStart,
      }),
      contract_id: exactContractId,
      supplier_switch_blockers: reviewBlockers,
      supplier_switch_information: currentSupplierInformation,
      pending_review_reason: reviewBlockers[0]?.code ?? null,
    }
    const withdrawalEvidence = withdrawalHold?.evidence ?? sentInsideWithdrawal?.evidence ?? null
    if (withdrawalEvidence) nextMetadata.supply_start_withdrawal_hold = withdrawalEvidence

    const updatePayload: JsonRecord = {
      status: nextStatus,
      contract_id: exactContractId,
      customer_contract_id: exactContractId,
      metering_point_id: candidate.id,
      customer_site_id: site.id,
      requested_start_date: plannedStart,
      current_supplier_id: site.current_supplier_id ?? null,
      current_supplier_name: site.current_supplier_name ?? null,
      current_supplier_org_number: site.current_supplier_org_number ?? null,
      current_supplier_ediel_id: site.current_supplier_ediel_id ?? null,
      current_supplier_unknown: Boolean(site.current_supplier_unknown),
      current_supplier_contract_status: site.current_supplier_contract_status ?? null,
      current_supplier_contract_end_date: site.current_supplier_contract_end_date ?? null,
      current_supplier_notice_period: site.current_supplier_notice_period ?? null,
      current_supplier_termination_fee: site.current_supplier_termination_fee ?? null,
      current_supplier_response_status: site.current_supplier_response_status ?? null,
      grid_owner_id: candidate.grid_owner_id ?? site.grid_owner_id ?? null,
      price_area_code: candidate.price_area_code ?? site.price_area_code ?? null,
      validation_snapshot: {
        ...(existing.validation_snapshot ?? {}),
        isReady: readiness.isReady && reviewBlockers.length === 0,
        issues: readiness.issues,
        candidateMeteringPointId: readiness.candidateMeteringPointId,
        latestPowerOfAttorneyId: readiness.latestPowerOfAttorneyId,
        businessBlockers: reviewBlockers,
        currentSupplierInformation,
        ...(withdrawalEvidence ? { supplyStartWithdrawalHold: withdrawalEvidence } : {}),
        currentSupplier: {
          id: site.current_supplier_id ?? null,
          name: site.current_supplier_name ?? null,
          orgNumber: site.current_supplier_org_number ?? null,
          edielId: site.current_supplier_ediel_id ?? null,
          unknown: Boolean(site.current_supplier_unknown),
          contractStatus: site.current_supplier_contract_status ?? null,
          contractEndDate: site.current_supplier_contract_end_date ?? null,
          noticePeriod: site.current_supplier_notice_period ?? null,
          terminationFee: site.current_supplier_termination_fee ?? null,
          responseStatus: site.current_supplier_response_status ?? null,
        },
        reconciledAt: new Date().toISOString(),
      },
      metadata: nextMetadata,
      updated_at: new Date().toISOString(),
    }

    if (shouldBlockForBusinessReview && !unrelatedLifecycleBlock) {
      updatePayload.lifecycle_blocked = true
      updatePayload.lifecycle_block_source = reviewBlockers[0]?.code ?? null
      updatePayload.paused_at = existing.paused_at ?? new Date().toISOString()
      updatePayload.paused_by = input.actorUserId ?? existing.paused_by ?? null
      updatePayload.pause_reason = reviewBlockers[0]?.message ?? 'Komplettering krävs före leverantörsbyte.'
    } else if (shouldClearManagedBusinessBlock) {
      updatePayload.lifecycle_blocked = false
      updatePayload.lifecycle_block_source = null
      updatePayload.paused_at = null
      updatePayload.paused_by = null
      updatePayload.pause_reason = null
    }

    const { data: updatedData, error: updateError } = await matchingExistingSwitchUpdate({
      companyId, customerId, siteId, existing, payload: updatePayload,
    }).select('*').maybeSingle()
    if (updateError) throw updateError
    if (!updatedData) throw new Error('supplier_switch_reconcile_changed')
    const updated = updatedData as SupplierSwitchRequestRow
    await emitCurrentSupplierInformationTask({
      companyId, customerId, siteId, meteringPointId: candidate.id, requestId: updated.id,
      actorUserId: input.actorUserId, source: input.source, notices: currentSupplierInformation,
      customerMessage: customerMessageUnlessGridexHold(site, reviewBlockers, updated), contractId: exactContractId,
    })

    if (withdrawalHold) {
      await emitCustomerOperationEvent({
        companyId,
        customerId,
        actorUserId: input.actorUserId ?? null,
        eventType: 'supplier_switch.start_held_for_withdrawal_period',
        title: 'Startdatum flyttat till efter ångerfristen',
        message: `Startdatumet ${withdrawalHold.previous} låg inom kundens ångerfrist och flyttades till ${withdrawalHold.next}. ${String(withdrawalHold.evidence.reason)}`,
        customerSiteId: siteId,
        meteringPointId: candidate.id,
        operationId: normalizeUuidOrNull(input.operationId, 'operation_id'),
        status: 'queued',
        severity: 'info',
        actionRequired: false,
        source: input.source,
        actionUrl: `/admin/customers/${customerId}?tab=supplier-switch`,
        payload: {
          supplier_switch_request_id: updated.id,
          previous_start_date: withdrawalHold.previous,
          start_date: withdrawalHold.next,
          supply_start_withdrawal_hold: withdrawalHold.evidence,
        },
        idempotencyKey: `supplier_switch.start_held_for_withdrawal_period:${companyId}:${updated.id}:${withdrawalHold.next}`,
      })
    }
    if (replacedExpiredStart) {
      await emitCustomerOperationEvent({
        companyId,
        customerId,
        actorUserId: input.actorUserId ?? null,
        eventType: 'supplier_switch.expired_start_replaced',
        title: 'Startdatum ändrat',
        message: `Sista dagen att skicka bytet med start ${replacedExpiredStart.previous} har passerat. Bytet använder nu startdatumet på anläggningen, ${updated.requested_start_date ?? replacedExpiredStart.next}.`,
        customerSiteId: siteId,
        meteringPointId: candidate.id,
        operationId: normalizeUuidOrNull(input.operationId, 'operation_id'),
        status: 'queued',
        severity: 'info',
        actionRequired: false,
        source: input.source,
        actionUrl: `/admin/customers/${customerId}?tab=supplier-switch`,
        payload: { supplier_switch_request_id: updated.id, previous_start_date: replacedExpiredStart.previous, start_date: updated.requested_start_date },
        idempotencyKey: `supplier_switch.expired_start_replaced:${companyId}:${updated.id}:${replacedExpiredStart.next}`,
      })
    }
    if (movedAfterOtherCustomer) {
      await emitCustomerOperationEvent({
        companyId,
        customerId,
        actorUserId: input.actorUserId ?? null,
        eventType: 'supplier_switch.start_moved_after_previous_customer',
        title: 'Startdatum flyttat till första lediga dag',
        message: `Anläggningen är ledig från ${movedAfterOtherCustomer.next}. Startdatumet flyttades dit från ${movedAfterOtherCustomer.previous}.`,
        customerSiteId: siteId,
        meteringPointId: candidate.id,
        operationId: normalizeUuidOrNull(input.operationId, 'operation_id'),
        status: 'queued',
        severity: 'info',
        actionRequired: false,
        source: input.source,
        actionUrl: `/admin/customers/${customerId}?tab=supplier-switch`,
        payload: { supplier_switch_request_id: updated.id, previous_start_date: movedAfterOtherCustomer.previous, start_date: movedAfterOtherCustomer.next },
        idempotencyKey: `supplier_switch.start_moved_after_previous_customer:${companyId}:${updated.id}:${movedAfterOtherCustomer.next}`,
      })
    }
    if (sentInsideWithdrawal) {
      await emitCustomerOperationEvent({
        companyId,
        customerId,
        actorUserId: input.actorUserId ?? null,
        eventType: 'supplier_switch.sent_start_inside_withdrawal_period',
        title: 'Skickat startdatum ligger inom ångerfristen',
        message: `${sentInsideWithdrawal.message} Bytet är redan skickat; kontrollera om det ska makuleras och skickas om med ett senare datum.`,
        customerSiteId: siteId,
        meteringPointId: candidate.id,
        operationId: normalizeUuidOrNull(input.operationId, 'operation_id'),
        status: 'in_progress',
        severity: 'warning',
        actionRequired: true,
        source: input.source,
        actionUrl: `/admin/customers/${customerId}?tab=supplier-switch`,
        payload: { supplier_switch_request_id: updated.id, supply_start_withdrawal_hold: sentInsideWithdrawal.evidence },
        idempotencyKey: `supplier_switch.sent_start_inside_withdrawal_period:${companyId}:${updated.id}`,
      })
    }

    if (shouldClearManagedBusinessBlock) {
      await emitCustomerOperationEvent({
        companyId,
        customerId,
        actorUserId: input.actorUserId ?? null,
        eventType: 'supplier_switch.unblocked',
        title: 'Leverantörsbyte återupptaget',
        message: 'Tidigare kompletteringsblockering är löst. Leverantörsbytet har lagts tillbaka i kön.',
        customerSiteId: siteId,
        meteringPointId: candidate.id,
        operationId: normalizeUuidOrNull(input.operationId, 'operation_id'),
        status: 'queued',
        severity: 'info',
        actionRequired: false,
        source: input.source,
        actionUrl: `/admin/customers/${customerId}?tab=supplier-switch`,
        payload: {
          supplier_switch_request_id: updated.id,
          resolved_block_source: lifecycleBlockSource,
          requested_start_date: updated.requested_start_date ?? plannedStart,
        },
        idempotencyKey: `supplier_switch.unblocked:${updated.id}:${lifecycleBlockSource ?? 'business_review'}`,
      })
    }

    return {
      ok: true,
      created: false,
      reusedExisting: true,
      request: updated,
      site,
      meteringPoint: candidate,
      readiness,
      requestedStartDate: updated.requested_start_date ?? plannedStart,
      blockers: effectiveBlockers,
    }
  }

  if (!automaticType.requestType) {
    return {
      ok: false, created: false, reusedExisting: false, request: null, site, meteringPoint: candidate, readiness, requestedStartDate,
      blockers: [automaticType.blocker],
    }
  }
  const requestType: SupplierSwitchRequestType = automaticType.requestType
  const request = await createSupplierSwitchRequest(supabaseService, {
    readiness,
    site,
    meteringPoint: candidate,
    requestType,
    requestedStartDate,
    companyId,
    contractId: exactContractId,
    automationOrigin: input.automationOrigin,
    automationKey: input.automationKey,
    externalReference: clean(input.externalReference) ?? clean(context.externalCustomerId),
    initialStatus: reviewBlockers.length > 0 ? 'manual_followup_required' : 'queued',
    businessBlockers: reviewBlockers,
    lifecycleBlocked: reviewBlockers.length > 0,
    lifecycleBlockSource: reviewBlockers[0]?.code ?? null,
    metadata: {
      ...contextMetadata({
        source: input.source,
        context,
        site,
        meteringPoint: candidate,
        requestedStartDate,
      }),
      supplier_switch_information: currentSupplierInformation,
      // Who ordered it, so that a hold can be checked against the same person. Empty when nobody in the staff did.
      ...(isSwitchPerson(input.actorUserId) ? { ordered_by: input.actorUserId } : {}),
    },
  })

  const operationId = normalizeUuidOrNull(input.operationId, 'operation_id')
  if (operationId) {
    const linked = await supabaseService
      .from('supplier_switch_requests')
      .update({ operation_id: operationId })
      .eq('id', request.id)
      .eq('company_id', companyId)
    if (linked.error && !missingSchema(linked.error)) {
      console.warn('[supplier-switch-orchestration] operation link skipped', linked.error)
    }
  }

  await emitCustomerOperationEvent({
    companyId,
    customerId,
    actorUserId: input.actorUserId ?? null,
    eventType: 'supplier_switch.request_created',
    title: 'Leverantörsbyte skapat',
    message: reviewBlockers.length > 0
      ? `Leverantörsbyte är skapat men väntar på komplettering: ${reviewBlockers.map((blocker) => blocker.message).join(', ')}.`
      : request.requested_start_date && request.requested_start_date !== requestedStartDate
        ? `Leverantörsbyte är skapat och planeras till ${request.requested_start_date}${requestedStartDate ? ` (önskat startdatum ${requestedStartDate})` : ''}.`
        : requestedStartDate
          ? `Leverantörsbyte är skapat och planeras utifrån önskat startdatum ${requestedStartDate}.`
          : 'Leverantörsbyte är skapat och planeras utifrån tidigast möjliga startdatum.',
    customerSiteId: siteId,
    meteringPointId: candidate.id,
    operationId,
    status: reviewBlockers.length > 0 ? 'needs_review' : 'queued',
    severity: reviewBlockers.length > 0 ? 'warning' : 'info',
    actionRequired: reviewBlockers.length > 0,
    source: input.source,
    actionUrl: `/admin/customers/${customerId}?tab=supplier-switch`,
    payload: {
      supplier_switch_request_id: request.id,
      blockers: reviewBlockers,
      automation_origin: input.automationOrigin,
      automation_key: input.automationKey,
      requested_start_date: request.requested_start_date ?? requestedStartDate,
      customer_requested_start_date: requestedStartDate,
      application_id: clean(context.applicationId),
      external_customer_id: clean(context.externalCustomerId),
      site_id: siteId,
      metering_point_id: candidate.id,
    },
    idempotencyKey: `supplier_switch.request_created:${request.id}`,
  })
  await emitCurrentSupplierInformationTask({
    companyId, customerId, siteId, meteringPointId: candidate.id, requestId: request.id,
    actorUserId: input.actorUserId, source: input.source, notices: currentSupplierInformation,
    customerMessage: customerMessageUnlessGridexHold(site, reviewBlockers, request), contractId: exactContractId,
  })

  return {
    ok: true,
    created: true,
    reusedExisting: false,
    request,
    site,
    meteringPoint: candidate,
    readiness,
    requestedStartDate: request.requested_start_date ?? requestedStartDate,
    blockers: reviewBlockers,
  }
}


/**
 * The switch request's own contract (contract_id / customer_contract_id, set
 * from canonical readiness), handed to the enqueue facility gate only when it
 * belongs to this company, customer and site. Otherwise the gate decides
 * without a contract, as before (samlad åtgärdsplan 2026-12-19, avsnitt 13
 * delspår 7).
 */
async function switchRequestContractId(input: {
  companyId: string
  customerId: string
  siteId: string
  request: SupplierSwitchRequestRow
}): Promise<string | null> {
  return siteBoundContractId({
    companyId: input.companyId,
    customerId: input.customerId,
    siteId: input.siteId,
    contractId: payloadContractId(input.request),
  })
}

export type ReconcileSupplierSwitchAfterCustomerDataChangeInput = {
  companyId: string
  customerId: string
  siteId: string
  meteringPointId?: string | null
  actorUserId?: string | null
  operationId?: string | null
  source: string
}

/**
 * Re-evaluates supplier-switch readiness after site, metering, POA or supplier
 * data changes. It resumes an open durable request, or creates the first
 * request once earlier creation blockers have been resolved.
 */
export async function reconcileSupplierSwitchAfterCustomerDataChange(
  input: ReconcileSupplierSwitchAfterCustomerDataChangeInput,
): Promise<SupplierSwitchOrchestrationResult> {
  const companyId = requireUuid(input.companyId, 'company_id')
  const customerId = requireUuid(input.customerId, 'customer_id')
  const siteId = requireUuid(input.siteId, 'customer_site_id')
  const existing = await findOpenSupplierSwitchRequestForSite(supabaseService, { companyId, customerId, siteId })

  const ensured = await ensureSupplierSwitchRequestForReadySite({
    companyId,
    customerId,
    siteId,
    meteringPointId: input.meteringPointId ?? existing?.metering_point_id ?? null,
    actorUserId: input.actorUserId ?? null,
    operationId: input.operationId ?? null,
    automationOrigin: 'customer_data_change_reconcile',
    automationKey: existing?.automation_key ?? `customer_site_${siteId}_supplier_switch`,
    source: input.source,
    requestedStartDate: existing?.requested_start_date ?? null,
    externalReference: existing?.external_reference ?? null,
    context: {
      requestedStartDate: existing?.requested_start_date ?? null,
      applicationId: clean(existing?.metadata?.application_id),
      externalCustomerId: clean(existing?.metadata?.external_customer_id),
      contractId: clean(existing?.metadata?.contract_id),
      powerOfAttorneyId: clean(existing?.metadata?.power_of_attorney_id),
    },
  })

  if (!ensured.ok || !ensured.request) return blockedResult(ensured.blockers)
  if (ensured.blockers.length > 0) {
    return {
      ok: true,
      created: ensured.created,
      reusedExisting: ensured.reusedExisting,
      supplierSwitchRequestId: ensured.request.id,
      jobId: null,
      jobDuplicate: false,
      requestedStartDate: ensured.requestedStartDate,
      blockers: ensured.blockers,
      blockedBeforeDispatch: true,
    }
  }

  const contractId = await switchRequestContractId({ companyId, customerId, siteId, request: ensured.request })
  const job = await enqueueSupplierSwitchAutomation({
    companyId,
    customerId,
    siteId,
    meteringPointId: ensured.meteringPoint?.id ?? input.meteringPointId ?? existing?.metering_point_id ?? null,
    actorUserId: input.actorUserId ?? null,
    operationId: input.operationId ?? null,
    source: input.source,
    payloadContext: {
      supplier_switch_request_id: ensured.request.id,
      ...(contractId ? { contract_id: contractId } : {}),
      customer_id: customerId,
      customer_site_id: siteId,
      site_id: siteId,
      metering_point_id: ensured.meteringPoint?.id ?? existing?.metering_point_id ?? null,
      requested_start_date: ensured.requestedStartDate,
      grid_owner_id: ensured.meteringPoint?.grid_owner_id ?? ensured.site?.grid_owner_id ?? null,
      grid_area_code: ensured.site?.grid_area_code ?? null,
      price_area_code: ensured.meteringPoint?.price_area_code ?? ensured.site?.price_area_code ?? null,
      source: input.source,
      idempotency_context: `supplier_switch_reconcile:${ensured.request.id}`,
    },
  })

  return {
    ok: true,
    created: ensured.created,
    reusedExisting: ensured.reusedExisting,
    supplierSwitchRequestId: ensured.request.id,
    jobId: job.id,
    jobDuplicate: Boolean(job.duplicate),
    requestedStartDate: ensured.requestedStartDate,
    blockers: [],
  }
}

export type EnsureSupplierSwitchForReadyCustomerInput = {
  companyId: string
  customerId: string
  siteId: string
  meteringPointId?: string | null
  actorUserId?: string | null
  operationId?: string | null
  applicationId: string
  source?: string | null
  requestedStartDate?: string | null
  externalReference?: string | null
  context?: SupplierSwitchOrchestrationContext
}

/**
 * Full supplier switch orchestration for a customer that intake declared
 * ready for switch (website application status = ready_for_switch and
 * can_start_switch = true, or missing-facility completion producing the same
 * readiness):
 *
 *  1. upsert supplier_switch_requests (customer appears in company_switch_queue_v),
 *  2. enqueue the canonical start_supplier_switch customer_operation_job which
 *     resolves route/preflight and prepares outbound/EDIEL or blocks with an
 *     exact blocker.
 *
 * NON-THROWING by design: website intake is already durably committed when
 * this runs, so orchestration failures must surface as blockers/warnings —
 * never as a failed application.
 */
export async function ensureSupplierSwitchForReadyCustomer(
  input: EnsureSupplierSwitchForReadyCustomerInput,
): Promise<SupplierSwitchOrchestrationResult> {
  try {
    const applicationId = requireUuid(input.applicationId, 'application_id')
    const source = clean(input.source) ?? 'website_customer_applications'
    const ensured = await ensureSupplierSwitchRequestForReadySite({
      companyId: input.companyId,
      customerId: input.customerId,
      siteId: input.siteId,
      meteringPointId: input.meteringPointId,
      actorUserId: input.actorUserId,
      operationId: input.operationId,
      automationOrigin: 'website_customer_application',
      automationKey: `website_application_${applicationId}_supplier_switch`,
      source,
      requestedStartDate: input.requestedStartDate,
      externalReference: input.externalReference,
      context: { ...(input.context ?? {}), applicationId },
    })

    if (ensured.ownSupply) return blockedResult(ensured.blockers)
    if (!ensured.ok || !ensured.request) {
      await emitCustomerOperationEvent({
        companyId: input.companyId,
        customerId: input.customerId,
        actorUserId: input.actorUserId ?? null,
        eventType: 'supplier_switch.blocked',
        title: 'Leverantörsbyte kunde inte skapas automatiskt',
        message: `Komplettera först: ${ensured.blockers.map((blocker) => blocker.message).join(', ') || 'uppgifter för leverantörsbyte'}`,
        customerSiteId: input.siteId,
        meteringPointId: ensured.meteringPoint?.id ?? null,
        operationId: normalizeUuidOrNull(input.operationId, 'operation_id'),
        status: 'needs_review',
        severity: 'warning',
        actionRequired: true,
        source,
        actionUrl: `/admin/customers/${input.customerId}?tab=supplier-switch`,
        payload: {
          application_id: input.applicationId,
          blockers: ensured.blockers,
          site_id: input.siteId,
        },
        idempotencyKey: `supplier_switch.orchestration_blocked:${input.applicationId}:${ensured.blockers[0]?.code ?? 'unknown'}`,
      })
      return blockedResult(ensured.blockers)
    }

    if (ensured.blockers.length > 0) {
      await emitCustomerOperationEvent({
        companyId: input.companyId,
        customerId: input.customerId,
        actorUserId: input.actorUserId ?? null,
        eventType: 'supplier_switch.blocked',
        title: 'Leverantörsbyte väntar på komplettering',
        message: `Komplettera först: ${ensured.blockers.map((blocker) => blocker.message).join(', ')}`,
        customerSiteId: input.siteId,
        meteringPointId: ensured.meteringPoint?.id ?? input.meteringPointId ?? null,
        operationId: normalizeUuidOrNull(input.operationId, 'operation_id'),
        status: 'needs_review',
        severity: 'warning',
        actionRequired: true,
        source,
        actionUrl: `/admin/customers/${input.customerId}?tab=supplier-switch`,
        payload: {
          application_id: input.applicationId,
          supplier_switch_request_id: ensured.request.id,
          blockers: ensured.blockers,
          site_id: input.siteId,
        },
        idempotencyKey: `supplier_switch.blocked:${ensured.request.id}:${ensured.blockers[0]?.code ?? 'unknown'}`,
      })

      return {
        ok: true,
        created: ensured.created,
        reusedExisting: ensured.reusedExisting,
        supplierSwitchRequestId: ensured.request.id,
        jobId: null,
        jobDuplicate: false,
        requestedStartDate: ensured.requestedStartDate,
        blockers: ensured.blockers,
        blockedBeforeDispatch: true,
      }
    }

    const context = input.context ?? {}
    // The application context's contract stays as before; without one, the
    // switch request's own contract counts once it is bound to this site.
    const contractId = clean(context.contractId)
      ?? await switchRequestContractId({ companyId: input.companyId, customerId: input.customerId, siteId: input.siteId, request: ensured.request })
    const job = await enqueueSupplierSwitchAutomation({
      companyId: input.companyId,
      customerId: input.customerId,
      siteId: input.siteId,
      meteringPointId: ensured.meteringPoint?.id ?? input.meteringPointId ?? null,
      actorUserId: input.actorUserId ?? null,
      operationId: input.operationId ?? null,
      source,
      payloadContext: {
        application_id: input.applicationId,
        supplier_switch_request_id: ensured.request.id,
        customer_id: input.customerId,
        customer_site_id: input.siteId,
        site_id: input.siteId,
        metering_point_id: ensured.meteringPoint?.id ?? null,
        contract_id: contractId,
        requested_start_date: ensured.requestedStartDate,
        grid_owner_id: clean(context.gridOwnerId) ?? clean(ensured.site?.grid_owner_id),
        grid_area_code: clean(context.gridAreaCode) ?? clean(ensured.site?.grid_area_code),
        price_area_code: clean(context.priceAreaCode) ?? clean(ensured.site?.price_area_code),
        source,
        idempotency_context: `${input.applicationId}:${ensured.request.id}`,
      },
    })

    return {
      ok: true,
      created: ensured.created,
      reusedExisting: ensured.reusedExisting,
      supplierSwitchRequestId: ensured.request.id,
      jobId: job.id,
      jobDuplicate: Boolean(job.duplicate),
      requestedStartDate: ensured.requestedStartDate,
      blockers: [],
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Leverantörsbytesautomationen kunde inte startas.'
    console.error('[supplier-switch-orchestration] failed', { applicationId: input.applicationId, error })
    return blockedResult([{ code: 'supplier_switch_orchestration_failed', message }])
  }
}
