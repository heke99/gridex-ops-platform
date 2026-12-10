import { triggerEmailEvent } from '@/lib/email/emailEvents'
import { supabaseService } from '@/lib/supabase/service'
import { gridexOwnReviewBlockers, readOwnCustomerFacts, switchNoticeDecision } from '@/lib/customer-operations/manualSupplierReadiness'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { withdrawalLastDay } from '@/lib/time/withdrawalDeadline'

/** The step 1.5 notice is withheld for good: the switch has ended or is not a normal switch. */
export const SWITCH_NO_LONGER_ACTIVE = 'switch_no_longer_active'
/** The step 1.5 notice is withheld for now: the switch is being cancelled or held; recheck later. */
export const SWITCH_NOTICE_DEFERRED = 'switch_notice_deferred'

type JsonRecord = Record<string, unknown>

export type CustomerLifecycleNotificationEvent =
  | 'supplier_switch.requested'
  | 'supplier_switch.accepted'
  | 'supplier_switch.confirmed'
  | 'supplier_switch.rejected'
  | 'supplier_switch.manual_review_required'
  | 'supplier_switch.cancellation_failed'
  | 'supplier_switch.current_supplier_information'
  | 'supply_period.activated'
  | 'supply_period.active'
  | 'supply_period.assigned'
  | 'supply_period.assigned_quarterly'

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The customer-facing last day of the withdrawal period. A bare date is kept.
 * An end-of-day instant (23:59:59.999 Swedish time, as assessWithdrawal
 * produces) already is the last day: its own Swedish date is used. Any other
 * instant is a stored withdrawal_deadline_at (= accepted_at + interval
 * '14 days', in UTC) and is mapped back to the Swedish signing day + 14,
 * moved to the next weekday (lag 1930:173); its own Swedish date can be a day
 * off across a daylight-saving change.
 */
function withdrawalDeadlineDay(value: string | null): string {
  if (!value) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  try {
    const instant = new Date(value)
    if (Number.isNaN(instant.getTime())) return ''
    const day = stockholmDateForInstant(instant)
    if (stockholmDateForInstant(new Date(instant.getTime() + 1)) !== day) return day
    return withdrawalLastDay({ storedDeadlineAt: instant }) ?? ''
  } catch {
    return ''
  }
}

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

function strictHttpsUrl(value: unknown): string | null {
  const text = clean(value)
  if (!text) return null
  try {
    const parsed = new URL(text)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) return null
    return parsed.toString()
  } catch {
    return null
  }
}

function firstNameFrom(input: { payload: JsonRecord; fullName: string | null; companyName: string | null; fallback: string }) {
  const explicit = clean(input.payload.first_name) ?? clean(input.payload.firstName)
  if (explicit) return explicit
  const personalName = clean(input.fullName)
  if (personalName) return personalName.split(/\s+/)[0] || personalName
  const businessName = clean(input.companyName)
  if (businessName) return businessName
  return input.fallback
}

function lifecycleCaseMessage(eventType: string, payload: JsonRecord) {
  return clean(payload.case_message)
    ?? clean(payload.caseMessage)
    ?? clean(payload.review_reason)
    ?? clean(payload.reason)
    ?? clean(payload.error_message)
    ?? clean(payload.message)
    ?? (eventType === 'supplier_switch.rejected'
      ? 'Nätägaren kunde inte godkänna leverantörsbytet. Vi granskar svaret och återkommer om du behöver komplettera något.'
      : eventType === 'supplier_switch.cancellation_failed'
        ? 'Annulleringen kunde inte genomföras.'
        : 'Leverantörsbytet behöver granskas innan det kan fortsätta. Vi kontaktar dig om någon uppgift behöver kompletteras.')
}

function templateForEvent(eventType: string): string | null {
  if (eventType === 'supplier_switch.requested') return 'switch.started'
  if (eventType === 'supplier_switch.accepted' || eventType === 'supplier_switch.confirmed') return 'switch.confirmed'
  if (eventType === 'supplier_switch.rejected' || eventType === 'supplier_switch.manual_review_required') return 'switch.action_required'
  if (eventType === 'supplier_switch.cancellation_failed') return 'switch.cancellation_failed'
  if (eventType === 'supplier_switch.current_supplier_information') return 'switch.current_supplier_information'
  if (eventType === 'supply_period.activated' || eventType === 'supply_period.active') return 'customer.welcome_active'
  // G2-ANVISAD-INFO: anvisad leverantör informerar direkt och därefter kvartalsvis.
  if (eventType === 'supply_period.assigned') return 'supply.assigned_information'
  if (eventType === 'supply_period.assigned_quarterly') return 'supply.assigned_quarterly_information'
  return null
}

