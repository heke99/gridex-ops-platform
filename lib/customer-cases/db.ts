import { serverErrorCode } from '@/lib/logging/serverErrorCode'
import { randomUUID } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'
import { assessWithdrawal, applyCustomerCaseOperationalStops, customerCaseStopMessage, createCancellationDraftForCase } from './engine'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { TENANT_SUPPORT_CASE_FILTER } from './supportPolicy'
import { buildPortalDatabasePage, decodePortalCursor } from '@/lib/customer-portal/keysetPagination'
import { InvalidReadModelResponseError } from '@/lib/read-models/readResult'
import { isUuid } from '@/lib/validation/uuid'
import type { CustomerCaseEventRow, CustomerCaseListRow, CustomerCaseRow, CustomerCaseType } from './types'
import { publicReference } from '@/lib/integrations/publicReferences'
import { queueTenantTemplateEmail, type TenantEmailTemplateKey } from '@/lib/tenant/emailTemplates'
import { enqueueCustomerLifecycleNotification } from '@/lib/customer-notifications/notificationOrchestrator'
import {
  CANCELLATION_NOTICE_RULE_SOURCE,
  cancellationValidationFailedReason,
  customerReasonForNegativeAck,
  customerWithdrawalNextAction,
  extractAckReasonCodes,
} from './customerCancellationNotice'

type CustomerCaseInput = {
  companyId: string
  customerId: string
  siteId?: string | null
  meteringPointId?: string | null
  customerContractId?: string | null
  supplierSwitchRequestId?: string | null
  outboundRequestId?: string | null
  caseType: CustomerCaseType
  priority?: string | null
  title: string
  description?: string | null
  reasonCategory?: string | null
  agreementChannel?: string | null
  isDistanceAgreement?: boolean | null
  agreementCreatedAt?: string | null
  withdrawalInformationSentAt?: string | null
  /** Fristen som avtalet redan har (customer_contracts.withdrawal_deadline_at). */
  contractDeadlineAt?: string | null
  withdrawalRequestedAt?: string | null
  deliveryStartAt?: string | null
  prodatSentAt?: string | null
  /** Undertypen på det Z03 som återtas (G2-Z03C-SPARR): LK för inflyttning, annars L. */
  switchSubtype?: 'L' | 'LK' | null
  nextAction?: string | null
  assignedTo?: string | null
  source?: string | null
  metadata?: Record<string, unknown> | null
  actorUserId?: string | null
  /** Samma nyckel ger samma ärende. Ett avbrutet försök görs klart i stället för att skapas igen. */
  operationKey?: string | null
  /**
   * 'none' for plain customer support cases: they record a conversation and must never
   * stop billing, onboarding, outbound traffic or switches as a side effect. Operational
   * impact is decided by the dedicated case types (withdrawal, aborted onboarding, ...).
   */
  operationalImpact?: 'assess' | 'none'
}

export function customerCaseTypeLabel(value: string | null | undefined) {
  const labels: Record<string, string> = {
    withdrawal: 'Ånger',
    rejected_customer: 'Nekad kund',
    onboarding_aborted: 'Avbruten onboarding',
    supplier_switch_aborted: 'Avbrutet leverantörsbyte',
    sales_misunderstanding: 'Missförstått säljare',
    dual_invoice_concern: 'Kunden vill inte ha två fakturor',
    binding_period_too_long: 'För lång bindningstid',
    incorrect_identity: 'Fel personuppgifter',
    incorrect_site_data: 'Fel anläggningsuppgifter',
    missing_authorization: 'Saknad fullmakt',
    credit_risk: 'Kredit-/riskorsak',
    technical_blocker: 'Teknisk blockerare',
    contract_validity_disputed: 'Tvist om avtalets giltighet',
    other: 'Annan orsak',
  }

  return labels[String(value ?? '')] ?? 'Kundärende'
}

export function customerCaseStatusLabel(value: string | null | undefined) {
  const labels: Record<string, string> = {
    open: 'Öppen',
    action_required: 'Kräver åtgärd',
    awaiting_external_response: 'Väntar externt svar',
    billing_blocked: 'Fakturering blockerad',
    manual_follow_up: 'Manuell uppföljning',
    resolved: 'Löst',
    cancelled: 'Avbruten',
    closed: 'Stängd',
  }

  return labels[String(value ?? '')] ?? String(value ?? 'Okänd')
}

