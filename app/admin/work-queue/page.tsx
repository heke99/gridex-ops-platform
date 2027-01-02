import { adminProblem } from '@/lib/admin/adminProblem'
import { formatSwedishTime } from '@/lib/time/swedishTime'
import { readAllRows, readByIds } from '@/lib/db/completeRead'
import { queueAdvice } from '@/lib/admin/operatorReadAdvice'
import { isUuid } from '@/lib/validation/uuid'
import {
  ACTIVE_SUPPLY_END_TASK_STATUSES, SUPPLY_END_REVIEW_READ, SUPPLY_END_TASK_CONFIRMATION_COPY,
  SUPPLY_END_TASK_REVIEW_COPY, SUPPLY_END_TASK_TYPE, finalInvoiceDeadline, SUPPLY_END_TASK_UNVERIFIED_COPY,
  WORK_QUEUE_TASK_STATUSES, readSupplyEndTaskReviewIds,
} from '@/lib/admin/supplyEndTaskReview'
import { formatE66ImportProgress, readE66ImportProgress } from '@/lib/ediel/operations/e66ImportProgress'
import { readFacilityRequestDiagnostics } from '@/lib/customers/facilityRequestDiagnostics'
import { workQueueCustomerHref } from './customerHref'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { canOpenCustomerDetail, getAdminPageRequirement, hasPermissionRequirement } from '@/lib/admin/accessModel'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { listCompanyWorkQueue } from '@/lib/performance/companySummaries'
import { InvalidReadModelResponseError, readResult, type ReadResult } from '@/lib/read-models/readResult'
import type { SupabaseClient } from '@supabase/supabase-js'
import { formatStatusLabel } from '@/lib/ui/format'
import { plainStaffText } from '@/lib/ui/plainStaffText'
import { readEdielProcessNextActions, type EdielProcessNextAction } from '@/lib/ediel/operations/processNextAction'
import { infoRequestProcessQueueState } from '@/lib/customer-operations/infoRequestProcessQueue'
import {
  OPERATION_NON_TERMINAL_STATUS_FILTER,
  isOperationActionRequired,
  operationActionStatusLabel,
  operationTypeLabel,
} from '@/lib/operations/actionableStatus'

export const dynamic = 'force-dynamic'

type ActiveCustomer = {
  id: string
  company_id: string
  customer_number: string | null
  full_name: string | null
  first_name: string | null
  last_name: string | null
  company_name: string | null
  email: string | null
  status: string | null
  source: string | null
  created_at: string | null
}

function customerRows(data: unknown, companyId: string | null, requestedIds?: readonly string[]): ActiveCustomer[] {
  if (!Array.isArray(data)) throw new InvalidReadModelResponseError()
  const requested = requestedIds ? new Set(requestedIds) : null
  for (const row of data) {
    if (!row || typeof row !== 'object' || Array.isArray(row)
      || typeof row.id !== 'string' || !row.id.trim()
      || typeof row.company_id !== 'string' || !row.company_id.trim()
      || (companyId !== null && row.company_id !== companyId)
      || (requested && !requested.has(row.id))) {
      throw new InvalidReadModelResponseError()
    }
  }
  return data as ActiveCustomer[]
}

/** Bolagets egna uppgifter, till exempel ett meddelande som inte har sänts, kan sakna kund. */
const TABLES_WITHOUT_CUSTOMER = ['customer_operation_tasks', 'grid_owner_information_requests']
const COMPANY_LABEL = 'Bolagets uppgift'

function operationRows<T>(data: unknown, customerRequired = true): T[] {
  if (!Array.isArray(data)) throw new InvalidReadModelResponseError()
  for (const row of data) {
    if (!row || typeof row !== 'object' || Array.isArray(row)
      || typeof row.id !== 'string' || !row.id.trim()
      || !(typeof row.customer_id === 'string' && row.customer_id.trim() || (!customerRequired && row.customer_id === null))) {
      throw new InvalidReadModelResponseError()
    }
  }
  return data as T[]
}

type QueueItem = {
  id: string
  companyId: string
  automationSource?: 'event' | 'job'
  operationId?: string | null
  taskCompanyId?: string
  isSupplyEndTask?: boolean
  finalInvoice?: { text: string; urgent: boolean } | null
  supplyEndReviewRequired?: boolean
  actionRequired?: boolean | null
  source: string
  customerId: string
  customerLabel: string
  title: string
  description: string
  technicalDetail?: string | null
  status: string
  priority: 'low' | 'normal' | 'high' | 'critical'
  createdAt: string | null
  href: string
  actionLabel: string
}

const HIDDEN_CUSTOMER_STATUSES = ['archived', 'deleted', 'deleted_test_only', 'pending_deletion']

function formatDate(value: string | null | undefined) {
  if (!value) return '—'
  try {
    return formatSwedishTime(value, { dateStyle: 'medium', timeStyle: 'short' })
  } catch {
    return '—'
  }
}

function customerLabel(customer: ActiveCustomer): string {
  const name =
    customer.company_name?.trim() ||
    customer.full_name?.trim() ||
    [customer.first_name, customer.last_name].filter(Boolean).join(' ').trim() ||
    customer.email?.trim() ||
    customer.customer_number?.trim()

  return name || 'Kund utan namn'
}

function normalizePriority(value: unknown): QueueItem['priority'] {
  const normalized = String(value ?? '').toLowerCase()
  if (normalized === 'critical' || normalized === 'high' || normalized === 'low') return normalized
  return 'normal'
}

function priorityTone(priority: QueueItem['priority']) {
  if (priority === 'critical') return 'border-red-200 bg-red-50 text-red-800'
  if (priority === 'high') return 'border-amber-200 bg-amber-50 text-amber-900'
  if (priority === 'low') return 'border-slate-200 bg-slate-50 text-slate-700'
  return 'border-emerald-200 bg-emerald-50 text-emerald-800'
}

