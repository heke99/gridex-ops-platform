import { loadLinkedWebsiteSwitch } from '@/lib/website/switchStatus'
import { supabaseService } from '@/lib/supabase/service'
import { buildTenantCheckoutResult, SIGN_CONTRACT_NEXT_STEP } from '@/lib/website/publicCheckoutResult'
import { applicationDetailsWithheld } from '@/lib/website/portalAccess'
import type { Database } from '@/supabase/database.types'

type JsonRecord = Record<string, unknown>
type QueryResult<T> = { data: T | null; error: { code?: string; message?: string } | null }

type ApplicationRow = {
  id: string
  company_id: string
  application_number: string
  customer_number: string | null
  customer_id: string | null
  customer_site_id: string | null
  metering_point_id: string | null
  contract_id: string | null
  status: string | null
  next_step: string | null
  response_payload: JsonRecord | null
  updated_at: string | null
}

type WorkflowRow = {
  id: string
  state: string | null
  next_action: string | null
  failure_code: string | null
  last_job_id: string | null
  updated_at: string | null
}

type SupplyPeriodRow = Pick<Database['public']['Tables']['customer_supply_periods']['Row'],
  'status' | 'start_date' | 'created_at' | 'updated_at'>

type JobRow = {
  id: string
  first_blocker_code: string | null
  status: string | null
  attempts: number | null
  max_attempts: number | null
  run_after: string | null
  completed_at: string | null
  last_error_code: string | null
  last_error_message: string | null
  last_error: string | null
  updated_at: string | null
}

type CommunicationRow = {
  id: string
  event_key: string | null
  status: string | null
  error_message: string | null
  sent_at: string | null
  delivered_at: string | null
  bounced_at: string | null
  failed_at: string | null
  created_at: string | null
}

type EmailOutboxRow = {
  communication_log_id: string | null
  status: string | null
  attempts: number | null
  max_attempts: number | null
  next_attempt_at: string | null
  last_error: string | null
  failure_reason: string | null
  blocked_reason: string | null
  blocked_at: string | null
  sent_at: string | null
  failed_at: string | null
  updated_at: string | null
}

type EventOutboxRow = {
  status: string | null
  attempts: number | null
  max_attempts: number | null
  available_at: string | null
  sent_at: string | null
  failed_at: string | null
  last_error: string | null
  payload: JsonRecord | null
  updated_at: string | null
}