export async function listCustomerCases(options: {
  companyId?: string | null
  customerId?: string | null
  status?: string | null
  statuses?: readonly string[]
  type?: string | null
  source?: string | null
  sources?: readonly string[]
  supportOnly?: boolean
  query?: string | null
  limit?: number
  offset?: number
} = {}): Promise<CustomerCaseListRow[]> {
  let query = supabaseService
    .from('customer_cases')
    .select('*, customers!customer_cases_customer_company_fk(full_name, first_name, last_name, company_name, email, customer_number)')
    .order('created_at', { ascending: false })
  if (options.offset !== undefined) {
    query = query.order('id', { ascending: false }).range(options.offset, options.offset + (options.limit ?? 200) - 1)
  } else {
    query = query.limit(options.limit ?? 200)
  }

  if (options.companyId) query = query.eq('company_id', options.companyId)
  if (options.customerId) query = query.eq('customer_id', options.customerId)
  if (options.status && options.status !== 'all') query = query.eq('status', options.status)
  if (options.statuses) query = query.in('status', [...options.statuses])
  if (options.type && options.type !== 'all') query = query.eq('case_type', options.type)
  if (options.source) query = query.eq('source', options.source)
  if (options.sources?.length) query = query.in('source', [...options.sources])
  if (options.supportOnly) query = query.or(TENANT_SUPPORT_CASE_FILTER)
  if (options.query?.trim()) {
    query = query.or(`title.ilike.%${options.query.trim()}%,description.ilike.%${options.query.trim()}%,reason_category.ilike.%${options.query.trim()}%`)
  }

  const { data, error } = await query
  if (error) throw error

  return (data ?? []).map((row) => {
    const customer = Array.isArray(row.customers) ? row.customers[0] : row.customers
    const personName = [customer?.first_name, customer?.last_name].filter(Boolean).join(' ').trim()
    const customerName = customer?.full_name ?? (personName || customer?.company_name || null)

    const { customers: _customers, ...rest } = row as Record<string, unknown>
    return {
      ...(rest as CustomerCaseRow),
      customer_name: customerName,
      customer_email: typeof customer?.email === 'string' ? customer.email : null,
      customer_number: typeof customer?.customer_number === 'string' ? customer.customer_number : null,
    }
  })
}

export async function getCustomerCaseById(id: string, companyId?: string | null): Promise<CustomerCaseRow | null> {
  let query = supabaseService.from('customer_cases').select('*').eq('id', id)
  if (companyId) query = query.eq('company_id', companyId)
  const { data, error } = await query.maybeSingle()
  if (error) throw error
  return (data as CustomerCaseRow | null) ?? null
}

export async function listCustomerCaseEvents(caseId: string, companyId?: string | null): Promise<CustomerCaseEventRow[]> {
  let query = supabaseService
    .from('customer_case_events')
    .select('*')
    .eq('customer_case_id', caseId)
    .order('created_at', { ascending: false })
  if (companyId) query = query.eq('company_id', companyId)
  const { data, error } = await query
  if (error) throw error
  return (data ?? []) as CustomerCaseEventRow[]
}

export async function listStaffSupportCaseEventPage(
  { companyId, customerId, caseId }: { companyId: string; customerId: string; caseId: string },
  cursor?: string,
) {
  const limit = 40
  const scope = { companyId, customerId, resource: `staff-support-event-history:${caseId}` }
  let boundary = decodePortalCursor({ ...scope, cursor })
  const rows: Array<Pick<CustomerCaseEventRow, 'id' | 'event_type' | 'message' | 'payload' | 'created_at'>> = []
  const ids = new Set<string>()

  while (rows.length <= limit) {
    let query = supabaseService
      .from('customer_case_events')
      .select('id,company_id,customer_id,customer_case_id,event_type,message,payload,created_at')
      .eq('company_id', companyId)
      .eq('customer_id', customerId)
      .eq('customer_case_id', caseId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit + 1 - rows.length)
    if (boundary) {
      const { orderValue: time, id } = boundary
      query = query.lte('created_at', time).or(`created_at.lt.${time},and(created_at.eq.${time},id.lt.${id})`)
    }
    const { data, error } = await query
    if (error) throw error
    if (data.length === 0) break
    for (const row of data) {
      if (row.company_id !== companyId || row.customer_id !== customerId || row.customer_case_id !== caseId
        || !isUuid(row.id) || !row.created_at || ids.has(row.id) || row.id === boundary?.id) {
        throw new InvalidReadModelResponseError()
      }
      ids.add(row.id)
    }
    rows.push(...data.map(row => ({ ...row, payload: row.payload as Record<string, unknown> })))
    const last = rows.at(-1)!
    boundary = { orderValue: last.created_at, id: last.id }
  }
  return buildPortalDatabasePage(rows, { ...scope, limit, orderColumn: 'created_at' })
}

