import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { CustomerCaseRow, WithdrawalScenario } from './types'
import { addCalendarDays, stockholmDateForInstant, stockholmDayEndUtc, stockholmLocalToUtc } from '@/lib/time/stockholm'
import { withdrawalLastDay, withdrawalLastDayForDisplay } from '@/lib/time/withdrawalDeadline'
import {
  createLifecycleDecisionFromCase,
  pauseOpenSupplierSwitchesForLifecycleBlock,
  switchLifecycleBlockFromCase,
} from '@/lib/operations/switchLifecycleBlocks'
import { withVerifiedWithdrawalScope } from '@/lib/operations/withdrawalScope'

type TenantSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>
type TenantUpdate = ReturnType<ReturnType<typeof supabaseService.from>['update']>

export type WithdrawalAssessmentInput = {
  caseType: string
  agreementCreatedAt?: string | null
  agreementChannel?: string | null
  isDistanceAgreement?: boolean | null
  withdrawalInformationSentAt?: string | null
  /** Fristen som avtalet redan har. Den visas för kunden i PDF, mejl och på Mina sidor och gäller även här. */
  contractDeadlineAt?: string | null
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
  const storedDay = withdrawalLastDayForDisplay(input.contractDeadlineAt)
  const stored = storedDay ? stockholmDayEndUtc(storedDay) : null
  // Avtalets egen frist gäller. Bara ångerinformation som skickats senare kan förlänga den.
  const computed = infoDate && (!stored || informationSentAt) ? stockholmWithdrawalDeadline(infoDate) : null
  const deadline = isWithdrawal && distanceAgreement
    ? stored && computed ? new Date(Math.max(stored.getTime(), computed.getTime())) : stored ?? computed
    : null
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

type StopFilter = { column: string; value: string | string[] | null; op?: 'eq' | 'in' | 'is' | 'neq' }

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
        : query[filter.op === 'neq' ? 'neq' : 'eq'](filter.column, String(filter.value))
  }
  const { data, error } = await query.select('id')
  // Every caller is a mandatory stop: an unknown table/column or a rejected value must
  // surface instead of silently leaving the register running (OPS-1711-44 variant).
  if (error) {
    throw Object.assign(new Error(`customer_case_stop_failed:${table}:${error.code ?? 'unknown'}: ${error.message ?? ''}`), { cause: error })
  }
  return ((data ?? []) as Array<{ id: string }>).map(row => row.id)
}

type StopRegister = {
  table: 'customer_info_requests' | 'metering_permissions' | 'outbound_requests' | 'partner_exports' | 'billing_underlays'
  /** Each filter set is one update; several sets cover current and legacy reference columns. */
  filterSets: StopFilter[][]
  skipped: string | null
}

export type CustomerCaseStopPlan = {
  scope: 'customer' | 'site' | 'metering_point' | 'contract'
  contractId: string | null
  registers: StopRegister[]
}

/** Det handläggaren valde. Mätpunkten på ärendet kan komma från det senaste bytet och är då inget val. */
function chosenCaseScope(caseRow: CustomerCaseRow): CustomerCaseRow {
  const chosen = caseRow.customer_contract_id ? null : caseRow.metadata?.scopeType
  if (chosen === 'customer') return { ...caseRow, site_id: null, metering_point_id: null }
  // Ångerns val är redan prövat (withVerifiedWithdrawalScope). Utan ett giltigt val gäller ångern hela kunden.
  if (caseRow.case_type === 'withdrawal' && !caseRow.customer_contract_id && chosen !== 'site' && chosen !== 'metering_point') {
    return { ...caseRow, site_id: null, metering_point_id: null }
  }
  if (chosen === 'site' && caseRow.site_id) return { ...caseRow, metering_point_id: null }
  return caseRow
}