type WebhookDeliveryRow = {
  status: string | null
  attempts: number | null
  max_attempts: number | null
  next_attempt_at: string | null
  delivered_at: string | null
  failed_at: string | null
  failure_reason: string | null
  updated_at: string | null
}

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function numberValue(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function schemaMissing(error: unknown): boolean {
  const row = error as { code?: string; message?: string } | null
  return (
    ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(row?.code ?? '') ||
    /does not exist|schema cache|column .* does not exist/i.test(row?.message ?? '')
  )
}

function newest(...values: Array<string | null | undefined>): string | null {
  return values.filter((value): value is string => Boolean(clean(value))).sort().at(-1) ?? null
}

function earliest(...values: Array<string | null | undefined>): string | null {
  return values.filter((value): value is string => Boolean(clean(value))).sort().at(0) ?? null
}

function mapExternalStatus(input: {
  applicationStatus: string | null
  workflowState: string | null
  switchStatus: string | null
  supplyStatus: string | null
  jobStatus: string | null
}) {
  const workflow = input.workflowState ?? ''
  const supplierSwitch = input.switchStatus ?? ''
  const job = input.jobStatus ?? ''

  if (input.supplyStatus === 'active' || workflow === 'supply_active' || workflow === 'completed') return 'completed'
  if (['rejected', 'cancelled'].includes(supplierSwitch) || workflow === 'validation_failed' || input.applicationStatus === 'rejected') return 'rejected'
  if (['failed', 'dead_letter', 'delivery_uncertain'].includes(job) || ['failed', 'error'].includes(supplierSwitch) || workflow === 'failed' || input.applicationStatus === 'failed') return 'failed'
  if (['manual_review', 'facility_information_required', 'facility_response_needs_review', 'switch_blocked', 'switch_rejected'].includes(workflow) || job === 'needs_review' || job === 'blocked') return 'needs_customer_information'
  if (['queued', 'running', 'waiting_response'].includes(job)) return 'processing'
  if (input.applicationStatus === 'accepted' || workflow === 'canonical_data_committed') return 'accepted'
  return 'processing'
}

export class WebsiteCustomerApplicationStatusError extends Error {
  constructor(public code: string, public status: number, message: string) {
    super(message)
  }
}

function assertQuery<T>(result: QueryResult<T>, component: string): T | null {
  if (!result.error) return result.data
  if (schemaMissing(result.error)) {
    throw new WebsiteCustomerApplicationStatusError(
      'application_status_schema_not_ready',
      503,
      `Databasschemat för ${component} är inte synkroniserat.`,
    )
  }
  throw result.error
}

async function loadCorrelatedSupply(application: ApplicationRow) {
  const { customer_id: customerId, contract_id: contractId, metering_point_id: meterId } = application
  if (!customerId || !contractId) return null

  const canonicalMatch = `customer_contract_id.eq.${contractId}`
  const legacyMatch = `contract_id.eq.${contractId}`
  // The alias trigger mirrors new rows. A historical row may have one missing alias.
  const query = supabaseService
    .from('customer_supply_periods')
    .select('status,start_date,created_at,updated_at')
    .eq('company_id', application.company_id)
    .eq('customer_id', customerId)
    .or([
      `and(${canonicalMatch},or(${legacyMatch},contract_id.is.null))`,
      `and(customer_contract_id.is.null,${legacyMatch})`,
    ].join(','))
  if (meterId) query.eq('metering_point_id', meterId)

  const result = await query.order('start_date', { ascending: false }).order('id', { ascending: false }).limit(50)
  const rows = assertQuery(result as QueryResult<SupplyPeriodRow[]>, 'försörjningsperiod') ?? []
  // Keep start date and ID order when the two update timestamps are equal.
  return rows.sort((a, b) =>
    (b.updated_at ?? b.created_at ?? '').localeCompare(a.updated_at ?? a.created_at ?? ''),
  )[0] ?? null
}

function summarizeCommunication(logs: CommunicationRow[], outbox: EmailOutboxRow[]) {
  const outboxByLog = new Map(outbox.map((row) => [clean(row.communication_log_id), row]))
  const entries = logs.map((log) => {
    const queued = outboxByLog.get(log.id)
    const logStatus = clean(log.status)
    const queueStatus = clean(queued?.status)
    const status = ['delivered', 'bounced', 'complained'].includes(logStatus ?? '')
      ? logStatus as string
      : queueStatus ?? logStatus ?? 'unknown'
    return {
      event_type: clean(log.event_key),
      status,
      occurred_at: newest(
        log.delivered_at,
        log.sent_at,
        log.bounced_at,
        log.failed_at,
        queued?.blocked_at,
        queued?.sent_at,
        queued?.failed_at,
        queued?.updated_at,
        log.created_at,
      ),
      message:
        clean(log.error_message) ??
        clean(queued?.last_error) ??
        clean(queued?.failure_reason) ??
        clean(queued?.blocked_reason),
    }
  })
  const statusSet = new Set(entries.map((entry) => entry.status))
  return {
    pending: ['queued', 'processing', 'delivery_uncertain'].some((status) => statusSet.has(status)),
    source_of_truth: 'tenant_email_outbox+communication_logs',
    triggered: entries,
    queued: entries.filter((entry) => ['queued', 'processing'].includes(entry.status)),
    sent: entries.filter((entry) => ['sent', 'delivered'].includes(entry.status)),
    failed: entries.filter((entry) => ['failed', 'bounced', 'complained', 'cancelled', 'dead_letter', 'delivery_uncertain', 'blocked_tenant_state'].includes(entry.status)),
  }
}

function summarizeWebhook(
  deliveries: WebhookDeliveryRow[],
  fanoutJobs: EventOutboxRow[],
  hasEvents: boolean,
) {
  // API-146: both workers claim scheduled attempts only in these states.
  const retryStatuses = ['queued', 'failed']
  const deliveryStatuses = deliveries.map((row) => clean(row.status) ?? 'unknown')
  const fanoutStatuses = fanoutJobs.map((row) => clean(row.status) ?? 'unknown')
  const failedDeliveries = deliveries.filter((row) =>
    ['failed', 'dead_letter', 'delivery_uncertain', 'blocked_tenant_state'].includes(clean(row.status) ?? ''),
  )
  const failedFanout = fanoutJobs.filter((row) => ['failed', 'dead_letter'].includes(clean(row.status) ?? ''))
  const pending =
    deliveryStatuses.some((status) => ['queued', 'processing', 'delivery_uncertain', 'blocked_tenant_state'].includes(status)) ||
    fanoutStatuses.some((status) => ['queued', 'processing', 'failed'].includes(status))
  const delivered = deliveryStatuses.filter((status) => status === 'sent').length
  const fanoutDeliveryCount = fanoutJobs.reduce((sum, row) => {
    const value = row.payload?.delivery_count
    return sum + (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  }, 0)
  const failed = failedDeliveries.length + failedFanout.length
  const status = !hasEvents
    ? 'not_triggered'
    : failed > 0
      ? 'failed'
      : pending
        ? 'pending'
        : delivered > 0
          ? 'sent'
          : fanoutJobs.length > 0 && fanoutStatuses.every((value) => value === 'sent') && fanoutDeliveryCount === 0
            ? 'not_configured'
            : 'pending'

  return {
    status,
    fanout_status: failedFanout.length > 0
      ? 'failed'
      : fanoutStatuses.some((value) => ['queued', 'processing', 'failed'].includes(value))
        ? 'pending'
        : fanoutJobs.length > 0
          ? 'completed'
          : 'not_started',
    queued: deliveryStatuses.filter((value) => ['queued', 'processing'].includes(value)).length,
    sent: delivered,
    failed,
    attempts:
      deliveries.reduce((sum, row) => sum + numberValue(row.attempts), 0) +
      fanoutJobs.reduce((sum, row) => sum + numberValue(row.attempts), 0),
    next_retry_at: earliest(
      ...deliveries.filter((row) => retryStatuses.includes(clean(row.status) ?? '')).map((row) => row.next_attempt_at),
      ...fanoutJobs.filter((row) => retryStatuses.includes(clean(row.status) ?? '')).map((row) => row.available_at),
    ),
    last_error:
      clean(failedDeliveries.at(0)?.failure_reason) ??
      clean(failedFanout.at(0)?.last_error),
    updated_at: newest(
      ...deliveries.map((row) => row.updated_at ?? row.delivered_at ?? row.failed_at),
      ...fanoutJobs.map((row) => row.updated_at ?? row.sent_at ?? row.failed_at),
    ),
  }
}

// API-145: counters and status must cover every row, not a newest-first sample.
// Pages stay below the PostgREST max-rows cap and the total read is bounded.
const ACTIVITY_PAGE_SIZE = 500
const ACTIVITY_MAX_PAGES = 40
const EVENT_ID_CHUNK = 100

async function readAllPages<T>(
  page: (from: number, to: number) => PromiseLike<QueryResult<T[]>>,
  component: string,
): Promise<T[]> {
  const rows: T[] = []
  for (let index = 0; index < ACTIVITY_MAX_PAGES; index += 1) {
    const from = index * ACTIVITY_PAGE_SIZE
    const batch = assertQuery(await page(from, from + ACTIVITY_PAGE_SIZE - 1), component) ?? []
    rows.push(...batch)
    if (batch.length < ACTIVITY_PAGE_SIZE) return rows
  }
  // Fail closed instead of reporting a status computed from a truncated sample.
  throw new WebsiteCustomerApplicationStatusError(
    'application_status_activity_too_large',
    503,
    `Underlaget för ${component} är för stort för en statusläsning.`,
  )
}

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = []
  for (let index = 0; index < values.length; index += size) result.push(values.slice(index, index + size))
  return result
}

async function loadWebhookSummary(companyId: string, applicationId: string) {
  const domainEvents = await readAllPages<{ id: string }>((from, to) => supabaseService.from('domain_events').select('id')
    .eq('company_id', companyId).eq('aggregate_type', 'website_customer_application').eq('aggregate_id', applicationId)
    .order('id', { ascending: true }).range(from, to) as PromiseLike<QueryResult<Array<{ id: string }>>>, 'domänhändelser')
  const eventChunks = chunks(domainEvents.map((row) => row.id), EVENT_ID_CHUNK)
  const [deliveryChunks, fanoutChunks] = await Promise.all([
    Promise.all(eventChunks.map((eventIds) => readAllPages<WebhookDeliveryRow>((from, to) => supabaseService
      .from('webhook_deliveries')
      .select('status,attempts,max_attempts,next_attempt_at,delivered_at,failed_at,failure_reason,updated_at')
      .eq('company_id', companyId)
      .in('domain_event_id', eventIds)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to) as PromiseLike<QueryResult<WebhookDeliveryRow[]>>, 'webhookleveranser'))),
    Promise.all(eventChunks.map((eventIds) => readAllPages<EventOutboxRow>((from, to) => supabaseService
      .from('event_outbox')
      .select('status,attempts,max_attempts,available_at,sent_at,failed_at,last_error,payload,updated_at')
      .eq('company_id', companyId)
      .in('domain_event_id', eventIds)
      .eq('destination_type', 'webhook')
      .eq('destination_key', 'webhook_fanout_v1')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to) as PromiseLike<QueryResult<EventOutboxRow[]>>, 'webhook fan-out'))),
  ])
  const webhookDeliveries = deliveryChunks.flat()
  const webhookFanoutJobs = fanoutChunks.flat()

  return summarizeWebhook(webhookDeliveries, webhookFanoutJobs, domainEvents.length > 0)
}