function rankPriority(priority: QueueItem['priority']) {
  return { critical: 4, high: 3, normal: 2, low: 1 }[priority]
}

type OperationEventActionRow = {
  id: string
  company_id: string
  customer_id: string
  operation_id: string | null
  title: string
  message: string
  status: string
  action_required: boolean
  severity: string
  action_url: string | null
  occurred_at: string | null
}

async function loadOperationEventActions(supabase: SupabaseClient, companyId: string | null): Promise<OperationEventActionRow[]> {
  return operationRows<OperationEventActionRow>(await readAllRows((from, to) => {
    let query = supabase
      .from('customer_operation_events')
      .select('id, company_id, customer_id, operation_id, title, message, status, action_required, severity, action_url, occurred_at')
      .eq('action_required', true)
    if (companyId) query = query.eq('company_id', companyId)
    return query.order('occurred_at', { ascending: false }).order('id', { ascending: true }).range(from, to)
  }))
}

type OperationJobActionRow = {
  id: string
  company_id: string
  customer_id: string
  operation_id: string | null
  job_type: string
  status: string
  last_error: string | null
  created_at: string | null
}

async function loadOperationJobActions(supabase: SupabaseClient, companyId: string | null): Promise<OperationJobActionRow[]> {
  return operationRows<OperationJobActionRow>(await readAllRows((from, to) => {
    let query = supabase
      .from('customer_operation_jobs')
      .select('id, company_id, customer_id, operation_id, job_type, status, last_error, created_at')
      .or(OPERATION_NON_TERMINAL_STATUS_FILTER)
    if (companyId) query = query.eq('company_id', companyId)
    return query.order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, to)
  }))
}

async function loadCustomersByIds(supabase: SupabaseClient, companyId: string | null, customerIds: string[]): Promise<ActiveCustomer[]> {
  if (customerIds.length === 0) return []
  const ids = [...new Set(customerIds)]
  const rows: ActiveCustomer[] = []
  for (let batch = 0; batch < ids.length; batch += 100) {
    const requestedIds = ids.slice(batch, batch + 100)
    let read = 0
    while (read < requestedIds.length) {
      let query = supabase.from('customers')
        .select('id, company_id, customer_number, full_name, first_name, last_name, company_name, email, status, source, created_at', { count: 'exact' })
        .in('id', requestedIds).order('id', { ascending: true }).range(read, requestedIds.length - 1)
      if (companyId) query = query.eq('company_id', companyId)
      const { data, error, count } = await query
      if (error) throw error
      if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > requestedIds.length) throw new InvalidReadModelResponseError()
      const page = customerRows(data, companyId, requestedIds)
      rows.push(...page)
      read += page.length
      if (read >= count) break
      if (!page.length) throw new InvalidReadModelResponseError()
    }
  }
  return rows
}

// An operation ID can be reused by different customers, even in one company.
function operationKey(companyId: string, customerId: string, operationId?: string | null) {
  return companyId && customerId && textValue(operationId)
    ? JSON.stringify(['operation', companyId, customerId, operationId])
    : null
}

function sourceKey(item: QueueItem) {
  return JSON.stringify(['source', item.companyId, item.customerId, item.source, item.id])
}

// OPS-1711-65: merge summary and direct reads of the same customer's source
// object before grouping by operation.
function mergeSourceRepresentations(items: QueueItem[]): QueueItem[] {
  const bySource = new Map<string, QueueItem>()
  for (const item of items) {
    const key = sourceKey(item)
    const current = bySource.get(key)
    bySource.set(key, current ? { ...current, ...item, operationId: item.operationId ?? current.operationId } : item)
  }
  return [...bySource.values()]
}

function consolidateActionItems(items: QueueItem[]): QueueItem[] {
  const byOperation = new Map<string, QueueItem>()
  for (const item of mergeSourceRepresentations(items).filter(isOperationActionRequired)) {
    const key = operationKey(item.companyId, item.customerId, item.operationId) ?? sourceKey(item)
    const current = byOperation.get(key)
    // Priority decides first; time only breaks ties between equal priorities, so a
    // newer normal action cannot hide an older critical blocker (OPS-1711-66).
    const priorityDelta = current ? rankPriority(item.priority) - rankPriority(current.priority) : 1
    if (!current || priorityDelta > 0 || (priorityDelta === 0 && new Date(item.createdAt ?? 0).getTime() > new Date(current.createdAt ?? 0).getTime())) {
      byOperation.set(key, item)
    }
  }
  return [...byOperation.values()]
}


function textValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function dateValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function taskTypeLabel(value: unknown): string {
  return operationTypeLabel(value)
}

// Summeringsvyn ersätter understreck med blanksteg när en rubrik saknas.
// Översätt kända uppgiftstyper men lämna handläggarens egen text intakt.
function queueLabel(text: string): string {
  const key = text.trim().replaceAll(' ', '_')
  return operationTypeLabel(key, /^[a-z0-9]+(?:_[a-z0-9]+)+$/i.test(text)
    ? 'Öppna ärendet och kontrollera uppgifterna.' : text)
}

function requestQueueDescription(status: string, fallback: string): string {
  switch (status) {
    case 'missing_authorization':
    case 'route_missing':
    case 'negative_aperak':
    case 'missing_binding_info':
    case 'missing_termination_info':
    case 'blocked_missing_poa':
    case 'blocked_missing_grid_owner_contact':
    case 'blocked_missing_manual_mailbox':
    case 'delivery_uncertain':
      return `${operationActionStatusLabel(status)}.`
    default:
      return fallback
  }
}

async function countVisibleCustomers(supabase: SupabaseClient, companyId: string | null): Promise<number> {
  let query = supabase
    .from('customers')
    .select('id, company_id', { count: 'exact' })
    .not('company_id', 'is', null)
    .or('source.is.null,source.neq.ediel_portal_test')
    .or(`status.is.null,status.not.in.(${HIDDEN_CUSTOMER_STATUSES.join(',')})`)
    .limit(1)
  if (companyId) query = query.eq('company_id', companyId)
  const { data, error, count } = await query
  if (error) throw error
  customerRows(data, companyId)
  if (typeof count !== 'number') throw new InvalidReadModelResponseError()
  return count
}