export async function enqueueCustomerLifecycleNotification(input: {
  companyId: string
  customerId: string
  eventType: CustomerLifecycleNotificationEvent | string
  sourceEventId: string
  siteId?: string | null
  meteringPointId?: string | null
  contractId?: string | null
  payload?: JsonRecord
}): Promise<{ queued: boolean; eventKey: string | null; jobId?: string | null; skippedReason?: string }> {
  const eventKey = templateForEvent(input.eventType)
  if (!eventKey) return { queued: false, eventKey: null, skippedReason: 'event_not_mapped' }

  const idempotencyKey = `lifecycle_notification:${input.sourceEventId}:${eventKey}`
  const { data: existing, error: existingError } = await supabaseService
    .from('customer_operation_jobs')
    .select('id,status')
    .eq('company_id', input.companyId)
    .eq('job_type', 'dispatch_lifecycle_notification')
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle()
  if (existingError && !['42P01', '42703', 'PGRST204', 'PGRST205'].includes(existingError.code ?? '')) throw existingError
  if (existing?.id) return { queued: true, eventKey, jobId: String(existing.id) }

  const { data, error } = await supabaseService
    .from('customer_operation_jobs')
    .insert({
      company_id: input.companyId,
      customer_id: input.customerId,
      customer_site_id: input.siteId ?? null,
      metering_point_id: input.meteringPointId ?? null,
      job_type: 'dispatch_lifecycle_notification',
      status: 'queued',
      priority: 40,
      idempotency_key: idempotencyKey,
      payload: {
        event_type: input.eventType,
        source_event_id: input.sourceEventId,
        contract_id: input.contractId ?? null,
        payload: input.payload ?? {},
      },
      request_snapshot: input.payload ?? {},
      run_after: new Date().toISOString(),
    })
    .select('id')
    .single()
  if (error) {
    if (error.code === '23505') {
      const { data: duplicate } = await supabaseService
        .from('customer_operation_jobs')
        .select('id')
        .eq('company_id', input.companyId)
        .eq('job_type', 'dispatch_lifecycle_notification')
        .eq('idempotency_key', idempotencyKey)
        .maybeSingle()
      return { queued: Boolean(duplicate?.id), eventKey, jobId: duplicate?.id ? String(duplicate.id) : null }
    }
    throw error
  }
  return { queued: true, eventKey, jobId: data?.id ? String(data.id) : null }
}

/**
 * Executes a lifecycle-notification job after the business transition has been
 * committed. Call sites enqueue a durable customer_operation_jobs row, so both
 * notification creation and provider delivery can be retried independently.
 */