/**
 * Derives every local stop from the case's verified scope (OPS-1711-44). A case without a
 * contract is limited to the chosen site or metering point. A case or withdrawal where nothing was
 * chosen and a decision for the whole customer keep the customer-wide stops. A chosen site covers
 * all its metering points, and a chosen metering point also covers the site's rows without a
 * metering point. A contract case narrows each register to the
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
  const { site_id: site, metering_point_id: meter } = chosenCaseScope(caseRow)
  const wholeCustomer = !site && !meter
  if (!contractId && wholeCustomer) {
    return { scope: 'customer', contractId: null, registers: [
      { table: 'customer_info_requests', filterSets: [base], skipped: null },
      { table: 'metering_permissions', filterSets: [base], skipped: null },
      { table: 'outbound_requests', filterSets: [[...base, outboundOpen]], skipped: null },
      { table: 'partner_exports', filterSets: [[...base, exportOpen]], skipped: null },
      { table: 'billing_underlays', filterSets: [base], skipped: null },
    ] }
  }
  const missing = 'Avtalets anläggning och mätpunkt saknas; registret stoppas inte kundbrett utan kräver manuell kontroll.'
  const bySite = (columns: string[], extra: StopFilter[] = []) =>
    site ? columns.map(column => [...base, { column, value: site }, ...extra]) : []
  const byMeterOrSite = (siteColumns: string[], extra: StopFilter[] = []) =>
    meter ? [[...base, { column: 'metering_point_id', value: meter }, ...extra]] : bySite(siteColumns, extra)
  const register = (table: StopRegister['table'], filterSets: StopFilter[][]): StopRegister =>
    ({ table, filterSets, skipped: filterSets.length ? null : missing })
  if (!contractId) {
    const chosen = (siteColumns: string[], extra: StopFilter[] = []) => meter
      ? [...byMeterOrSite(siteColumns, extra), ...bySite(siteColumns, [{ column: 'metering_point_id', op: 'is', value: null }, ...extra])]
      : bySite(siteColumns, extra)
    return { scope: meter ? 'metering_point' : 'site', contractId: null, registers: [
      register('customer_info_requests', chosen(['site_id'])),
      register('metering_permissions', chosen(['site_id', 'customer_site_id'])),
      register('outbound_requests', chosen(['site_id', 'customer_site_id'], [outboundOpen])),
      register('partner_exports', chosen(['site_id'], [exportOpen])),
      register('billing_underlays', chosen(['site_id', 'customer_site_id'])),
    ] }
  }
  // När en ånger sparas avgör withdrawal_case_stop_v1 vilka byten som hör till
  // avtalet och stoppar osända anmälningar via deras käll-id. Mätpunkten kan vara
  // delad. Ett redan begärt återtag måste också ligga kvar.
  const outboundFilters: StopFilter[] = [outboundOpen]
  if (caseRow.case_type === 'withdrawal') {
    outboundFilters.push(
      { column: 'request_type', op: 'neq', value: 'supplier_switch' },
      { column: 'request_type', op: 'neq', value: 'supplier_switch_cancellation' },
    )
  }
  return { scope: 'contract', contractId, registers: [
    register('customer_info_requests', bySite(['site_id'])),
    register('metering_permissions', byMeterOrSite(['site_id', 'customer_site_id'])),
    register('outbound_requests', byMeterOrSite(['site_id', 'customer_site_id'], outboundFilters)),
    register('partner_exports', byMeterOrSite(['site_id'], [exportOpen])),
    register('billing_underlays', [
      [...base, { column: 'customer_contract_id', value: contractId }],
      [...base, { column: 'contract_id', value: contractId }, { column: 'customer_contract_id', op: 'is', value: null }],
    ]),
  ] }
}

/** Read-only dry run of the stops: which registers, how many rows, and what is skipped. */
export async function previewCustomerCaseOperationalStops(registeredCase: CustomerCaseRow) {
  const caseRow = await withVerifiedWithdrawalScope(supabaseService, registeredCase)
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
            : query[filter.op === 'neq' ? 'neq' : 'eq'](filter.column, String(filter.value))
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

export async function applyCustomerCaseOperationalStops(registeredCase: CustomerCaseRow, actorUserId: string | null) {
  const caseRow = await withVerifiedWithdrawalScope(supabaseService, registeredCase)
  const now = new Date().toISOString()
  const plan = planCustomerCaseOperationalStops(caseRow)

  const stopped = await mapWithConcurrency(plan.registers, 1, async item => {
    const ids = await mapWithConcurrency(item.filterSets, 6, filters =>
      updateTableSafely(item.table, STOP_PATCH[item.table](caseRow, actorUserId, now), filters))
    return { table: item.table, rows: new Set(ids.flat()).size }
  })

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

  const scopedCase = chosenCaseScope(caseRow)
  const lifecycleDecisionId = await createLifecycleDecisionFromCase(
    supabaseService,
    scopedCase,
    actorUserId
  )
  const lifecycleBlock = switchLifecycleBlockFromCase(scopedCase)
  let switches = 0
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

    switches = pausedSwitches.paused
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
    stopped,
    switches,
    skippedRegisters: plan.registers.filter(item => item.skipped).map(item => item.table),
  }
}

const STOP_SCOPE_LABEL: Record<CustomerCaseStopPlan['scope'], string> = {
  customer: 'hela kunden', site: 'hela den valda anläggningen', metering_point: 'den valda mätpunkten', contract: 'det valda avtalet',
}
const STOP_LABEL: Record<StopRegister['table'], string> = {
  customer_info_requests: 'förfrågningar till kunden', metering_permissions: 'tillgång till mätvärden', outbound_requests: 'utskick',
  partner_exports: 'överföringar till partner', billing_underlays: 'fakturaunderlag',
}