function isHiddenCustomer(customer: ActiveCustomer): boolean {
  return customer.source === 'ediel_portal_test' || HIDDEN_CUSTOMER_STATUSES.includes(customer.status ?? '')
}

/** Alla öppna rader i bolaget. Kunderna läses efteråt, så antalet kunder kan aldrig dölja ett ärende. */
async function companyRows(
  supabase: SupabaseClient,
  table: string,
  companyId: string | null,
  select: string,
  filter: { op: 'in'; value: string[] } | { op: 'or'; value: string },
): Promise<Array<Record<string, unknown>>> {
  const rows = operationRows<Record<string, unknown>>(await readAllRows((from, to) => {
    let query = supabase.from(table).select(select)
    query = filter.op === 'in' ? query.in('status', filter.value) : query.or(filter.value)
    if (companyId) query = query.eq('company_id', companyId)
    return query.order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, to)
  }), !TABLES_WITHOUT_CUSTOMER.includes(table))
  if (rows.some(row => typeof row.company_id !== 'string' || (companyId !== null && row.company_id !== companyId))) {
    throw new InvalidReadModelResponseError()
  }
  return rows
}

const ROWS_PER_PAGE = 100

export default async function AdminWorkQueuePage({ searchParams }: { searchParams?: Promise<{ sida?: string }> } = {}) {
  const requestedPage = Number((await searchParams)?.sida ?? 1)
  const context = await requireAdminPageKeyAccess('operations.tasks')
  const companyScope = await resolveAdminTenantReadScope(context)
  const { companyId, isPlatformAdmin } = companyScope
  const canReadCustomer = isPlatformAdmin || canOpenCustomerDetail(context.permissions)
  const canReadSupport = isPlatformAdmin || hasPermissionRequirement(context.permissions, getAdminPageRequirement('support.cases'))
  const supabase = await createSupabaseServerClient()
  const readFailures: Array<Extract<ReadResult<unknown>, { kind: 'unavailable' }>> = []
  async function readRows<T>(load: () => Promise<T[]>, errorCode: string): Promise<T[]> {
    const result = await readResult(async () => {
      const rows = await load()
      if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
        throw new InvalidReadModelResponseError()
      }
      return rows
    }, { definitionVersion: 'work_queue_sources_v1', errorCode })
    if (result.kind === 'unavailable') {
      readFailures.push(result)
      return []
    }
    return result.data
  }
  const canListE66Import = ['metering.read', 'switching.read', 'billing_underlay.read']
    .some(permission => context.permissions.includes(permission))
  const [dbQueueRows, operationEventRows, operationJobRows, pendingE66Imports] = await Promise.all([
    readRows(() => listCompanyWorkQueue(supabase, companyId, { limit: 250 }), 'WORK_QUEUE_SUMMARY_UNAVAILABLE'),
    readRows(() => loadOperationEventActions(supabase, companyId), 'WORK_QUEUE_EVENTS_UNAVAILABLE'),
    readRows(() => loadOperationJobActions(supabase, companyId), 'WORK_QUEUE_JOBS_UNAVAILABLE'),
    companyId && canListE66Import
      ? readRows(() => readE66ImportProgress(supabase, companyId), 'WORK_QUEUE_E66_IMPORT_UNAVAILABLE')
      : Promise.resolve([]),
  ])
  const operationEventCustomers = await readRows(() => loadCustomersByIds(supabase, companyId, [...new Set([
    ...operationEventRows.map((row) => row.customer_id),
    ...operationJobRows.map((row) => row.customer_id),
  ])]), 'WORK_QUEUE_ACTION_CUSTOMERS_UNAVAILABLE')
  const operationCustomersById = new Map(operationEventCustomers.map((customer) => [customer.id, customer]))
  const [visibleCustomers] = await readRows(async () => [{ count: await countVisibleCustomers(supabase, companyId) }], 'WORK_QUEUE_CUSTOMERS_UNAVAILABLE')
  const [blockerRows, infoRequestRows, gridOwnerRequestRows, facilityRequestRows, operationTaskRows, switchRequestRows] = await Promise.all([
    companyRows(supabase, 'customer_blockers', companyId,
      'id, company_id, customer_id, blocker_type, severity, status, title, description, created_at',
      { op: 'in', value: ['open', 'pending_review', 'action_required'] }),
    companyRows(supabase, 'customer_info_requests', companyId,
      `id, company_id, customer_id, operation_id, request_type, target_party_type, target_party_name, status, ediel_message_id, created_at${isPlatformAdmin ? ', blocker_reason, notes' : ''}`,
      { op: 'or', value: OPERATION_NON_TERMINAL_STATUS_FILTER }),
    companyRows(supabase, 'grid_owner_data_requests', companyId,
      `id, company_id, customer_id, operation_id, request_scope, status, created_at${isPlatformAdmin ? ', failure_reason, notes' : ''}`,
      { op: 'in', value: ['pending', 'sent', 'failed'] }),
    companyRows(supabase, 'grid_owner_information_requests', companyId,
      'id, company_id, customer_id, customer_site_id, operation_id, request_type, status, dispatch_status, dispatch_error_code, channel, outbound_request_id, ediel_message_id, created_at, updated_at',
      { op: 'or', value: OPERATION_NON_TERMINAL_STATUS_FILTER }),
    companyRows(supabase, 'customer_operation_tasks', companyId,
      'id, company_id, customer_id, task_type, status, priority, title, description, created_at, due_at',
      { op: 'or', value: `status.in.(${WORK_QUEUE_TASK_STATUSES.join(',')}),and(task_type.eq.${SUPPLY_END_TASK_TYPE},status.in.(${ACTIVE_SUPPLY_END_TASK_STATUSES.join(',')}))` }),
    companyRows(supabase, 'supplier_switch_requests', companyId,
      'id, company_id, customer_id, operation_id, status, request_type, created_at',
      { op: 'in', value: ['draft', 'ready', 'queued', 'submitted', 'accepted', 'pending', 'open'] }),
  ].map(promise => readRows(() => promise, 'WORK_QUEUE_DETAILS_UNAVAILABLE')))
  const detailCustomers = await readRows(() => loadCustomersByIds(supabase, companyId,
    [blockerRows, infoRequestRows, gridOwnerRequestRows, facilityRequestRows, operationTaskRows, switchRequestRows]
      .flatMap(rows => rows.flatMap(row => typeof row.customer_id === 'string' ? [row.customer_id] : []))), 'WORK_QUEUE_CUSTOMERS_UNAVAILABLE')
  const customersById = new Map(detailCustomers.filter(customer => !isHiddenCustomer(customer)).map((customer) => [customer.id, customer]))
  const ofVisibleCustomers = (rows: Array<Record<string, unknown>>) =>
    rows.filter(row => row.customer_id === null || customersById.get(String(row.customer_id))?.company_id === row.company_id)
  const blockers = ofVisibleCustomers(blockerRows)
  const infoRequests = ofVisibleCustomers(infoRequestRows)
  const gridOwnerRequests = ofVisibleCustomers(gridOwnerRequestRows)
  const facilityRequests = ofVisibleCustomers(facilityRequestRows)
  const operationTasks = ofVisibleCustomers(operationTaskRows)
  const switchRequests = ofVisibleCustomers(switchRequestRows)
  const items: QueueItem[] = dbQueueRows.filter(row => {
    const customer = customersById.get(row.customerId) ?? operationCustomersById.get(row.customerId)
    return !customer || customer.company_id === row.companyId
  }).map((row) => ({
    id: row.id,
    companyId: row.companyId,
    taskCompanyId: row.source === 'Ärende' ? row.companyId : undefined,
    // Samma blockering finns också i den direkta läsningen och ska bara visas en gång.
    source: row.source === 'Blockerare' ? 'Saknas' : row.source,
    customerId: row.customerId,
    customerLabel: row.customerLabel,
    title: queueLabel(row.title),
    technicalDetail: isPlatformAdmin && ['Uppgiftsbegäran', 'Nätägare'].includes(row.source) ? row.description : null,
    description: row.source === 'Uppgiftsbegäran' ? requestQueueDescription(row.status, 'Uppgiftsbegäran behöver granskas.')
      : row.source === 'Nätägare' ? 'Kontrollera nätägarbegäran innan du går vidare.'
      : row.source === 'Leverantörsbyte' ? 'Öppna begäran och kontrollera leverantörsbytets status.'
      : queueLabel(row.description),
    status: row.status,
    priority: row.priority,
    createdAt: row.createdAt,
    href: row.href,
    actionLabel: row.actionLabel,
  }))

  const operationsWithEvent = new Set<string>()
  for (const event of operationEventRows) {
    const customer = operationCustomersById.get(event.customer_id)
    if (!customer || event.company_id !== customer.company_id) continue
    const key = operationKey(customer.company_id, customer.id, event.operation_id)
    if (key) operationsWithEvent.add(key)
    items.push({
      id: event.id,
      automationSource: 'event',
      companyId: customer.company_id,
      operationId: event.operation_id,
      source: isPlatformAdmin ? 'Automation' : 'Uppföljning',
      customerId: customer.id,
      customerLabel: customerLabel(customer),
      title: event.title,
      description: event.message,
      status: event.status,
      actionRequired: event.action_required,
      priority: event.severity === 'critical' ? 'critical' : event.severity === 'error' || event.severity === 'warning' ? 'high' : 'normal',
      createdAt: event.occurred_at,
      // Bolagsroller skickas alltid till kundkortet; plattformslänkar (t.ex. route-inställningar) kan de inte öppna.
      href: event.action_url && (isPlatformAdmin || event.action_url.startsWith(`/admin/customers/${customer.id}`)) ? event.action_url : `/admin/customers/${customer.id}`,
      actionLabel: 'Öppna kundkort',
    })
  }

  for (const job of operationJobRows) {
    const customer = operationCustomersById.get(job.customer_id)
    if (!customer || job.company_id !== customer.company_id) continue
    const key = operationKey(customer.company_id, customer.id, job.operation_id)
    if (key && operationsWithEvent.has(key)) continue
    items.push({
      id: job.id,
      automationSource: 'job',
      companyId: customer.company_id,
      operationId: job.operation_id,
      source: isPlatformAdmin ? 'Automation' : 'Uppföljning',
      customerId: customer.id,
      customerLabel: customerLabel(customer),
      title: taskTypeLabel(job.job_type),
      technicalDetail: isPlatformAdmin ? job.last_error : null,
      description: job.status === 'failed'
        ? 'Åtgärden kunde inte slutföras. Kontrollera nästa steg innan du går vidare.'
        : 'Ärendet behöver granskas innan nästa steg kan fortsätta.',
      status: job.status,
      priority: job.status === 'failed' ? 'high' : 'normal',
      createdAt: job.created_at,
      href: `/admin/customers/${customer.id}`,
      actionLabel: 'Öppna kundkort',
    })
  }

  for (const row of blockers) {
    const customer = customersById.get(String(row.customer_id ?? ''))
    if (!customer) continue
    items.push({
      id: String(row.id),
      source: 'Saknas',
      companyId: customer.company_id,
      customerId: customer.id,
      customerLabel: customerLabel(customer),
      title: textValue(row.title) ?? taskTypeLabel(row.blocker_type),
      description: textValue(row.description) ?? taskTypeLabel(row.blocker_type),
      status: String(row.status ?? 'open'),
      priority: normalizePriority(row.severity === 'critical' ? 'critical' : row.severity === 'warning' ? 'high' : 'normal'),
      createdAt: dateValue(row.created_at),
      href: `/admin/customers/${customer.id}`,
      actionLabel: 'Öppna kundkort',
    })
  }

  // OPS-02: waiting rows follow the native process decision of their Ediel
  // source message. An unreadable decision leaves the map empty (rows held).
  const processDecisions = new Map<string, EdielProcessNextAction>()
  const processSourceIds = infoRequests.flatMap((row) => textValue(row.ediel_message_id) ? [String(row.ediel_message_id)] : [])
  if (companyId && context.permissions.includes('communication.read') && processSourceIds.length) {
    try {
      for (let offset = 0; offset < processSourceIds.length; offset += 100) {
        const results = await Promise.all((['test', 'production'] as const).map(environment =>
          readEdielProcessNextActions({ companyId, actorUserId: context.userId, environment, messageIds: processSourceIds.slice(offset, offset + 100),
            evaluatedAt: new Date().toISOString(), access: { canRead: true, canReview: context.permissions.includes('cases.write'), canPrepare: false } })
        ))
        // Preserve the existing test → production order even if reads finish out of order.
        for (const decisions of results) {
          for (const [sourceId, decision] of decisions) processDecisions.set(sourceId, decision)
        }
      }
    } catch {
      processDecisions.clear()
    }
  }

  for (const row of infoRequests) {
    const customer = customersById.get(String(row.customer_id ?? ''))
    if (!customer) continue
    const target = row.target_party_type === 'current_supplier' ? 'nuvarande leverantör' : row.target_party_type === 'grid_owner' ? 'nätägare' : 'kund'
    const processState = infoRequestProcessQueueState({ status: textValue(row.status), edielMessageId: textValue(row.ediel_message_id), processDecisions })
    const status = processState?.status ?? String(row.status ?? '')
    const diagnostic = isPlatformAdmin ? textValue(row.blocker_reason) ?? textValue(row.notes) : null
    items.push({
      id: String(row.id),
      operationId: textValue(row.operation_id),
      source: 'Uppgiftsbegäran',
      companyId: customer.company_id,
      customerId: customer.id,
      customerLabel: customerLabel(customer),
      title: processState?.title ?? (isOperationActionRequired({ status }) ? 'Uppgiftsbegäran behöver åtgärd' : `Väntar på ${target}`),
      technicalDetail: processState?.description ? null : diagnostic,
      description: processState?.description ?? requestQueueDescription(status, 'Uppgiftsbegäran behöver granskas.'),
      status,
      priority: processState?.priority ?? (['missing_authorization', 'blocked', 'negative_aperak', 'route_missing'].includes(String(row.status)) ? 'high' : 'normal'),
      createdAt: dateValue(row.created_at),
      href: `/admin/customers/${customer.id}?tab=data-requests`,
      actionLabel: 'Öppna uppgiftsbegäran',
    })
  }

  for (const row of gridOwnerRequests) {
    const customer = customersById.get(String(row.customer_id ?? ''))
    if (!customer) continue
    const diagnostic = isPlatformAdmin ? textValue(row.failure_reason) ?? textValue(row.notes) : null
    items.push({
      id: String(row.id),
      operationId: textValue(row.operation_id),
      source: 'Nätägare',
      companyId: customer.company_id,
      customerId: customer.id,
      customerLabel: customerLabel(customer),
      title: 'Begäran till nätägare',
      technicalDetail: diagnostic,
      description: 'Kontrollera nätägarbegäran innan du går vidare.',
      status: String(row.status ?? 'pending'),
      priority: row.status === 'failed' ? 'high' : 'normal',
      createdAt: dateValue(row.created_at),
      href: `/admin/customers/${customer.id}?tab=data-requests`,
      actionLabel: 'Öppna kundkort',
    })
  }

  const facilityDiagnostics = isPlatformAdmin
    ? await readFacilityRequestDiagnostics(supabase, facilityRequests.map(row => String(row.id)))
    : new Map()

  for (const row of facilityRequests) {
    const customer = customersById.get(String(row.customer_id ?? ''))
    if (!customer && row.customer_id !== null) continue
    const status = String(row.status ?? '')
    const dispatchStatus = String(row.dispatch_status ?? '')
    const failed = status === 'failed' || dispatchStatus === 'failed'
    const reviewRequired = isOperationActionRequired({ status }) && !['draft', 'ready_to_send'].includes(status)
    const waiting = status === 'waiting_response' || dispatchStatus === 'queued' || dispatchStatus === 'sent' || Boolean(row.outbound_request_id || row.ediel_message_id)
    const diagnostic = facilityDiagnostics.get(String(row.id))?.dispatch_error_message ?? null
    const description = failed || reviewRequired
      ? row.dispatch_error_code === 'grid_owner_verification_required'
        ? 'Verifiera nätägaren innan begäran skickas.'
        : requestQueueDescription(status, 'Begäran behöver granskas.')
      : waiting
        ? 'Begäran är skickad eller köad via Ediel och svar inväntas.'
        : 'Kontrollera uppgifterna innan begäran skickas.'
    items.push({
      id: String(row.id),
      operationId: textValue(row.operation_id),
      source: 'Nätägaruppgifter',
      companyId: String(row.company_id),
      customerId: customer?.id ?? '',
      customerLabel: customer ? customerLabel(customer) : COMPANY_LABEL,
      title: failed || reviewRequired ? 'Nätägarbegäran behöver granskning' : waiting ? 'Väntar på anläggningssvar' : 'Nätägarbegäran redo att skickas',
      technicalDetail: diagnostic,
      description,
      status: failed ? 'failed' : reviewRequired ? status : waiting ? 'waiting_response' : status,
      priority: failed || reviewRequired ? 'high' : status === 'ready_to_send' ? 'normal' : 'low',
      createdAt: dateValue(row.updated_at) ?? dateValue(row.created_at),
      href: customer ? `/admin/customers/${customer.id}?tab=data-requests` : '/admin/facility-requests',
      actionLabel: !customer ? 'Öppna anläggningsuppgifter' : failed ? 'Se vad som saknas' : 'Öppna kundkort',
    })
  }

  for (const row of operationTasks) {
    const customer = customersById.get(String(row.customer_id ?? ''))
    if (!customer && row.customer_id !== null) continue
    items.push({
      id: String(row.id),
      source: 'Ärende',
      companyId: String(row.company_id),
      taskCompanyId: String(row.company_id),
      isSupplyEndTask: Boolean(customer) && row.task_type === SUPPLY_END_TASK_TYPE,
      finalInvoice: customer && row.task_type === SUPPLY_END_TASK_TYPE ? finalInvoiceDeadline(row.due_at) : null,
      customerId: customer?.id ?? '',
      customerLabel: customer ? customerLabel(customer) : COMPANY_LABEL,
      title: textValue(row.title) ?? taskTypeLabel(row.task_type),
      description: textValue(row.description) ?? taskTypeLabel(row.task_type),
      status: String(row.status ?? 'open'),
      priority: normalizePriority(row.priority),
      createdAt: dateValue(row.created_at),
      href: customer ? `/admin/customers/${customer.id}` : `/admin/operations/tasks?taskId=${encodeURIComponent(String(row.id))}`,
      actionLabel: customer ? 'Öppna kundkort' : 'Öppna uppgiften',
    })
  }

  for (const row of switchRequests) {
    const customer = customersById.get(String(row.customer_id ?? ''))
    if (!customer) continue
    items.push({
      id: String(row.id),
      operationId: textValue(row.operation_id),
      source: 'Leverantörsbyte',
      companyId: customer.company_id,
      customerId: customer.id,
      customerLabel: customerLabel(customer),
      title: 'Leverantörsbyte behöver uppföljning',
      description: taskTypeLabel(row.request_type),
      status: String(row.status ?? 'pending'),
      priority: ['accepted', 'ready'].includes(String(row.status)) ? 'high' : 'normal',
      createdAt: dateValue(row.created_at),
      href: `/admin/customers/${customer.id}?tab=supplier-switch`,
      actionLabel: 'Öppna leverantörsbyte',
    })
  }

  const candidateTasks = items.filter((item) => item.source === 'Ärende')
  const qualifiedTasks = new Map<string, { customer_id: string; request_id: string; answered: boolean }>()
  if (companyId && candidateTasks.length > 0) {
    const ids = [...new Set(candidateTasks.map((item) => item.id))]
    await readRows(async () => {
      const data = await readByIds<unknown>(ids, chunk => supabase.from('gridex_ediel_ack_deadline_task_context_v1')
        .select('id, customer_id, request_id, answered')
        .eq('company_id', companyId)
        .in('id', chunk))
      for (const row of operationRows<{ id: string; customer_id: string; request_id: string; answered: boolean }>(data)) {
        if (!ids.includes(row.id) || typeof row.request_id !== 'string' || typeof row.answered !== 'boolean') {
          throw new InvalidReadModelResponseError()
        }
        qualifiedTasks.set(row.id, row)
      }
      return data
    }, 'WORK_QUEUE_ACK_CONTEXT_UNAVAILABLE')
  }
  const canOpenOutbound = isPlatformAdmin || hasPermissionRequirement(context.permissions, getAdminPageRequirement('outbound.queue'))
  const currentItems = items.filter((item) => {
    if (item.source !== 'Ärende') return true
    const scope = qualifiedTasks.get(item.id)
    if (!scope || scope.customer_id !== item.customerId) return true
    if (scope.answered) return false
    if (canOpenOutbound) {
      item.href = `/admin/outbound?requestId=${encodeURIComponent(scope.request_id)}`
      item.actionLabel = 'Öppna utskick'
    }
    return true
  })
  const taskIds = [...new Set(currentItems.filter((item) => item.source === 'Ärende').map((item) => item.id))]
  const canOpenMeterRequest = isPlatformAdmin || hasPermissionRequirement(
    context.permissions, getAdminPageRequirement('operations.grid_owner_request_detail'))
  if (companyId && canOpenMeterRequest && taskIds.length > 0) {
    const links = await readRows(async () => {
      return operationRows<{ id: string; customer_id: string; request_id: string }>(
        await readByIds(taskIds, chunk => supabase.from('gridex_operator_meter_request_links_v1')
          .select('id, customer_id, request_id').eq('source', 'operation_task')
          .eq('company_id', companyId).in('id', chunk)))
    }, 'WORK_QUEUE_METER_REQUEST_LINKS_UNAVAILABLE')
    const byTaskId = new Map(links.map((row) => [row.id, row]))
    for (const item of currentItems) {
      const link = item.source === 'Ärende' ? byTaskId.get(item.id) : undefined
      if (link?.customer_id === item.customerId && typeof link.request_id === 'string') {
        item.href = `/admin/operations/grid-owner-requests/${encodeURIComponent(link.request_id)}`
        item.actionLabel = 'Öppna nätägarbegäran'
      }
    }
  }
  const exactSupplyEndTasks = new Map(currentItems.filter(item => item.taskCompanyId && item.isSupplyEndTask)
    .map(item => [item.id, item]))
  const visibleTaskItems = currentItems.filter(item => {
    const exact = item.source === 'Ärende' ? exactSupplyEndTasks.get(item.id) : undefined
    return !exact || (item.taskCompanyId === exact.taskCompanyId && item.customerId === exact.customerId)
  })
  const reviewCandidates = visibleTaskItems.flatMap(item =>
    item.taskCompanyId && ACTIVE_SUPPLY_END_TASK_STATUSES.includes(item.status)
      ? [{ id: item.id, companyId: item.taskCompanyId, customerId: item.customerId, isSupplyEndTask: item.isSupplyEndTask }]
      : [])
  const supplyEndReview = await readResult(
    () => readSupplyEndTaskReviewIds(supabase, companyId, reviewCandidates, ACTIVE_SUPPLY_END_TASK_STATUSES),
    SUPPLY_END_REVIEW_READ,
  )
  const review = supplyEndReview.kind === 'unavailable' ? null : supplyEndReview.data
  readFailures.push(...(supplyEndReview.kind === 'unavailable' ? [supplyEndReview] : supplyEndReview.data.failures))

  const reviewedItems = visibleTaskItems.map(item => {
    if (!item.taskCompanyId || !ACTIVE_SUPPLY_END_TASK_STATUSES.includes(item.status)) return item
    const known = item.source === 'Ärende' && exactSupplyEndTasks.has(item.id)
    if (review?.taskIds.has(item.id)) {
      return { ...item, ...SUPPLY_END_TASK_REVIEW_COPY, actionRequired: true, supplyEndReviewRequired: true }
    }
    if (review?.unverifiedTaskIds.has(item.id) || (!review && known)) {
      return { ...item, ...SUPPLY_END_TASK_UNVERIFIED_COPY }
    }
    if (known || review?.qualifiedTaskIds.has(item.id)) return { ...item, ...SUPPLY_END_TASK_CONFIRMATION_COPY }
    return item
  })
  for (const item of reviewedItems) {
    const deadline = item.source === 'Ärende' ? exactSupplyEndTasks.get(item.id)?.finalInvoice : null
    if (!deadline) continue
    item.description = `${item.description} ${deadline.text}`
    if (deadline.urgent) item.priority = 'critical'
  }
  // The summary and the fallback both point at a generic customer card.
  // Keep the dedicated request, dispatch and supply-end decisions intact.
  for (const item of reviewedItems) {
    if (item.source !== 'Ärende' || !item.taskCompanyId || !isUuid(item.id)
      || item.href !== '/admin/customers/'+item.customerId || exactSupplyEndTasks.has(item.id)
      || review?.qualifiedTaskIds.has(item.id) || review?.unverifiedTaskIds.has(item.id)) continue
    item.href = '/admin/operations/tasks?taskId='+item.id
    item.actionLabel = 'Öppna uppgiften'
  }
  const actionItems = consolidateActionItems(reviewedItems)
  const sortedItems = actionItems.sort((a, b) => {
    const byPriority = rankPriority(b.priority) - rankPriority(a.priority)
    if (byPriority !== 0) return byPriority
    return new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime()
  })

  const visibleCustomerCount = visibleCustomers?.count ?? 0
  const queueRead: ReadResult<QueueItem[]> = readFailures.length === 0
    ? {
      kind: 'ready', data: sortedItems, coverage: 'complete',
      meta: { definitionVersion: 'work_queue_sources_v1', asOf: new Date().toISOString(), sourceVersion: null, buildVersion: null, freshness: 'unknown' },
    }
    : sortedItems.length > 0
      ? {
        kind: 'partial', data: sortedItems, coverage: 'partial', reasonCodes: [...new Set(readFailures.map(failure => failure.errorCode))],
        meta: { definitionVersion: 'work_queue_sources_v1', asOf: new Date().toISOString(), sourceVersion: null, buildVersion: null, freshness: 'unknown' },
      }
      : readFailures[0]
  const countsKnown = queueRead.kind === 'ready'
  const pageCount = Math.max(1, Math.ceil(sortedItems.length / ROWS_PER_PAGE))
  const page = Number.isSafeInteger(requestedPage) ? Math.min(Math.max(requestedPage, 1), pageCount) : 1
  const pageItems = sortedItems.slice((page - 1) * ROWS_PER_PAGE, page * ROWS_PER_PAGE)
  const staleHint = dbQueueRows.length > 0
    ? `Arbetskön visar endast åtgärder som behöver en handläggare. Pågående och klara steg finns under Händelser.`
    : visibleCustomerCount === 0
      ? 'Arbetskön visar bara manuella åtgärder. Pågående automation och mottagna svar visas under Händelser.'
      : `${visibleCustomerCount} synliga kunder används som grund för manuella åtgärder.`

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader
        title="Arbetskö"
        subtitle="Det som behöver din åtgärd. Allt som sker automatiskt syns under Händelser."
        userEmail={context.email}
        workspaceName={isPlatformAdmin ? 'Gridex Platform' : companyScope.companyName}
        workspaceMode={isPlatformAdmin ? 'platform' : 'tenant'}
      />

      <main className="space-y-4 p-4 lg:p-6">
        {canReadSupport ? (
          <Link href="/admin/customer-cases" className="inline-flex min-h-11 items-center rounded-2xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700">
            Öppna supportärenden
          </Link>
        ) : null}
        {countsKnown ? (
          <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-950 shadow-sm">
            {staleHint}
          </section>
        ) : (
          <section role="status" aria-live="polite" className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 shadow-sm">
            <h2 className="font-bold">{queueRead.kind === 'partial' ? 'Arbetskön är ofullständig' : adminProblem('GX-WORK-QUEUE-01', 'Arbetskön kunde inte läsas')}</h2>
            <p>{queueRead.kind === 'partial'
              ? 'Tillgängliga ärenden visas nedan. Vi kan inte bekräfta hela arbetskön eller dess antal just nu.'
              : 'Vi kan inte bekräfta vilka ärenden som behöver åtgärdas just nu. Försök läsa arbetskön igen.'}</p>
            <p className="text-xs">Referens: {readFailures[0].traceId}</p>
            <form action="/admin/work-queue" method="get">
              <button type="submit" className="rounded-xl border border-amber-300 bg-white px-3 py-2 font-semibold">Försök igen</button>
            </form>
          </section>
        )}

        {pendingE66Imports.length ? (
          <section aria-labelledby="pending-e66-title" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
            <h2 id="pending-e66-title" className="font-bold">Pågående mätvärdesimport från nätägare</h2>
            <ul className="mt-2 space-y-2">
              {pendingE66Imports.map(row => (
                <li key={row.request_id + ':' + row.environment}>
                  <Link href={`/admin/operations/grid-owner-requests/${row.request_id}`} className="font-semibold underline">
                    {row.customer_label}
                  </Link>
                  <span> · {formatE66ImportProgress(row)}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="grid grid-cols-2 gap-2 xl:grid-cols-4">
          <StatCard label="Synliga kunder" value={countsKnown ? visibleCustomerCount : null} />
          <StatCard label="Ärenden i kö" value={countsKnown ? sortedItems.length : null} />
          <StatCard label="Hög prioritet" value={countsKnown ? sortedItems.filter((item) => item.priority === 'high' || item.priority === 'critical').length : null} />
          <StatCard label="Saknar fullmakt" value={countsKnown ? sortedItems.filter((item) => item.status === 'missing_authorization' || item.title.toLowerCase().includes('fullmakt')).length : null} />
        </section>

        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-6 py-5">
            <h2 className="text-lg font-bold text-slate-950">Nästa åtgärder</h2>
            <p className="mt-1 text-sm text-slate-600">Visar endast nästa manuella åtgärd per pågående automatisk kedja. Historik och svar finns under Händelser.</p>
          </div>

          {sortedItems.length === 0 && !countsKnown ? (
            <div className="px-6 py-12 text-center text-slate-600">Underlaget är inte tillgängligt. Läs arbetskön igen för att kontrollera nästa åtgärder.</div>
          ) : sortedItems.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <h3 className="text-lg font-bold text-slate-950">Inga aktiva driftuppgifter hittades</h3>
              <p className="mx-auto mt-2 max-w-2xl text-sm leading-6 text-slate-600">
                Det betyder att det inte finns något som behöver åtgärdas, inga uppgiftsbegäran eller leverantörsbyten kopplade till synliga kunder.
                Äldre testuppgifter visas inte här.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                {isPlatformAdmin || hasPermissionRequirement(context.permissions, getAdminPageRequirement('customers.list')) ? <Link href="/admin/customers" className="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50">Öppna kundregister</Link> : null}
                {isPlatformAdmin || hasPermissionRequirement(context.permissions, getAdminPageRequirement('customers.intake')) ? <Link href="/admin/customers/intake" className="rounded-2xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800">Skapa kund</Link> : null}
              </div>
            </div>
          ) : (
            <div className="min-w-0">
              <table className="w-full table-fixed divide-y divide-slate-200 text-sm [&_td]:min-w-0 [&_td]:break-words max-lg:[&_tbody_tr]:grid max-lg:[&_tbody_tr]:grid-cols-1 max-lg:[&_td]:px-4 max-lg:[&_td]:py-2 max-lg:[&_tbody_tr]:p-2">
                <thead className="sr-only bg-slate-50 text-left text-xs font-bold uppercase tracking-[0.14em] text-slate-600 lg:not-sr-only lg:table-header-group">
                  <tr>
                    <th className="px-4 py-3">Kund</th>
                    <th className="px-4 py-3">Ärende</th>
                    <th className="px-4 py-3">Status och prioritet</th>
                    <th className="px-4 py-3">Åtgärd</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {pageItems.map((item) => (
                    <tr key={`${item.automationSource ?? item.source}-${item.id}`} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-950">{item.customerLabel}</div>
                        <p className="mt-1 text-xs text-slate-600">{formatDate(item.createdAt)}</p>
                        {isPlatformAdmin && item.customerId ? <details className="mt-1 text-xs text-slate-600"><summary className="cursor-pointer">Kund-id</summary><p className="mt-1 break-all">{item.customerId}</p></details> : null}
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-xs font-bold uppercase tracking-[0.14em] text-emerald-800">{item.source}</div>
                        <div className="mt-1 font-semibold text-slate-900">{plainStaffText(item.title)}</div>
                        <div className="mt-1 max-w-xl text-xs leading-5 text-slate-600">{queueAdvice(isPlatformAdmin ? item.technicalDetail : null, plainStaffText(item.description))}</div>
                        {isPlatformAdmin && item.technicalDetail ? (
                          <details className="mt-1 text-xs text-slate-600">
                            <summary className="cursor-pointer">Teknisk information</summary>
                            <p className="mt-1 break-words">{item.technicalDetail}</p>
                          </details>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        <p>{operationActionStatusLabel(item.status)}</p>
                        {item.supplyEndReviewRequired ? (
                          <p className="mt-1 text-xs font-semibold text-amber-900">Blockerad för granskning</p>
                        ) : null}
                        <span className={`mt-2 inline-flex rounded-full border px-3 py-1 text-xs font-bold ${priorityTone(item.priority)}`}>{formatStatusLabel(item.priority)}</span>
                      </td>
                      <td className="px-4 py-3">
                        {canReadCustomer || !item.href.startsWith('/admin/customers/') ? (
                          <Link href={workQueueCustomerHref(item.href, isPlatformAdmin, context.permissions.includes('contracts.read'))} className="inline-flex max-w-full items-center rounded-2xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50">
                            {item.actionLabel}
                          </Link>
                        ) : <span className="text-xs text-slate-600">Kundkortet kräver läsbehörighet.</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {pageCount > 1 ? (
                <nav aria-label="Sidor i arbetskön" className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-sm">
                  {page > 1 ? <Link href={`/admin/work-queue?sida=${page - 1}`} className="font-semibold text-emerald-800 underline">Föregående</Link> : <span />}
                  <span>Sida {page} av {pageCount}</span>
                  {page < pageCount ? <Link href={`/admin/work-queue?sida=${page + 1}`} className="font-semibold text-emerald-800 underline">Nästa</Link> : <span />}
                </nav>
              ) : null}
            </div>
          )}
        </section>
      </main>
    </div>
  )
}

function StatCard({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
      <div className="min-w-0 break-words text-sm font-medium text-slate-700">{label}</div>
      <div aria-label={value === null ? 'Antal kan inte bekräftas' : undefined} className="text-2xl font-semibold text-slate-950">{value ?? '—'}</div>
    </div>
  )
}