export async function loadWebsiteCustomerApplicationStatus(input: {
  companyId: string
  applicationNumber: string
  includeWebhookDiagnostics?: boolean
}) {
  // API-139: the workflow is embedded in the application read (one round trip).
  // The embedded rows are filtered to the tenant and re-checked below.
  const applicationResult = await supabaseService
    .from('website_customer_applications')
    .select('id,company_id,application_number,customer_number,customer_id,customer_site_id,metering_point_id,contract_id,status,next_step,response_payload,updated_at,workflow:customer_application_workflows!customer_application_workflows_customer_application_id_fkey(id,company_id,state,next_action,failure_code,last_job_id,updated_at)')
    .eq('company_id', input.companyId)
    .eq('application_number', input.applicationNumber)
    .eq('workflow.company_id', input.companyId)
    .maybeSingle()
  const embedded = assertQuery(applicationResult as QueryResult<ApplicationRow & { workflow?: Array<WorkflowRow & { company_id?: string }> | null }>, 'kundansökan')
  if (!embedded) throw new WebsiteCustomerApplicationStatusError('application_not_found', 404, 'Kundansökan hittades inte.')
  const { workflow: workflowRows, ...application } = embedded
  const tenantWorkflows = (workflowRows ?? []).filter((row) => row.company_id === input.companyId)
  // (company_id, customer_application_id) is unique; more than one row is a corrupt read.
  if (tenantWorkflows.length > 1) throw new Error('Multiple workflows for one website customer application')
  const workflow: WorkflowRow | null = tenantWorkflows[0] ?? null

  const jobFields = 'id,status,attempts,max_attempts,run_after,completed_at,last_error_code,last_error_message,last_error,updated_at,first_blocker_code:result->blockers->0->>code'
  const [switchRow, supplyRow, contractResult, jobResult, communicationResult, webhook, withheld] = await Promise.all([
    loadLinkedWebsiteSwitch(application).catch(error => assertQuery({ data: null, error }, 'leverantörsbyte')),
    loadCorrelatedSupply(application),
    application.contract_id
      ? supabaseService.from('customer_contracts').select('status,contract_number,signed_at,withdrawal_deadline_at,signature_snapshot_sha256,updated_at').eq('company_id', input.companyId).eq('id', application.contract_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    workflow?.id
      ? supabaseService.from('customer_operation_jobs').select(jobFields).eq('company_id', input.companyId).eq('workflow_id', workflow.id).eq('job_type', 'customer_application_continuation').order('created_at', { ascending: false }).limit(1).maybeSingle()
      // API-141: the expression equality matches the partial continuation index; containment stays as a guard.
      : supabaseService.from('customer_operation_jobs').select(jobFields).eq('company_id', input.companyId).eq('payload->>application_id', application.id).contains('payload', { application_id: application.id }).eq('job_type', 'customer_application_continuation').order('created_at', { ascending: false }).limit(1).maybeSingle(),
    // API-140: the expression equality matches communication_logs_application_metadata_idx.
    // API-144: read the newest window so the latest outcome is never cut off.
    supabaseService.from('communication_logs').select('id,event_key,status,error_message,sent_at,delivered_at,bounced_at,failed_at,created_at').eq('company_id', input.companyId).eq('metadata->>application_id', application.id).contains('metadata', { application_id: application.id }).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(50),
    input.includeWebhookDiagnostics === false ? null : loadWebhookSummary(input.companyId, application.id),
    // Without a customer there are no numbers to withhold.
    application.customer_id
      ? applicationDetailsWithheld({ companyId: input.companyId, applicationId: application.id, answer: application.response_payload })
      : true,
  ])

  const contract = assertQuery(contractResult as QueryResult<JsonRecord>, 'kundavtal') ?? {}
  const job = assertQuery(jobResult as QueryResult<JobRow>, 'fortsättningsjobb')
  // Present the newest window in chronological order, as before.
  const communicationLogs = (assertQuery(communicationResult as QueryResult<CommunicationRow[]>, 'kommunikationslogg') ?? []).reverse()

  const communicationLogIds = communicationLogs.map((row) => row.id)
  const outboxResult = communicationLogIds.length > 0
    ? await supabaseService.from('tenant_email_outbox').select('communication_log_id,status,attempts,max_attempts,next_attempt_at,last_error,failure_reason,blocked_reason,blocked_at,sent_at,failed_at,updated_at').eq('company_id', input.companyId).in('communication_log_id', communicationLogIds)
    : { data: [], error: null }
  const outbox = assertQuery(outboxResult as QueryResult<EmailOutboxRow[]>, 'e-postkö') ?? []

  const response = application.response_payload ?? {}
  const workflowState = clean(workflow?.state)
  const supplierSwitchStatus = clean(switchRow?.status) ?? 'unknown'
  const supplyStatus = clean(supplyRow?.status)
  const recordedNextStep = clean(workflow?.next_action) ?? clean(application.next_step)
  // The application waits for the signing link until the contract is signed; the stored step is not
  // changed by the signature, so the contract's own status decides.
  const signatureStep = recordedNextStep === SIGN_CONTRACT_NEXT_STEP || clean(application.next_step) === SIGN_CONTRACT_NEXT_STEP
  const contractSigned = Boolean(clean(contract.signed_at))
  const awaitingSignature = signatureStep && ['draft', 'pending_signature', 'signature_failed'].includes(clean(contract.status) ?? '')
  const mappedStatus = mapExternalStatus({
    applicationStatus: clean(application.status),
    workflowState: signatureStep && contractSigned ? null : workflowState,
    switchStatus: supplierSwitchStatus,
    supplyStatus,
    jobStatus: signatureStep && contractSigned ? null : clean(job?.status),
  })
  const externalStatus = awaitingSignature && !['rejected', 'failed'].includes(mappedStatus) ? 'needs_customer_information' : mappedStatus
  const jobError = clean(job?.last_error_message) ?? clean(job?.last_error) ?? clean(job?.last_error_code)
  const workflowFailure = clean(workflow?.failure_code)
  const meteringPointMissing = externalStatus === 'needs_customer_information' &&
    workflowState === 'switch_blocked' &&
    recordedNextStep === 'blocked' &&
    application.metering_point_id === null &&
    job?.id === workflow?.last_job_id &&
    job?.status === 'needs_review' &&
    job.first_blocker_code === 'metering_point_missing'
  const nextStep = awaitingSignature ? SIGN_CONTRACT_NEXT_STEP
    : signatureStep && contractSigned ? 'automatic_processing'
      : meteringPointMissing ? 'provide_facility_information' : recordedNextStep
  const communication = summarizeCommunication(communicationLogs, outbox)
  const checkout = buildTenantCheckoutResult({
    applicationNumber: application.application_number,
    applicationStatus: externalStatus,
    // The contract number contains the customer number.
    contractNumber: withheld ? null : contract.contract_number,
    contractStatus: contract.status,
    signedAt: contract.signed_at,
    withdrawalDeadlineAt: contract.withdrawal_deadline_at,
    signatureSnapshotSha256: contract.signature_snapshot_sha256,
    canSendAgreementConfirmation: ['signed', 'active'].includes(clean(contract.status) ?? ''),
    communication,
    automationStatus: clean(job?.status),
    missingCustomerAction: externalStatus === 'needs_customer_information',
    nextStep,
  })

  return {
    application_number: application.application_number,
    status: externalStatus,
    stage: workflowState ?? clean(job?.status) ?? clean(application.status) ?? 'processing',
    customer_number: withheld ? null : clean(application.customer_number) ?? clean(response.customer_number),
    contract_number: withheld ? null : clean(contract.contract_number),
    contract_status: clean(contract.status),
    signed_at: clean(contract.signed_at),
    withdrawal_deadline_at: clean(contract.withdrawal_deadline_at),
    signature_snapshot_sha256: clean(contract.signature_snapshot_sha256),
    supplier_switch_status: supplierSwitchStatus,
    supply_status: supplyStatus,
    requested_start_date: clean(switchRow?.requested_start_date),
    confirmed_start_date: clean(switchRow?.confirmed_start_date) ?? clean(supplyRow?.start_date),
    missing_customer_action: externalStatus === 'needs_customer_information',
    next_step: nextStep,
    blocking_reason: workflowFailure ?? jobError ?? (meteringPointMissing ? 'metering_point_missing' : null),
    automation: {
      status: clean(job?.status) ?? 'not_started',
      attempts: numberValue(job?.attempts),
      max_attempts: numberValue(job?.max_attempts),
      next_retry_at: ['queued', 'running'].includes(clean(job?.status) ?? '') ? clean(job?.run_after) : null,
      completed_at: clean(job?.completed_at),
      last_error: jobError,
    },
    communication,
    checkout,
    ...(webhook ? { webhook } : {}),
    updated_at: newest(
      workflow?.updated_at,
      job?.updated_at,
      clean(contract.updated_at),
      clean(switchRow?.updated_at),
      clean(supplyRow?.updated_at),
      application.updated_at,
      // API-147: recorded email and webhook changes in this sample also move the timestamp.
      ...communication.triggered.map((entry) => entry.occurred_at),
      webhook?.updated_at,
    ),
  }
}
