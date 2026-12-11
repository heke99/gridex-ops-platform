import { supabaseService } from '@/lib/supabase/service'
import { prodatMessageTypeToken } from '@/lib/ediel/prodat/registry'
import { createEdielMessage } from '@/lib/ediel/db'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { buildEdifactEnvelope } from '@/lib/ediel/messages'
import { deriveEdielAckDefaults } from '@/lib/ediel/core/ackPolicy'
import { renderProdat26A } from '@/lib/ediel/prodat/engine'
import type { ProdatLegacyAdapterContext } from '@/lib/ediel/prodat/types'
import type { CustomerCaseRow, WithdrawalScenario } from './types'
import { addCalendarDays, stockholmDateForInstant, stockholmDayEndUtc, stockholmLocalToUtc } from '@/lib/time/stockholm'
import { withdrawalLastDay } from '@/lib/time/withdrawalDeadline'
import {
  createLifecycleDecisionFromCase,
  pauseOpenSupplierSwitchesForLifecycleBlock,
  switchLifecycleBlockFromCase,
} from '@/lib/operations/switchLifecycleBlocks'

export type WithdrawalAssessmentInput = {
  caseType: string
  agreementCreatedAt?: string | null
  agreementChannel?: string | null
  isDistanceAgreement?: boolean | null
  withdrawalInformationSentAt?: string | null
  withdrawalRequestedAt?: string | null
  deliveryStartAt?: string | null
  prodatSentAt?: string | null
  /** Undertypen på det Z03 som återtas: L (leverantörsbyte) eller LK (inflyttning). */
  switchSubtype?: 'L' | 'LK' | null
  now?: Date
}

export type WithdrawalAssessment = {
  isWithdrawal: boolean
  withdrawalDeadlineAt: string | null
  withdrawalPossible: boolean
  switchCanBeStopped: boolean
  cancellationRequired: boolean
  cancellationStatus: 'not_required' | 'draft_required' | 'not_possible' | 'manual_review'
  scenario: WithdrawalScenario
  nextAction: string | null
  billingBlocked: boolean
  billingManualReview: boolean
  breakFeeFlagged: boolean
}


/**
 * Ångerfristen löper till och med slutet av den fjortonde svenska kalenderdagen
 * efter startdagen, flyttad till nästa vardag enligt lag (1930:173) – samma
 * kunddag som withdrawalLastDay visar. Databasens signeringsfunktioner sparar
 * i stället customer_contracts.withdrawal_deadline_at = accepted_at plus fjorton dygn
 * (UTC). Den tidpunkten följer en annan regel och kan, när fristen korsar
 * sommar-/vintertidsomställning, infalla på en annan svensk kalenderdag.
 */
function stockholmWithdrawalDeadline(start: Date): Date {
  // Same last day as the notification shows, including the move to the next
  // weekday under lag (1930:173); the period ends at the end of that day.
  const lastDay = withdrawalLastDay({ acceptedAt: start })
  if (!lastDay) throw new Error('withdrawal_deadline_start_invalid')
  return stockholmDayEndUtc(lastDay)
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export function isDistanceChannel(channel: string | null | undefined) {
  return ['phone', 'web', 'email', 'sms', 'distance', 'external_sales'].includes(String(channel ?? '').trim())
}


type DynamicRow = Record<string, unknown>

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function asNumberOrString(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return asString(value)
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    const stringValue = asNumberOrString(value)
    if (stringValue) return stringValue
  }
  return null
}

function compactReference(value: string | null | undefined, fallback: string): string {
  const raw = (value && value.trim() ? value : fallback).replace(/[^A-Za-z0-9_.\/-]/g, '')
  return raw.slice(0, 35) || fallback.slice(0, 35)
}