export async function notifyCustomerForLifecycleEvent(input: {
  companyId: string
  customerId: string
  eventType: CustomerLifecycleNotificationEvent | string
  sourceEventId: string
  siteId?: string | null
  meteringPointId?: string | null
  contractId?: string | null
  payload?: JsonRecord
}): Promise<{ queued: boolean; eventKey: string | null; skippedReason?: string }> {
  const eventKey = templateForEvent(input.eventType)
  if (!eventKey) return { queued: false, eventKey: null, skippedReason: 'event_not_mapped' }

  // Steg 1.5 says the switch goes ahead: recheck the exact switch right before
  // sending, and skip if it has been cancelled, ended or is not a normal switch.
  if (input.eventType === 'supplier_switch.current_supplier_information') {
    const switchId = clean((input.payload ?? {}).supplier_switch_request_id)
    const current = switchId ? await supabaseService.from('supplier_switch_requests')
      .select('id,company_id,customer_id,request_type,status,prodat_variant,prodat_reason')
      .eq('company_id', input.companyId).eq('customer_id', input.customerId).eq('id', switchId).maybeSingle() : { data: null, error: null }
    if (current.error) throw current.error
    const decision = switchNoticeDecision(current.data as Record<string, string | null> | null)
    if (decision === 'withhold') return { queued: false, eventKey, skippedReason: SWITCH_NO_LONGER_ACTIVE }
    if (decision === 'defer') return { queued: false, eventKey, skippedReason: SWITCH_NOTICE_DEFERRED }
    // Gridex's own check, again at send time: protected identity, inactive or
    // missing site or customer. A hold may be released, so recheck later.
    const site = input.siteId ? await supabaseService.from('customer_sites').select('id,company_id,customer_id,protected_identity,is_active')
      .eq('company_id', input.companyId).eq('customer_id', input.customerId).eq('id', input.siteId).maybeSingle() : { data: null, error: null }
    const siteRow = site.error ? null : site.data as { protected_identity?: boolean | null; is_active?: boolean | null } | null
    if (!siteRow || gridexOwnReviewBlockers({ current_supplier_response_status: null, current_supplier_termination_fee: null, ...siteRow },
      await readOwnCustomerFacts(input.companyId, input.customerId)).length > 0) {
      return { queued: false, eventKey, skippedReason: SWITCH_NOTICE_DEFERRED }
    }
  }

  const { data: customer, error: customerError } = await supabaseService
    .from('customers')
    .select('id,email,full_name,company_name,customer_number')
    .eq('company_id', input.companyId)
    .eq('id', input.customerId)
    .maybeSingle()
  if (customerError) throw customerError
  const email = clean(customer?.email)
  if (!customer?.id || !email) return { queued: false, eventKey, skippedReason: 'customer_email_missing' }

  const contractColumns = 'id,contract_name,contract_number,starts_at,withdrawal_deadline_at,metering_point_id'
  const siteId = clean(input.siteId)
  const meteringPointId = clean(input.meteringPointId)
  const none = { data: null, error: null }
  // Without an explicit agreement the e-mail describes the event's own
  // metering point or site, never the customer's newest agreement elsewhere.
  const contractQuery = () => {
    const base = supabaseService.from('customer_contracts').select(contractColumns).eq('company_id', input.companyId)
    // An explicit agreement must belong to this company and this customer.
    const own = base.eq('customer_id', input.customerId)
    if (input.contractId) return own.eq('id', input.contractId).maybeSingle()
    if (meteringPointId) return own.eq('metering_point_id', meteringPointId).order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (siteId) {
      // A site reference that is not a site id matches no agreement.
      if (!UUID.test(siteId)) return Promise.resolve(none)
      return own.or(`site_id.eq.${siteId},customer_site_id.eq.${siteId}`).order('created_at', { ascending: false }).limit(1).maybeSingle()
    }
    return own.order('created_at', { ascending: false }).limit(1).maybeSingle()
  }
  // Site and metering point must belong to this company and this customer; a
  // reference to another customer's site or point resolves to nothing.
  const [companyResult, siteResult, pointResult, contractResult] = await Promise.all([
    supabaseService.from('companies').select('id,name,support_email,primary_contact_email,customer_portal_url,branding').eq('id', input.companyId).maybeSingle(),
    siteId && UUID.test(siteId)
      ? supabaseService.from('customer_sites').select('id,facility_id,street,postal_code,city')
        .eq('company_id', input.companyId).eq('customer_id', input.customerId).eq('id', siteId).maybeSingle()
      : Promise.resolve(none),
    meteringPointId
      ? supabaseService.from('metering_points').select('id,metering_point_id,ediel_metering_point_id,meter_point_id')
        .eq('company_id', input.companyId).eq('customer_id', input.customerId).eq('id', meteringPointId).maybeSingle()
      : Promise.resolve(none),
    contractQuery(),
  ])
  // The supply period follows the event's metering point, else the agreement's.
  // Supply periods have no site column: with only a site known, use that site's
  // metering points and never fall back to another site's newest period.
  const periodMeteringPointId = meteringPointId ?? clean(record(contractResult.data).metering_point_id)
  let periodPointIds: string[] | null = periodMeteringPointId ? [periodMeteringPointId] : null
  let sitePointResult: { error: { code?: string } | null } = { error: null }
  if (!periodPointIds && siteId) {
    if (UUID.test(siteId)) {
      const sitePoints = await supabaseService.from('metering_points').select('id').eq('company_id', input.companyId)
        .eq('customer_id', input.customerId).or(`site_id.eq.${siteId},customer_site_id.eq.${siteId}`)
      sitePointResult = sitePoints
      periodPointIds = ((sitePoints.data ?? []) as JsonRecord[]).map(row => clean(row.id)).filter((id): id is string => Boolean(id))
    } else {
      periodPointIds = []
    }
  }
  const periodBase = supabaseService.from('customer_supply_periods').select('id,start_date,status').eq('company_id', input.companyId).eq('customer_id', input.customerId)
  const periodResult = periodPointIds?.length === 0
    ? none
    : await (periodPointIds ? periodBase.in('metering_point_id', periodPointIds) : periodBase)
      .order('start_date', { ascending: false }).limit(1).maybeSingle()
  for (const result of [companyResult, siteResult, pointResult, contractResult, sitePointResult, periodResult]) {
    if (result.error && !['42P01', '42703', 'PGRST204', 'PGRST205'].includes(result.error.code ?? '')) throw result.error
  }

  const company = record(companyResult.data)
  const site = record(siteResult.data)
  const point = record(pointResult.data)
  const contract = record(contractResult.data)
  const period = record(periodResult.data)
  const payload = input.payload ?? {}
  const branding = record(company.branding)
  const companyName = clean(company.name) ?? 'elbolaget'
  const supportEmail = clean(company.support_email) ?? clean(company.primary_contact_email) ?? ''
  const customerName = clean(customer.full_name) ?? clean(customer.company_name) ?? email
  const firstName = firstNameFrom({
    payload,
    fullName: clean(customer.full_name),
    companyName: clean(customer.company_name),
    fallback: customerName,
  })
  const startDate = clean(payload.start_date) ?? clean(payload.startDate) ?? clean(period.start_date) ?? clean(contract.starts_at) ?? ''
  const portalUrl = strictHttpsUrl(company.customer_portal_url) ?? strictHttpsUrl(branding.customer_portal_url) ?? ''
  const cancellationDeadline = withdrawalDeadlineDay(
    clean(payload.cancellation_deadline)
    ?? clean(payload.withdrawal_deadline_at)
    ?? clean(contract.withdrawal_deadline_at),
  )
  const caseMessage = lifecycleCaseMessage(input.eventType, payload)

  const result = await triggerEmailEvent({
    companyId: input.companyId,
    customerId: input.customerId,
    // Only a site or metering point that resolved for this customer is logged.
    siteId: clean(site.id),
    meteringPointId: clean(point.id),
    eventKey,
    to: email,
    adminTo: supportEmail || null,
    variables: {
      company_name: companyName,
      customer_name: customerName,
      first_name: firstName,
      customer_number: clean(customer.customer_number) ?? '',
      facility_id: clean(site.facility_id) ?? clean(payload.facility_id) ?? '',
      metering_point_id: clean(point.metering_point_id) ?? clean(point.ediel_metering_point_id) ?? clean(point.meter_point_id) ?? clean(payload.metering_point_id) ?? '',
      contract_name: clean(contract.contract_name) ?? 'Elavtal',
      contract_number: clean(contract.contract_number) ?? '',
      start_date: startDate,
      support_email: supportEmail,
      portal_url: portalUrl,
      cancellation_deadline: cancellationDeadline,
      case_message: caseMessage,
      case_subject: clean(payload.case_subject) ?? clean(payload.caseSubject) ?? 'Komplettering krävs',
    },
    idempotencyKey: `customer_lifecycle:${input.sourceEventId}:${eventKey}`,
    metadata: {
      ...payload,
      // The resolved, scoped fields win over anything in the payload. Only an
      // agreement that resolved for this company and customer is recorded.
      source_event_id: input.sourceEventId,
      source_event_type: input.eventType,
      contract_id: clean(contract.id),
      supply_period_id: clean(period.id),
      email_variable_contract: eventKey,
    },
  })

  const rows = Array.isArray(result)
    ? result.filter((item) => Boolean(item) && typeof item === 'object').map((item) => item as unknown as JsonRecord)
    : []
  const queued = rows.some((row) => row.ok === true || row.queued === true || clean(row.status) === 'queued' || clean(row.status) === 'sent')
  const skippedReason = queued
    ? undefined
    : rows.map((row) => clean(row.reason) ?? clean(row.error)).find(Boolean) ?? 'notification_not_queued'
  return { queued, eventKey, ...(skippedReason ? { skippedReason } : {}) }
}