export async function createCustomerCaseEvent(input: {
  companyId: string
  customerCaseId: string
  customerId: string
  eventType: string
  eventStatus?: 'info' | 'success' | 'warning' | 'error'
  message: string
  payload?: Record<string, unknown>
  actorUserId?: string | null
}) {
  const { error } = await supabaseService.from('customer_case_events').insert({
    company_id: input.companyId,
    customer_case_id: input.customerCaseId,
    customer_id: input.customerId,
    event_type: input.eventType,
    event_status: input.eventStatus ?? 'info',
    message: input.message,
    payload: input.payload ?? {},
    created_by: input.actorUserId ?? null,
  })
  if (error) throw error
}

async function logAudit(input: {
  companyId: string
  customerCaseId: string
  customerId: string
  action: string
  actorUserId?: string | null
  newValues?: unknown
}) {
  const { error } = await supabaseService.from('audit_logs').insert({
    company_id: input.companyId,
    actor_user_id: input.actorUserId ?? null,
    entity_type: 'customer_case',
    entity_id: input.customerCaseId,
    action: input.action,
    new_values: input.newValues ?? null,
    metadata: {
      customer_id: input.customerId,
    },
  })

  if (error && !['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) throw error
}

async function readCustomerForCase(companyId: string, customerId: string): Promise<{ name: string | null; email: string | null }> {
  const { data, error } = await supabaseService
    .from('customers')
    .select('full_name, first_name, last_name, company_name, email')
    .eq('company_id', companyId)
    .eq('id', customerId)
    .maybeSingle()

  if (error) throw error
  const personName = [data?.first_name, data?.last_name].filter(Boolean).join(' ').trim()
  return {
    name: data?.full_name ?? ((personName || data?.company_name) ?? null),
    email: typeof data?.email === 'string' ? data.email : null,
  }
}

function templateKeyForCase(row: CustomerCaseRow): TenantEmailTemplateKey | null {
  if (row.case_type === 'withdrawal') return 'withdrawal_received'
  if (row.case_type === 'supplier_switch_aborted' || row.cancellation_required) return 'cancellation_sent'
  return null
}

async function queueCaseEmail(row: CustomerCaseRow, actorUserId?: string | null) {
  // Step 2.3: our own validation shows the switch cannot be stopped. The
  // customer gets the explicit cancellation-closed notice with a plain reason
  // instead of the withdrawal receipt.
  if (row.case_type === 'withdrawal' && row.withdrawal_scenario === 'cannot_stop_switch') {
    await enqueueCustomerLifecycleNotification({
      companyId: row.company_id,
      customerId: row.customer_id,
      eventType: 'supplier_switch.cancellation_failed',
      sourceEventId: `withdrawal_validation_failed:${row.id}`,
      siteId: row.site_id,
      meteringPointId: row.metering_point_id,
      contractId: row.customer_contract_id,
      payload: {
        customer_case_id: row.id,
        case_message: cancellationValidationFailedReason(row),
        rule_source: CANCELLATION_NOTICE_RULE_SOURCE,
      },
    })
    return
  }
  const templateKey = templateKeyForCase(row)
  if (!templateKey) return

  const customer = await readCustomerForCase(row.company_id, row.customer_id)
  const result = await queueTenantTemplateEmail(templateKey, {
    companyId: row.company_id,
    customerId: row.customer_id,
    customerCaseId: row.id,
    customerName: customer.name,
    customerEmail: customer.email,
    caseTitle: row.title,
    caseTypeLabel: customerCaseTypeLabel(row.case_type),
    // Never the internal staff instruction in row.next_action. Only a
    // withdrawal has a customer next step; other templates use their default.
    nextAction: row.case_type === 'withdrawal' ? customerWithdrawalNextAction(row) : null,
    actorUserId,
  })
  const skipped = 'skipped' in result && result.skipped === true

  await createCustomerCaseEvent({
    companyId: row.company_id,
    customerCaseId: row.id,
    customerId: row.customer_id,
    eventType: 'tenant_email_queued',
    eventStatus: result.ok ? 'success' : skipped ? 'info' : 'warning',
    message: result.ok
      ? 'Tenant-anpassad e-post skickades/köades.'
      : skipped
        ? 'E-post hoppades över eftersom kundens e-post saknas.'
        : `E-post kunde inte skickas: ${'error' in result ? result.error : 'okänt fel'}`,
    payload: { templateKey, result },
    actorUserId: actorUserId ?? null,
  }).catch(() => null)
}

const CASE_IN_PROGRESS_MS = 2 * 60_000
export const CUSTOMER_CASE_IN_PROGRESS_MESSAGE = 'Beslutet sparas redan. Vänta ett par minuter och ladda om sidan.'
const INTERRUPTED_NEXT_ACTION = 'Beslutet avbröts innan allt hade stoppats. Spara samma beslut igen med samma tidpunkt, så görs resten klart.'

async function readCaseForOperation(companyId: string, operationKey: string) {
  const found = await tenantSelect(companyId, 'customer_cases', '*').eq('metadata->>operation_key', operationKey).maybeSingle()
  if (found.error) throw found.error
  if (!found.data) return null
  const row = found.data as unknown as CustomerCaseRow
  const events = await tenantSelect(companyId, 'customer_case_events', 'event_type').eq('customer_case_id', row.id).limit(500)
  if (events.error) throw events.error
  return { row, events: new Set(((events.data ?? []) as unknown as { event_type: string }[]).map((event) => event.event_type)) }
}

/** Personalen ska se att stoppet inte blev klart och hur det görs klart. */
async function reportInterruptedStop(row: CustomerCaseRow, error: unknown, actorUserId: string | null) {
  console.error('[customer-cases] stoppet avbröts', { customerCaseId: row.id, code: serverErrorCode(error) })
  await createCustomerCaseEvent({
    companyId: row.company_id, customerCaseId: row.id, customerId: row.customer_id, eventType: 'operational_stop_failed', eventStatus: 'error',
    message: INTERRUPTED_NEXT_ACTION, payload: {}, actorUserId,
  }).catch(() => null)
  await tenantUpdate(row.company_id, 'customer_cases', { next_action: INTERRUPTED_NEXT_ACTION, updated_at: new Date().toISOString() })
    .eq('id', row.id).then(() => null, () => null)
}

export async function createCustomerCase(input: CustomerCaseInput): Promise<CustomerCaseRow> {
  // Staff support must use the shared support command's atomic case/event/audit path.
  // Refuse bypassing it before the first write; ordinary OPS and customer defaults are unchanged.
  if (input.metadata?.support_channel === 'staff_api') throw new Error('staff_support_atomic_command_required')
  const assessed = assessWithdrawal({
    caseType: input.caseType,
    agreementCreatedAt: input.agreementCreatedAt,
    agreementChannel: input.agreementChannel,
    isDistanceAgreement: input.isDistanceAgreement,
    withdrawalInformationSentAt: input.withdrawalInformationSentAt,
    contractDeadlineAt: input.contractDeadlineAt,
    withdrawalRequestedAt: input.withdrawalRequestedAt,
    deliveryStartAt: input.deliveryStartAt,
    prodatSentAt: input.prodatSentAt,
    switchSubtype: input.switchSubtype,
  })
  const assessment = input.operationalImpact === 'none'
    ? {
        ...assessed,
        billingBlocked: false,
        billingManualReview: false,
        cancellationRequired: false,
        cancellationStatus: 'not_required' as const,
        nextAction: input.nextAction ?? null,
      }
    : assessed

  const initialStatus = assessment.billingBlocked
    ? assessment.scenario === 'cannot_stop_switch'
      ? 'manual_follow_up'
      : 'billing_blocked'
    : 'open'

  // Persist the same reference the customer list derives from the saved UUID.
  const supportCaseId = input.caseType === 'other' && input.operationalImpact === 'none' && input.metadata?.support_case === true
    ? randomUUID()
    : null
  const payload = {
    ...(supportCaseId ? { id: supportCaseId } : {}),
    company_id: input.companyId,
    customer_id: input.customerId,
    site_id: input.siteId ?? null,
    metering_point_id: input.meteringPointId ?? null,
    customer_contract_id: input.customerContractId ?? null,
    supplier_switch_request_id: input.supplierSwitchRequestId ?? null,
    outbound_request_id: input.outboundRequestId ?? null,
    case_type: input.caseType,
    status: initialStatus,
    priority: input.priority ?? 'normal',
    title: input.title.trim(),
    description: input.description ?? null,
    reason_category: input.reasonCategory ?? input.caseType,
    agreement_channel: input.agreementChannel ?? null,
    is_distance_agreement: Boolean(input.isDistanceAgreement),
    agreement_created_at: input.agreementCreatedAt ?? null,
    withdrawal_information_sent_at: input.withdrawalInformationSentAt ?? null,
    withdrawal_deadline_at: assessment.withdrawalDeadlineAt,
    withdrawal_requested_at: input.withdrawalRequestedAt ?? (input.caseType === 'withdrawal' ? new Date().toISOString() : null),
    withdrawal_possible: assessment.withdrawalPossible,
    switch_can_be_stopped: assessment.switchCanBeStopped,
    delivery_start_at: input.deliveryStartAt ?? null,
    withdrawal_scenario: assessment.scenario,
    cancellation_required: assessment.cancellationRequired,
    cancellation_status: assessment.cancellationStatus,
    cancellation_reference: assessment.cancellationRequired ? `CANCEL-${randomUUID().slice(0, 8).toUpperCase()}` : null,
    billing_blocked: assessment.billingBlocked,
    billing_manual_review: assessment.billingManualReview,
    break_fee_flagged: assessment.breakFeeFlagged,
    next_action: input.nextAction ?? assessment.nextAction,
    assigned_to: input.assignedTo ?? null,
    source: input.source ?? 'admin_customer_cases',
    metadata: {
      ...(input.metadata ?? {}),
      ...(input.operationKey ? { operation_key: input.operationKey } : {}),
      ...(supportCaseId ? { support_public_reference: publicReference('support_case', input.companyId.toLowerCase(), supportCaseId) } : {}),
      prodatSentAt: input.prodatSentAt ?? null,
      assessment,
    },
    created_by: input.actorUserId ?? null,
    updated_by: input.actorUserId ?? null,
  }

  const { data, error } = await supabaseService.from('customer_cases').insert(payload).select('*').single()
  const earlier = error?.code === '23505' && input.operationKey ? await readCaseForOperation(input.companyId, input.operationKey) : null
  if (error && !earlier) throw error

  const row = earlier?.row ?? data as CustomerCaseRow
  const done = earlier?.events ?? new Set<string>()
  if (earlier) {
    // Samma beslut är redan sparat. Ett avbrutet beslut görs klart, ett pågående får arbeta i fred.
    if (done.has('registration_completed')) return row
    if (!done.has('operational_stop_failed') && Date.now() - Date.parse(row.created_at) < CASE_IN_PROGRESS_MS) {
      throw new Error(CUSTOMER_CASE_IN_PROGRESS_MESSAGE)
    }
  }

  if (!done.has('created')) await createCustomerCaseEvent({
    companyId: row.company_id,
    customerCaseId: row.id,
    customerId: row.customer_id,
    eventType: 'created',
    eventStatus: row.case_type === 'withdrawal' ? 'warning' : 'info',
    message: `${customerCaseTypeLabel(row.case_type)} registrerat. ${row.next_action ?? ''}`.trim(),
    payload: { assessment },
    actorUserId: input.actorUserId ?? null,
  })

  if ((row.billing_blocked || row.case_type === 'withdrawal') && !done.has('operational_stop_applied')) {
    const stops = await applyCustomerCaseOperationalStops(row, input.actorUserId ?? null).catch(async (stopError: unknown) => {
      if (input.operationKey) await reportInterruptedStop(row, stopError, input.actorUserId ?? null)
      throw stopError
    })
    await createCustomerCaseEvent({
      companyId: row.company_id,
      customerCaseId: row.id,
      customerId: row.customer_id,
      eventType: 'operational_stop_applied',
      eventStatus: 'warning',
      message: customerCaseStopMessage(stops),
      payload: { scenario: row.withdrawal_scenario, billingBlocked: row.billing_blocked, stopScope: stops },
      actorUserId: input.actorUserId ?? null,
    })
  }

  if (row.cancellation_required) {
    const message = await createCancellationDraftForCase(row, input.actorUserId ?? null)
    if (message) {
      await createCustomerCaseEvent({
        companyId: row.company_id,
        customerCaseId: row.id,
        customerId: row.customer_id,
        eventType: 'cancellation_draft_created',
        eventStatus: 'warning',
        message: 'Annulleringsutkast skapades och kopplades till ångerärendet.',
        payload: { edielMessageId: message.id },
        actorUserId: input.actorUserId ?? null,
      })
    }
  }

  if (!done.has('tenant_email_queued')) await queueCaseEmail(row, input.actorUserId ?? null).catch(async (error) => {
    await createCustomerCaseEvent({
      companyId: row.company_id,
      customerCaseId: row.id,
      customerId: row.customer_id,
      eventType: 'tenant_email_failed',
      eventStatus: 'warning',
      message: error instanceof Error ? error.message : 'Tenant-e-post kunde inte köas.',
      payload: { error: error instanceof Error ? error.message : String(error) },
      actorUserId: input.actorUserId ?? null,
    }).catch(() => null)
  })

  await logAudit({
    companyId: row.company_id,
    customerCaseId: row.id,
    customerId: row.customer_id,
    action: row.case_type === 'withdrawal' ? 'withdrawal_registered' : 'customer_case_registered',
    actorUserId: input.actorUserId ?? null,
    newValues: row,
  })

  if (input.operationKey) {
    await createCustomerCaseEvent({
      companyId: row.company_id, customerCaseId: row.id, customerId: row.customer_id, eventType: 'registration_completed',
      eventStatus: 'success', message: 'Alla steg i beslutet är genomförda.', payload: {}, actorUserId: input.actorUserId ?? null,
    })
    // Uppmaningen från ett avbrutet försök gäller inte längre.
    if (row.next_action === INTERRUPTED_NEXT_ACTION) {
      const { error: restoreError } = await tenantUpdate(row.company_id, 'customer_cases', { next_action: payload.next_action, updated_at: new Date().toISOString() })
        .eq('id', row.id).eq('next_action', INTERRUPTED_NEXT_ACTION)
      if (restoreError) throw restoreError
    }
  }

  return (await getCustomerCaseById(row.id, row.company_id)) ?? row
}

export async function updateObservedSupportCaseStatus(input: {
  caseId: string
  companyId: string
  customerId: string
  actorUserId: string
  status: string
  expectedStatus: string
  expectedSource: string | null
  message: string | null
}) {
  type ObservedStatusRpc = (
    name: 'gridex_update_ops_support_case_status_if_current_v1',
    args: {
      p_case_id: string
      p_company_id: string
      p_customer_id: string
      p_status: string
      p_actor_user_id: string
      p_expected_source: string | null
      p_expected_status: string
      p_message: string | null
    },
  ) => PromiseLike<{ data: unknown; error: unknown }>

  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as ObservedStatusRpc
  const { data, error } = await rpc('gridex_update_ops_support_case_status_if_current_v1', {
    p_case_id: input.caseId,
    p_company_id: input.companyId,
    p_customer_id: input.customerId,
    p_status: input.status,
    p_actor_user_id: input.actorUserId,
    p_expected_source: input.expectedSource,
    p_expected_status: input.expectedStatus,
    p_message: input.message,
  })
  if (error) throw error
  return data as CustomerCaseRow
}

export async function updateCustomerCaseStatus(input: {
  caseId: string
  companyId: string
  status: string
  message?: string | null
  actorUserId?: string | null
  expectedSource?: string
  channel?: 'ops' | 'staff_api'
  apiClientId?: string
}) {
  if (input.channel === 'staff_api') {
    if (!input.actorUserId || !input.apiClientId) throw new Error('staff_case_status_actor_required')
    type StaffStatusRpc = (name: 'gridex_staff_update_customer_case_status', args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
    const { data, error } = await (supabaseService.rpc as unknown as StaffStatusRpc)('gridex_staff_update_customer_case_status', {
      p_case_id: input.caseId, p_company_id: input.companyId, p_status: input.status,
      p_actor_user_id: input.actorUserId, p_api_client_id: input.apiClientId,
      p_expected_source: input.expectedSource ?? null, p_message: input.message ?? null,
    })
    if (error) throw error
    return data as CustomerCaseRow
  }
  const { data, error } = await supabaseService.rpc('gridex_update_customer_case_status', {
    p_case_id: input.caseId,
    p_company_id: input.companyId,
    p_status: input.status,
    p_actor_user_id: input.actorUserId ?? null,
    p_expected_source: input.expectedSource ?? null,
    p_message: input.message ?? null,
  })
  if (error) throw error
  return data as CustomerCaseRow
}


type CancellationNoticeCase = Pick<CustomerCaseRow, 'id' | 'company_id' | 'customer_id' | 'customer_contract_id' |
  'site_id' | 'metering_point_id' | 'supplier_switch_request_id' | 'cancellation_ediel_message_id' | 'metadata'>

/**
 * EU 2026/855 bilaga tabell III.2 steg 2.10 (matris EU-III2-2.10): "Om
 * valideringen misslyckas informerar den nya leverantören slutkunden och anger
 * tydligt skälen/lämnar en förklaring till detta." Steg 2.3 (V46-EU-R44) adds
 * the notice that the cancellation request has been closed. Applies from
 * 2026-12-31. One durable notification job per tenant and Z03C message; the
 * worker sends it through the tenant's ordinary customer mail pipeline.
 */
async function notifyCustomerCancellationFailed(row: CancellationNoticeCase, z03c: EdielMessageRow, ack: EdielMessageRow) {
  if (z03c.company_id !== row.company_id) return
  return enqueueCustomerLifecycleNotification({
    companyId: row.company_id,
    customerId: row.customer_id,
    eventType: 'supplier_switch.cancellation_failed',
    sourceEventId: `z03c_rejected:${z03c.id}`,
    siteId: row.site_id,
    meteringPointId: row.metering_point_id,
    contractId: row.customer_contract_id,
    payload: {
      customer_case_id: row.id,
      cancellation_ediel_message_id: z03c.id,
      // Codes are mapped to plain Swedish; raw ERC/A9xx codes are never shown.
      case_message: customerReasonForNegativeAck(extractAckReasonCodes(ack)),
      rule_source: CANCELLATION_NOTICE_RULE_SOURCE,
    },
  })
}

/** A manual rejection may stop after the case transaction but before its usual notification job. */
export async function pendingDecidedContrlCancellations(companyId: string, messageIds: string[]) {
  const cases = await tenantSelect(companyId, 'customer_cases',
    'id,company_id,customer_id,customer_contract_id,site_id,metering_point_id,supplier_switch_request_id,cancellation_ediel_message_id,metadata')
    .in('cancellation_ediel_message_id', messageIds)
    .eq('cancellation_status', 'rejected').eq('status', 'manual_follow_up').eq('cancellation_required', true)
    .is('resolved_at', null).is('closed_at', null)
  if (cases.error) throw cases.error
  const pending = new Map<string, { row: CancellationNoticeCase; ackId: string }>()
  for (const row of (cases.data ?? []) as CancellationNoticeCase[]) {
    const ack = row.metadata?.cancellationAck as Record<string, unknown> | undefined
    if (row.cancellation_ediel_message_id && ack?.manualContrl === true && typeof ack.ackMessageId === 'string') {
      pending.set(row.cancellation_ediel_message_id, { row, ackId: ack.ackMessageId })
    }
  }
  if (!pending.size) return pending
  const key = (id: string) => `lifecycle_notification:z03c_rejected:${id}:switch.cancellation_failed`
  const jobs = await tenantSelect(companyId, 'customer_operation_jobs', 'idempotency_key')
    .eq('job_type', 'dispatch_lifecycle_notification').in('idempotency_key', [...pending.keys()].map(key))
  if (jobs.error) throw jobs.error
  const queued = new Set(((jobs.data ?? []) as { idempotency_key: string }[]).map(job => job.idempotency_key))
  for (const id of pending.keys()) if (queued.has(key(id))) pending.delete(id)
  return pending
}

export async function finishDecidedContrlCancellation(caseId: string, source: EdielMessageRow, ack: EdielMessageRow) {
  if (!source.company_id || source.company_id !== ack.company_id) throw new Error('ediel_contrl_decision_failed')
  const current = (await pendingDecidedContrlCancellations(source.company_id, [source.id])).get(source.id)
  if (current) {
    if (current.row.id !== caseId || current.ackId !== ack.id || current.row.customer_id !== source.customer_id
      || current.row.supplier_switch_request_id !== source.switch_request_id) throw new Error('ediel_contrl_decision_failed')
    const result = await notifyCustomerCancellationFailed(current.row, source, ack)
    if (!result?.queued) throw new Error('ediel_contrl_decision_failed')
  }
  return { id: caseId }
}

export async function syncCustomerCaseCancellationAck(params: {
  actorUserId: string
  sourceMessage: EdielMessageRow
  ackMessage: EdielMessageRow
  outcome: 'positive' | 'negative'
  finalAckReached: boolean
}) {
  if (!params.sourceMessage.company_id) return null

  const { data, error } = await supabaseService
    .from('customer_cases')
    .select('*')
    .eq('cancellation_ediel_message_id', params.sourceMessage.id)
    .eq('company_id', params.sourceMessage.company_id)
    .limit(1)
    .maybeSingle()

  if (error) throw error
  if (!data) return null

  const row = data as CustomerCaseRow
  const now = new Date().toISOString()
  const negative = params.outcome === 'negative'
  const finalPositive = params.outcome === 'positive' && params.finalAckReached
  const nextCancellationStatus = negative ? 'rejected' : finalPositive ? 'accepted' : 'sent'
  const nextStatus = negative ? 'manual_follow_up' : finalPositive ? 'resolved' : 'awaiting_external_response'
  const nextAction = negative
    ? 'Annulleringen fick negativ kvittens. Kontrollera feltext, kontakta nätägare och håll fakturering blockerad.'
    : finalPositive
      ? 'Annullering kvitterad. Behåll historiken och säkerställ att fakturering inte startar för avbrutet byte.'
      : 'Annullering skickad. Väntar på komplett CONTRL/APERAK-kedja.'

  const metadata = {
    ...(row.metadata ?? {}),
    cancellationAck: {
      ackMessageId: params.ackMessage.id,
      ackFamily: params.ackMessage.message_family,
      outcome: params.outcome,
      finalAckReached: params.finalAckReached,
      processedAt: now,
    },
  }

  const { data: updated, error: updateError } = await supabaseService
    .from('customer_cases')
    .update({
      status: nextStatus,
      cancellation_status: nextCancellationStatus,
      billing_blocked: true,
      billing_manual_review: !finalPositive,
      next_action: nextAction,
      metadata,
      resolved_at: finalPositive ? now : row.resolved_at,
      updated_by: params.actorUserId,
      updated_at: now,
    })
    .eq('id', row.id)
    .eq('company_id', row.company_id)
    .select('*')
    .single()

  if (updateError) throw updateError

  await createCustomerCaseEvent({
    companyId: row.company_id,
    customerCaseId: row.id,
    customerId: row.customer_id,
    eventType: negative ? 'cancellation_ack_rejected' : finalPositive ? 'cancellation_ack_accepted' : 'cancellation_ack_received',
    eventStatus: negative ? 'error' : finalPositive ? 'success' : 'info',
    message: nextAction,
    payload: metadata.cancellationAck,
    actorUserId: params.actorUserId,
  })

  if (negative) await notifyCustomerCancellationFailed(row, params.sourceMessage, params.ackMessage)

  await logAudit({
    companyId: row.company_id,
    customerCaseId: row.id,
    customerId: row.customer_id,
    action: negative ? 'cancellation_ack_rejected' : finalPositive ? 'cancellation_ack_accepted' : 'cancellation_ack_received',
    actorUserId: params.actorUserId,
    newValues: {
      customerCaseId: row.id,
      cancellationEdielMessageId: params.sourceMessage.id,
      ackMessageId: params.ackMessage.id,
      outcome: params.outcome,
      finalAckReached: params.finalAckReached,
    },
  })

  return updated as CustomerCaseRow
}