async function maybeSelectById(table: string, id: string | null | undefined, companyId: string): Promise<DynamicRow | null> {
  if (!id) return null
  const { data, error } = await supabaseService
    .from(table)
    .select('*')
    .eq('id', id)
    .eq('company_id', companyId)
    .maybeSingle()

  if (error && !['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) throw error
  return (data as DynamicRow | null) ?? null
}

async function findSourceSwitchMessage(caseRow: CustomerCaseRow): Promise<EdielMessageRow | null> {
  if (caseRow.outbound_request_id) {
    const { data, error } = await supabaseService
      .from('ediel_messages')
      .select('*')
      .eq('company_id', caseRow.company_id)
      .eq('outbound_request_id', caseRow.outbound_request_id)
      .eq('direction', 'outbound')
      .eq('message_family', 'PRODAT')
      .eq('message_code', 'Z03')
      .neq('process_type', 'supplier_switch_cancellation')
      .order('message_sent_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (error && !['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) throw error
    if (data) return data as EdielMessageRow
  }

  if (!caseRow.supplier_switch_request_id) return null

  const { data, error } = await supabaseService
    .from('ediel_messages')
    .select('*')
    .eq('company_id', caseRow.company_id)
    .eq('switch_request_id', caseRow.supplier_switch_request_id)
    .eq('direction', 'outbound')
    .eq('message_family', 'PRODAT')
    .eq('message_code', 'Z03')
    .neq('process_type', 'supplier_switch_cancellation')
    .order('message_sent_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error && !['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) throw error
  return (data as EdielMessageRow | null) ?? null
}

function buildCustomerDisplayName(customer: DynamicRow | null, sourcePayload: Record<string, unknown>): string {
  return firstString(
    sourcePayload.customerName,
    customer?.full_name,
    [customer?.first_name, customer?.last_name].filter(Boolean).join(' '),
    customer?.company_name,
    customer?.name
  ) ?? 'Kund'
}

function buildCancellationProdatPayload(params: {
  acknowledgementRequest: boolean
  caseRow: CustomerCaseRow
  sourceMessage: EdielMessageRow
  customer: DynamicRow | null
  site: DynamicRow | null
  meteringPoint: DynamicRow | null
  switchRequest: DynamicRow | null
}) {
  const sourcePayload = asRecord(params.sourceMessage.parsed_payload)
  const senderEdielId = firstString(params.sourceMessage.sender_ediel_id, sourcePayload.senderEdielId)
  const receiverEdielId = firstString(params.sourceMessage.receiver_ediel_id, sourcePayload.receiverEdielId, sourcePayload.gridOwnerEdielId)

  if (!senderEdielId || !receiverEdielId) {
    return {
      rawPayload: null,
      context: null,
      validationReport: {
        status: 'manual_review_required',
        reason: 'Ursprungligt Z03 saknar Ediel-avsändare eller mottagare. Annullering kräver manuell route-kontroll.',
      },
    }
  }

  const cancellationReference = compactReference(
    params.caseRow.cancellation_reference,
    `C${params.caseRow.id.replace(/-/g, '').slice(0, 18)}`
  )
  const originalTransactionReference = firstString(
    params.sourceMessage.transaction_reference,
    sourcePayload.transactionReference,
    sourcePayload.edielReference,
    sourcePayload.switchRequestId,
    params.caseRow.supplier_switch_request_id
  )
  const transactionReference = compactReference(originalTransactionReference, cancellationReference)
  const meterPointId = firstString(
    params.meteringPoint?.meter_point_id,
    params.meteringPoint?.metering_point_id,
    params.site?.facility_id,
    sourcePayload.meterPointId,
    sourcePayload.facilityId
  ) ?? 'UNKNOWN'

  const context: ProdatLegacyAdapterContext = {
    code: 'Z03',
    bgmReference: cancellationReference,
    transactionReference,
    senderEdielId,
    receiverEdielId,
    customerName: buildCustomerDisplayName(params.customer, sourcePayload),
    customerId: firstString(
      sourcePayload.customerId,
      params.customer?.customer_number,
      params.customer?.personal_identity_number,
      params.customer?.organization_number,
      params.customer?.org_number
    ),
    customerIdCodeListQualifier: firstString(sourcePayload.customerIdCodeListQualifier),
    meterPointId,
    gridAreaId: firstString(params.site?.grid_area_code, params.meteringPoint?.grid_area_code, sourcePayload.gridAreaId, sourcePayload.netArea),
    startDate: firstString(params.switchRequest?.requested_start_date, sourcePayload.requestedStartDate, params.caseRow.delivery_start_at),
    customerAddress: firstString(params.customer?.address_line1, params.customer?.street_address, sourcePayload.customerAddress),
    customerCity: firstString(params.customer?.city, sourcePayload.customerCity),
    customerPostalCode: firstString(params.customer?.postal_code, sourcePayload.customerPostalCode),
    customerCountry: firstString(params.customer?.country_code, sourcePayload.customerCountry) ?? 'SE',
    siteAddress: firstString(params.site?.address_line1, params.site?.street_address, sourcePayload.siteAddress),
    siteCity: firstString(params.site?.city, sourcePayload.siteCity),
    sitePostalCode: firstString(params.site?.postal_code, sourcePayload.sitePostalCode),
    siteCountry: firstString(params.site?.country_code, sourcePayload.siteCountry) ?? 'SE',
    reasonForTransaction: 'Z24',
    meteringMethod: firstString(params.meteringPoint?.metering_method, params.site?.metering_method, sourcePayload.meteringMethod),
    powerOfAttorneyReference: firstString(sourcePayload.powerOfAttorneyReference, params.switchRequest?.power_of_attorney_id, params.switchRequest?.authorization_document_id),
    balanceResponsibleId: firstString(sourcePayload.balanceResponsibleId),
  }

  const rendered = renderProdat26A({ context })
  const envelope = buildEdifactEnvelope({
    acknowledgementRequest: params.acknowledgementRequest,
    senderEdielId,
    senderSubAddress: params.sourceMessage.sender_sub_address,
    receiverEdielId,
    receiverSubAddress: params.sourceMessage.receiver_sub_address,
    applicationReference: params.sourceMessage.application_reference ?? '23-DDQ-PRODAT',
    testFlag: params.sourceMessage.test_flag === 0 ? 0 : 1,
    // Versionen som gäller när meddelandet sänds (T 24.A r7 §1.4), vald av den kanoniska renderaren ur registret.
    messageTypeToken: prodatMessageTypeToken(rendered.diagnostics.selectedVersion),
    segments: rendered.segments,
  })

  return {
    rawPayload: envelope.raw,
    context,
    validationReport: {
      status: rendered.issues.some((issue) => issue.severity === 'error') ? 'warning' : 'ok',
      cancellation: true,
      prodatFunction: 'Z03',
      reasonForTransaction: 'Z24',
      originalEdielMessageId: params.sourceMessage.id,
      originalTransactionReference,
      issues: rendered.issues,
      diagnostics: rendered.diagnostics,
      ruleBasis: 'PRODAT Z03C annullering enligt C/Z24 och koppling till ursprungligt ärende.',
    },
  }
}

export function assessWithdrawal(input: WithdrawalAssessmentInput): WithdrawalAssessment {
  const now = input.now ?? new Date()
  const isWithdrawal = input.caseType === 'withdrawal'
  const agreementDate = parseDate(input.agreementCreatedAt)
  const informationSentAt = parseDate(input.withdrawalInformationSentAt)
  // Information som skickats före avtalet kan inte korta fristen; senare information förlänger den.
  const infoDate = informationSentAt && agreementDate
    ? new Date(Math.max(informationSentAt.getTime(), agreementDate.getTime()))
    : informationSentAt ?? agreementDate
  const requestedAt = parseDate(input.withdrawalRequestedAt) ?? now
  const deliveryStart = parseDate(input.deliveryStartAt)
  const prodatSentAt = parseDate(input.prodatSentAt)
  const distanceAgreement = Boolean(input.isDistanceAgreement) || isDistanceChannel(input.agreementChannel)
  const deadline = isWithdrawal && distanceAgreement && infoDate ? stockholmWithdrawalDeadline(infoDate) : null
  const withdrawalPossible = Boolean(isWithdrawal && distanceAgreement && deadline && requestedAt.getTime() <= deadline.getTime())
  // G2-Z03C-SPARR: återtaget (Z03C) skickas omedelbart; fristen (startdagen minus 4 för
  // Z03L, startdagen för Z03LK) gäller så långt som möjligt (TF-05, V22-C-09). Bytet kan
  // stoppas så länge återtaget kan verka: Z03L före leveransstart, Z03LK till och med
  // startdagen (Stockholm).
  const switchStopLimit = deliveryStart
    ? input.switchSubtype === 'LK'
      ? (() => {
          const [year, month, day] = addCalendarDays(stockholmDateForInstant(deliveryStart), 1).split('-').map(Number)
          return new Date(stockholmLocalToUtc({ year, month, day }).getTime() - 1)
        })()
      : new Date(deliveryStart.getTime() - 1)
    : null
  const switchCanBeStopped = Boolean(!deliveryStart || (switchStopLimit && now.getTime() <= switchStopLimit.getTime()))

  if (!isWithdrawal) {
    return {
      isWithdrawal,
      withdrawalDeadlineAt: deadline?.toISOString() ?? null,
      withdrawalPossible: false,
      switchCanBeStopped: false,
      cancellationRequired: false,
      cancellationStatus: 'not_required',
      scenario: 'not_withdrawal',
      nextAction: 'Följ upp ärendet och dokumentera beslut innan operativa flöden fortsätter.',
      billingBlocked: true,
      billingManualReview: true,
      breakFeeFlagged: false,
    }
  }

  if (!prodatSentAt) {
    return {
      isWithdrawal,
      withdrawalDeadlineAt: deadline?.toISOString() ?? null,
      withdrawalPossible,
      switchCanBeStopped: true,
      cancellationRequired: false,
      cancellationStatus: 'not_required',
      scenario: 'before_prodat_sent',
      nextAction: 'Stoppa onboarding, Ediel-utskick, mätvärdesbegäran och faktureringsstart. Behåll historiken på kundkortet.',
      billingBlocked: true,
      billingManualReview: false,
      breakFeeFlagged: false,
    }
  }

  if (switchCanBeStopped && withdrawalPossible) {
    return {
      isWithdrawal,
      withdrawalDeadlineAt: deadline?.toISOString() ?? null,
      withdrawalPossible,
      switchCanBeStopped,
      cancellationRequired: true,
      cancellationStatus: 'draft_required',
      scenario: 'after_prodat_before_start',
      nextAction: 'Skapa annullering kopplad till originalärendet och invänta CONTRL/APERAK innan fakturering släpps.',
      billingBlocked: true,
      billingManualReview: true,
      breakFeeFlagged: false,
    }
  }

  return {
    isWithdrawal,
    withdrawalDeadlineAt: deadline?.toISOString() ?? null,
    withdrawalPossible,
    switchCanBeStopped,
    cancellationRequired: false,
    cancellationStatus: 'not_possible',
    scenario: 'cannot_stop_switch',
    nextAction: 'Återkallelse kan inte stoppa bytet automatiskt. Skapa manuell uppföljning och bedöm brytkostnad/fakturering.',
    billingBlocked: true,
    billingManualReview: true,
    breakFeeFlagged: true,
  }
}

type StopFilter = { column: string; value: string | string[] | null; op?: 'eq' | 'in' | 'is' }

async function updateTableSafely(
  table: string,
  patch: Record<string, unknown>,
  filters: StopFilter[]
) {
  let query = supabaseService.from(table).update(patch)
  for (const filter of filters) {
    query = filter.op === 'in' && Array.isArray(filter.value)
      ? query.in(filter.column, filter.value)
      : filter.op === 'is'
        ? query.is(filter.column, null)
        : query.eq(filter.column, String(filter.value))
  }
  const { error } = await query
  // Every caller is a mandatory stop: an unknown table/column or a rejected value must
  // surface instead of silently leaving the register running (OPS-1711-44 variant).
  if (error) {
    throw Object.assign(new Error(`customer_case_stop_failed:${table}:${error.code ?? 'unknown'}: ${error.message ?? ''}`), { cause: error })
  }
}

type StopRegister = {
  table: 'customer_info_requests' | 'metering_permissions' | 'outbound_requests' | 'partner_exports' | 'billing_underlays'
  /** Each filter set is one update; several sets cover current and legacy reference columns. */
  filterSets: StopFilter[][]
  skipped: string | null
}

export type CustomerCaseStopPlan = {
  scope: 'customer' | 'contract'
  contractId: string | null
  registers: StopRegister[]
}

/**
 * Derives every local stop from the case's verified scope (OPS-1711-44). A case without a
 * contract keeps the customer-wide stops. A contract case narrows each register to the
 * contract (underlays) or to its site/metering point; when neither is known the site-scoped
 * registers are skipped and reported instead of being broadened to the whole customer.
 */
export function planCustomerCaseOperationalStops(caseRow: CustomerCaseRow): CustomerCaseStopPlan {
  const base: StopFilter[] = [
    { column: 'company_id', value: caseRow.company_id },
    { column: 'customer_id', value: caseRow.customer_id },
  ]
  const outboundOpen: StopFilter = { column: 'status', op: 'in', value: ['draft', 'pending', 'queued', 'prepared', 'ready_to_send'] }
  const exportOpen: StopFilter = { column: 'status', op: 'in', value: ['draft', 'pending', 'queued', 'prepared', 'ready'] }
  const contractId = caseRow.customer_contract_id
  if (!contractId) {
    return { scope: 'customer', contractId: null, registers: [
      { table: 'customer_info_requests', filterSets: [base], skipped: null },
      { table: 'metering_permissions', filterSets: [base], skipped: null },
      { table: 'outbound_requests', filterSets: [[...base, outboundOpen]], skipped: null },
      { table: 'partner_exports', filterSets: [[...base, exportOpen]], skipped: null },
      { table: 'billing_underlays', filterSets: [base], skipped: null },
    ] }
  }
  const site = caseRow.site_id
  const meter = caseRow.metering_point_id
  const missing = 'Avtalets anläggning och mätpunkt saknas; registret stoppas inte kundbrett utan kräver manuell kontroll.'
  const bySite = (columns: string[], extra: StopFilter[] = []) =>
    site ? columns.map(column => [...base, { column, value: site }, ...extra]) : []
  const byMeterOrSite = (siteColumns: string[], extra: StopFilter[] = []) =>
    meter ? [[...base, { column: 'metering_point_id', value: meter }, ...extra]] : bySite(siteColumns, extra)
  const register = (table: StopRegister['table'], filterSets: StopFilter[][]): StopRegister =>
    ({ table, filterSets, skipped: filterSets.length ? null : missing })
  return { scope: 'contract', contractId, registers: [
    register('customer_info_requests', bySite(['site_id'])),
    register('metering_permissions', byMeterOrSite(['site_id', 'customer_site_id'])),
    register('outbound_requests', byMeterOrSite(['site_id', 'customer_site_id'], [outboundOpen])),
    register('partner_exports', byMeterOrSite(['site_id'], [exportOpen])),
    register('billing_underlays', [
      [...base, { column: 'customer_contract_id', value: contractId }],
      [...base, { column: 'contract_id', value: contractId }, { column: 'customer_contract_id', op: 'is', value: null }],
    ]),
  ] }
}

/** Read-only dry run of the stops: which registers, how many rows, and what is skipped. */
export async function previewCustomerCaseOperationalStops(caseRow: CustomerCaseRow) {
  const plan = planCustomerCaseOperationalStops(caseRow)
  const registers = []
  // query-loop-budget: five fixed registers, at most two filter sets each
  for (const item of plan.registers) {
    let affected = 0
    for (const filters of item.filterSets) {
      let query = supabaseService.from(item.table).select('id', { count: 'exact', head: true })
      for (const filter of filters) {
        query = filter.op === 'in' && Array.isArray(filter.value)
          ? query.in(filter.column, filter.value)
          : filter.op === 'is'
            ? query.is(filter.column, null)
            : query.eq(filter.column, String(filter.value))
      }
      const { count, error } = await query
      if (error) throw error
      affected += count ?? 0
    }
    registers.push({ table: item.table, filterSets: item.filterSets.length, affected, skipped: item.skipped })
  }
  return { scope: plan.scope, contractId: plan.contractId, registers }
}

const STOP_PATCH: Record<StopRegister['table'], (caseRow: CustomerCaseRow, actorUserId: string | null, now: string) => Record<string, unknown>> = {
  customer_info_requests: (caseRow, actorUserId, now) => ({
    status: 'cancelled', blocker_reason: `Stoppat av kundärende ${caseRow.id}: ${caseRow.title}`, updated_by: actorUserId, updated_at: now,
  }),
  metering_permissions: (caseRow, actorUserId, now) => ({
    status: 'cancelled', last_blocker: `Stoppat av kundärende ${caseRow.id}: ${caseRow.title}`, updated_by: actorUserId, updated_at: now,
  }),
  outbound_requests: (caseRow, actorUserId, now) => ({
    status: 'cancelled', failure_reason: `Stoppat av kundärende ${caseRow.id}: ${caseRow.title}`, customer_case_id: caseRow.id,
    updated_by: actorUserId, updated_at: now,
  }),
  partner_exports: (caseRow, actorUserId, now) => ({
    status: 'cancelled', failure_reason: `Stoppat av kundärende ${caseRow.id}: ${caseRow.title}`, customer_case_id: caseRow.id,
    updated_by: actorUserId, updated_at: now,
  }),
  billing_underlays: (caseRow, actorUserId, now) => ({
    readiness_status: 'blocked', failure_reason: `Manuell kontroll krävs på grund av kundärende ${caseRow.id}.`,
    billing_blocked_by_case_id: caseRow.id, updated_by: actorUserId, updated_at: now,
  }),
}

export async function applyCustomerCaseOperationalStops(caseRow: CustomerCaseRow, actorUserId: string | null) {
  const now = new Date().toISOString()
  const plan = planCustomerCaseOperationalStops(caseRow)

  await Promise.all(plan.registers.flatMap(item =>
    item.filterSets.map(filters => updateTableSafely(item.table, STOP_PATCH[item.table](caseRow, actorUserId, now), filters))))

  if (caseRow.customer_contract_id) {
    await updateTableSafely(
      'customer_contracts',
      {
        // The contract status is owned by the lifecycle decision (gridex_register_customer_lifecycle_decision_v1);
        // 'cancelled_by_customer'/'manual_review' are not allowed by customer_contracts_status_check.
        billing_blocked_by_case_id: caseRow.id,
        updated_by: actorUserId,
        updated_at: now,
      },
      [
        { column: 'id', value: caseRow.customer_contract_id },
        { column: 'company_id', value: caseRow.company_id },
      ]
    )
  }

  const lifecycleDecisionId = await createLifecycleDecisionFromCase(
    supabaseService,
    caseRow,
    actorUserId
  )
  const lifecycleBlock = switchLifecycleBlockFromCase(caseRow)
  if (lifecycleBlock) {
    const pausedSwitches = await pauseOpenSupplierSwitchesForLifecycleBlock(
      supabaseService,
      {
        block: lifecycleDecisionId
          ? {
              ...lifecycleBlock,
              source: 'customer_lifecycle_decision',
              id: lifecycleDecisionId,
            }
          : lifecycleBlock,
        actorUserId,
        customerCaseId: caseRow.id,
      }
    )

    if (pausedSwitches.paused > 0) {
      await supabaseService.from('customer_case_events').insert({
        company_id: caseRow.company_id,
        customer_case_id: caseRow.id,
        customer_id: caseRow.customer_id,
        event_type: 'supplier_switches_paused',
        event_status: 'warning',
        message: `${pausedSwitches.paused} leverantörsbyte stoppades eller pausades av ärendet.`,
        payload: {
          requestIds: pausedSwitches.requestIds,
          lifecycleDecisionId,
        },
        created_by: actorUserId,
      })
    }
  }

  return {
    scope: plan.scope,
    contractId: plan.contractId,
    skippedRegisters: plan.registers.filter(item => item.skipped).map(item => item.table),
  }
}

export async function createCancellationDraftForCase(caseRow: CustomerCaseRow, actorUserId: string | null) {
  if (!caseRow.cancellation_required || caseRow.cancellation_ediel_message_id) return null

  const sourceMessage = await findSourceSwitchMessage(caseRow)
  const [customer, site, meteringPoint, switchRequest] = await Promise.all([
    maybeSelectById('customers', caseRow.customer_id, caseRow.company_id),
    maybeSelectById('customer_sites', caseRow.site_id, caseRow.company_id),
    maybeSelectById('metering_points', caseRow.metering_point_id, caseRow.company_id),
    maybeSelectById('supplier_switch_requests', caseRow.supplier_switch_request_id, caseRow.company_id),
  ])

  const ack = deriveEdielAckDefaults({ family: 'PRODAT', code: 'Z03' })
  const cancellation = sourceMessage
    ? buildCancellationProdatPayload({ caseRow, sourceMessage, customer, site, meteringPoint, switchRequest, acknowledgementRequest: ack.requiresContrl })
    : {
        rawPayload: null,
        context: null,
        validationReport: {
          status: 'manual_review_required',
          reason: 'Ursprungligt PRODAT Z03 kunde inte hittas. Annullering kan inte skickas automatiskt innan originalärendet är identifierat.',
        },
      }

  const message = await createEdielMessage({
    companyId: caseRow.company_id,
    direction: 'outbound',
    messageStandard: 'edifact',
    messageFamily: 'PRODAT',
    messageCode: 'Z03',
    messageVersion: sourceMessage?.message_version ?? 'E2SE6A',
    processType: 'supplier_switch_cancellation',
    environment: sourceMessage?.environment === 'production' ? 'production' : 'test',
    testFlag: sourceMessage?.test_flag === 0 ? 0 : 1,
    status: cancellation.rawPayload ? 'prepared' : 'draft',
    transportType: sourceMessage?.transport_type ?? 'smtp',
    mailbox: sourceMessage?.mailbox ?? null,
    senderEdielId: sourceMessage?.sender_ediel_id ?? null,
    senderName: sourceMessage?.sender_name ?? null,
    senderSubAddress: sourceMessage?.sender_sub_address ?? null,
    receiverEdielId: sourceMessage?.receiver_ediel_id ?? null,
    receiverName: sourceMessage?.receiver_name ?? null,
    receiverSubAddress: sourceMessage?.receiver_sub_address ?? null,
    senderEmail: sourceMessage?.sender_email ?? null,
    receiverEmail: sourceMessage?.receiver_email ?? null,
    subject: sourceMessage?.subject ? `Annullering ${sourceMessage.subject}` : 'PRODAT Z03C annullering',
    fileName: cancellation.rawPayload ? `PRODAT-Z03C-${caseRow.cancellation_reference ?? caseRow.id}.edi` : null,
    mimeType: cancellation.rawPayload ? 'application/EDIFACT' : null,
    customerId: caseRow.customer_id,
    siteId: caseRow.site_id,
    meteringPointId: caseRow.metering_point_id,
    switchRequestId: caseRow.supplier_switch_request_id,
    outboundRequestId: caseRow.outbound_request_id,
    externalReference: caseRow.cancellation_reference ?? `CANCEL-${caseRow.id.slice(0, 8).toUpperCase()}`,
    transactionReference: cancellation.context?.transactionReference ?? sourceMessage?.transaction_reference ?? null,
    applicationReference: sourceMessage?.application_reference ?? '23-DDQ-PRODAT',
    originalMessageId: sourceMessage?.external_reference ?? sourceMessage?.id ?? null,
    originalTransactionId: sourceMessage?.transaction_reference ?? null,
    originalMessageCode: sourceMessage?.message_code ?? 'Z03',
    relatedMessageId: sourceMessage?.id ?? null,
    correlationReference: caseRow.id,
    rawPayload: cancellation.rawPayload,
    parsedPayload: {
      caseId: caseRow.id,
      cancellation: true,
      prodatFunction: 'Z03',
      prodatSubtype: 'C',
      reasonForTransaction: 'Z24',
      reason: caseRow.reason_category,
      scenario: caseRow.withdrawal_scenario,
      originalEdielMessageId: sourceMessage?.id ?? null,
      originalExternalReference: sourceMessage?.external_reference ?? null,
      originalTransactionReference: sourceMessage?.transaction_reference ?? null,
      generatedEdifact: Boolean(cancellation.rawPayload),
    },
    validationReport: cancellation.validationReport,
    requiresContrl: ack.requiresContrl,
    requiresAperak: ack.requiresAperak,
    contrlStatus: ack.contrlStatus,
    aperakStatus: ack.aperakStatus,
    actorUserId: actorUserId ?? '00000000-0000-0000-0000-000000000000',
  })

  const { error } = await supabaseService
    .from('customer_cases')
    .update({
      cancellation_ediel_message_id: message.id,
      cancellation_status: cancellation.rawPayload ? 'draft_created' : 'manual_review',
      updated_by: actorUserId,
      updated_at: new Date().toISOString(),
      metadata: {
        ...(caseRow.metadata ?? {}),
        cancellationEdifactCreated: Boolean(cancellation.rawPayload),
        originalEdielMessageId: sourceMessage?.id ?? null,
        cancellationValidation: cancellation.validationReport,
      },
    })
    .eq('id', caseRow.id)
    .eq('company_id', caseRow.company_id)

  if (error) throw error
  return message
}