/** Säger vad som faktiskt stoppades och var det inte fanns något att stoppa. */
export function customerCaseStopMessage(stops: Awaited<ReturnType<typeof applyCustomerCaseOperationalStops>>): string {
  const hit = stops.stopped.filter(item => item.rows > 0).map(item => `${STOP_LABEL[item.table]} (${item.rows})`)
  if (stops.switches > 0) hit.push(`leverantörsbyten (${stops.switches})`)
  const manual = stops.skippedRegisters.map(table => STOP_LABEL[table])
  const none = stops.stopped.filter(item => item.rows === 0 && !stops.skippedRegisters.includes(item.table)).map(item => STOP_LABEL[item.table])
  return [
    hit.length ? `Stoppat för ${STOP_SCOPE_LABEL[stops.scope]}: ${hit.join(', ')}.` : `Det fanns inget att stoppa för ${STOP_SCOPE_LABEL[stops.scope]}.`,
    hit.length && none.length ? `Inget att stoppa: ${none.join(', ')}.` : '',
    manual.length ? `Anläggning och mätpunkt saknas. Kontrollera själv: ${manual.join(', ')}.` : '',
  ].filter(Boolean).join(' ')
}

/**
 * Only the switch flow owns Z03C preparation. A case may reference an
 * existing, source-bound draft. Never synthesize one from customer data,
 * transport addresses or a reference typed into the case.
 */
async function boundCancellationDraft(row: CustomerCaseRow, actorUserId: string | null): Promise<EdielMessageRow | null> {
  if (!actorUserId || !row.supplier_switch_request_id) return null
  const { readSwitchCancellationSource } = await import('@/lib/ediel/production/switchCancellationSource')
  const basis = await readSwitchCancellationSource({
    companyId: row.company_id, switchRequestId: row.supplier_switch_request_id, actorUserId,
  }).catch(error => {
    // A case handler need not have the additional right to prepare PRODAT.
    if (error?.code === '42501') return null
    throw error
  })
  if (!basis || basis.status !== 'authorized' || basis.companyId !== row.company_id ||
      basis.switchRequestId !== row.supplier_switch_request_id || basis.customerId !== row.customer_id ||
      basis.siteId !== row.site_id || basis.meteringPointId !== row.metering_point_id ||
      !basis.messageId || !basis.intentId || !basis.operationId || !basis.outboundRequestId) return null

  const db = tenantDb(row.company_id)
  const { data: original, error: originalError } = await (db.from('ediel_messages')
    .select('outbound_request_id') as TenantSelect).eq('id', basis.originalMessageId)
    .eq('switch_request_id', basis.switchRequestId).maybeSingle<{ outbound_request_id: string | null }>()
  if (originalError) throw originalError
  if (!original || (row.outbound_request_id && original.outbound_request_id !== row.outbound_request_id)) return null

  const { data: request, error: requestError } = await (db.from('supplier_switch_requests')
    .select('customer_contract_id,contract_id') as TenantSelect)
    .eq('id', basis.switchRequestId).eq('outbound_z03_message_id', basis.originalMessageId)
    .maybeSingle<{ customer_contract_id: string | null; contract_id: string | null }>()
  if (requestError) throw requestError
  if (!request || (row.customer_contract_id && (request.customer_contract_id ?? request.contract_id) !== row.customer_contract_id)) return null

  const { data, error } = await (db.from('ediel_messages').select('*') as TenantSelect)
    .eq('id', basis.messageId).eq('environment', basis.environment)
    .eq('original_message_id', basis.originalMessageId).eq('site_id', basis.siteId).eq('metering_point_id', basis.meteringPointId)
    .eq('intent_id', basis.intentId).eq('source_operation_id', basis.operationId)
    .eq('outbound_request_id', basis.outboundRequestId).eq('switch_request_id', basis.switchRequestId)
    .eq('direction', 'outbound').eq('message_family', 'PRODAT').eq('message_code', 'Z03')
    .eq('customer_id', row.customer_id).eq('transaction_reference', basis.li).eq('status', 'draft')
    .maybeSingle()
  if (error) throw error
  return data as EdielMessageRow | null
}

export async function createCancellationDraftForCase(caseRow: CustomerCaseRow, actorUserId: string | null) {
  if (!caseRow.cancellation_required || caseRow.cancellation_ediel_message_id || caseRow.cancellation_status !== 'draft_required') return null
  const message = await boundCancellationDraft(caseRow, actorUserId)
  const update = (tenantDb(caseRow.company_id).from('customer_cases')
    .update({
      cancellation_ediel_message_id: message?.id ?? null,
      cancellation_status: message ? 'draft_created' : 'manual_review',
      next_action: message
        ? 'Kontrollera annulleringsutkastet i leverantörsbytet och följ upp kvittenserna innan faktureringen släpps.'
        : 'Kontrollera omgående originalet och fristen i leverantörsbytet. Hantera återtaget där och invänta kvittenserna innan faktureringen släpps.',
      updated_by: actorUserId,
      updated_at: new Date().toISOString(),
    }) as TenantUpdate)
    .eq('id', caseRow.id).eq('customer_id', caseRow.customer_id)
    .eq('cancellation_required', true).eq('cancellation_status', 'draft_required')
    .is('cancellation_ediel_message_id', null)
  const { error, data } = await (caseRow.supplier_switch_request_id
    ? update.eq('supplier_switch_request_id', caseRow.supplier_switch_request_id)
    : update.is('supplier_switch_request_id', null)).select('id').maybeSingle()
  if (error) throw error
  return data ? message : null
}
