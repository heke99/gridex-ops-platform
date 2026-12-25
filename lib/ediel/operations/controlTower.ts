// lib/ediel/operations/controlTower.ts

import { REPORT_START_ACTION, REPORT_START_ISSUE, REPORT_START_TITLE } from '../permissions/reportStartReview'
import { createHash } from 'node:crypto'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { supabaseService } from '@/lib/supabase/service'
import {
  listCanonicalAckConflictEvents,
  listCanonicalDuplicateBlockEvents,
} from '@/lib/ediel/db'

export type EdielOpsTone = 'success' | 'warning' | 'danger' | 'info'

export type EdielOpsMetric = {
  key: string
  label: string
  value: number | string
  tone: EdielOpsTone
  href?: string
  description?: string
}

export type EdielOpsMonitor = {
  key: string
  title: string
  status: 'healthy' | 'attention' | 'blocked' | 'info'
  value: string
  description: string
  actionHref?: string
  actionLabel?: string
}

export type EdielOpsIncident = {
  id: string
  title: string
  description: string
  tone: EdielOpsTone
  createdAt: string | null
  href?: string
}

export type EdielOpsReadinessCheck = {
  key: string
  label: string
  status: 'ready' | 'warning' | 'blocked' | 'info'
  description: string
}

export type EdielControlTowerOperationsSummary = {
  generatedAt: string
  companyId: string | null
  scope: 'platform' | 'tenant'
  metrics: EdielOpsMetric[]
  monitors: EdielOpsMonitor[]
  readiness: EdielOpsReadinessCheck[]
  reportStarts: EdielIncidentPage | null
  warnings: EdielIncidentPage
  failedMessages: EdielIncidentPage
  incidents: EdielOpsIncident[]
  auditTimeline: EdielOpsIncident[]
  sendLock: {
    status: 'ready' | 'warning' | 'blocked'
    title: string
    description: string
    blockers: EdielOpsReadinessCheck[]
    warnings: EdielOpsReadinessCheck[]
  }
}

type QueryFilter = {
  column: string
  op?: 'eq' | 'neq' | 'in' | 'is' | 'notIs' | 'lte' | 'gte' | 'ilike'
  value: unknown
}

type RawEdielMessage = {
  id?: string | null
  message_family?: string | null
  message_code?: string | null
  direction?: string | null
  status?: string | null
  ack_status?: string | null
  failure_reason?: string | null
  interchange_reference?: string | null
  transaction_reference?: string | null
  created_at?: string | null
}

type RawAuditLog = {
  id?: string | null
  entity_type?: string | null
  action?: string | null
  metadata?: Record<string, unknown> | null
  created_at?: string | null
}

type RawEdielEvent = {
  id?: string | null
  ediel_message_id?: string | null
  event_type?: string | null
  event_status?: string | null
  message?: string | null
  created_at?: string | null
}

type SupabaseQueryBuilder = PromiseLike<{
  data?: unknown[] | null
  count?: number | null
  error: unknown
}> & {
  eq(column: string, value: unknown): SupabaseQueryBuilder
  neq(column: string, value: unknown): SupabaseQueryBuilder
  not(column: string, operator: string, value: unknown): SupabaseQueryBuilder
  in(column: string, values: unknown[]): SupabaseQueryBuilder
  is(column: string, value: unknown): SupabaseQueryBuilder
  lte(column: string, value: unknown): SupabaseQueryBuilder
  gte(column: string, value: unknown): SupabaseQueryBuilder
  ilike(column: string, value: string): SupabaseQueryBuilder
  order(column: string, options: { ascending: boolean }): SupabaseQueryBuilder
  limit(count: number): SupabaseQueryBuilder
  range(from: number, to: number): SupabaseQueryBuilder
}

function asSupabaseQueryBuilder(query: unknown): SupabaseQueryBuilder {
  return query as SupabaseQueryBuilder
}

function applyCompanyScope(query: SupabaseQueryBuilder, companyId: string | null) {
  return companyId ? query.eq('company_id', companyId) : query
}

function applyFilters(query: SupabaseQueryBuilder, filters: QueryFilter[]) {
  let current = query
  for (const filter of filters) {
    if (filter.op === 'in') {
      current = current.in(filter.column, Array.isArray(filter.value) ? filter.value : [])
    } else if (filter.op === 'neq') {
      current = filter.value === null
        ? current.not(filter.column, 'is', null)
        : current.neq(filter.column, filter.value)
    } else if (filter.op === 'is') {
      current = current.is(filter.column, filter.value)
    } else if (filter.op === 'notIs') {
      current = current.not(filter.column, 'is', filter.value)
    } else if (filter.op === 'lte') {
      current = current.lte(filter.column, filter.value)
    } else if (filter.op === 'gte') {
      current = current.gte(filter.column, filter.value)
    } else if (filter.op === 'ilike') {
      current = current.ilike(filter.column, String(filter.value ?? ''))
    } else {
      current = current.eq(filter.column, filter.value)
    }
  }
  return current
}

async function safeCount(
  table: string,
  companyId: string | null,
  filters: QueryFilter[] = []
): Promise<number> {
  try {
    let query = asSupabaseQueryBuilder(
      supabaseService.from(table).select('*', { count: 'exact', head: true })
    )
    query = applyCompanyScope(query, companyId)
    query = applyFilters(query, filters)
    const { count, error } = await query
    if (error) throw error
    return count ?? 0
  } catch (error) {
    console.warn(`[ediel-ops] Kunde inte räkna ${table}`, error)
    return 0
  }
}

function validPage(requested = 1): number {
  return Number.isSafeInteger(requested) && requested >= 1 && requested <= 999999 ? requested : 1
}

async function safeRows<T>(params: {
  table: string
  companyId: string | null
  select: string
  filters: QueryFilter[]
  limit: number
  page?: number
}): Promise<RowPage<T>> {
  const page = validPage(params.page)
  const start = (page - 1) * params.limit
  const paged = params.page !== undefined
  try {
    // Count and page the same filtered selection. Equal timestamps are common in one delivery.
    let query = asSupabaseQueryBuilder(
      supabaseService.from(params.table).select(params.select, paged ? { count: 'exact' } : undefined)
    )
    query = applyCompanyScope(query, params.companyId)
    query = applyFilters(query, params.filters)
    query = query.order('created_at', { ascending: false }).order('id', { ascending: false })
    const { data, error, count } = await (start ? query.range(start, start + params.limit - 1) : query.limit(params.limit))
    // A bookmarked page can disappear when the selection shrinks.
    if (start && ((error as { code?: string } | null)?.code === 'PGRST103' ||
      (!error && data?.length === 0 && count != null && count <= start))) {
      return safeRows<T>({ ...params, page: 1 })
    }
    if (error || !Array.isArray(data)) throw error ?? new Error('ediel_incidents_unavailable')
    const total = typeof count === 'number' && Number.isSafeInteger(count) && count >= start + data.length ? count : null
    const incomplete = paged && (total === null || data.length !== Math.min(params.limit, total - start))
    return { items: data as T[], total, page, hasMore: total !== null && start + params.limit < total, incomplete }
  } catch {
    console.warn(`[ediel-ops] Kunde inte hämta ${params.table}`)
    return { items: [], total: null, page, hasMore: false, incomplete: true }
  }
}

function hasEnv(name: string): boolean {
  return Boolean((process.env[name] ?? '').trim())
}

function toneFromCount(value: number, dangerAt = 1): EdielOpsTone {
  return value >= dangerAt ? 'danger' : 'success'
}

function monitorFromCount(params: {
  key: string
  title: string
  count: number
  healthyText: string
  issueText: string
  issueStatus?: 'attention' | 'blocked'
  actionHref?: string
  actionLabel?: string
}): EdielOpsMonitor {
  return {
    key: params.key,
    title: params.title,
    status: params.count > 0 ? params.issueStatus ?? 'attention' : 'healthy',
    value: String(params.count),
    description: params.count > 0 ? params.issueText : params.healthyText,
    actionHref: params.actionHref,
    actionLabel: params.actionLabel,
  }
}

function readinessCheck(
  key: string,
  label: string,
  ok: boolean,
  okDescription: string,
  failDescription: string,
  severity: 'warning' | 'blocked' = 'blocked'
): EdielOpsReadinessCheck {
  return {
    key,
    label,
    status: ok ? 'ready' : severity,
    description: ok ? okDescription : failDescription,
  }
}

// Undated rows without a database ID still need distinct React keys. Count
// only identical display records so reordering unrelated rows leaves keys intact.
function fallbackIncidentId(kind: 'event' | 'audit', fields: (string | null | undefined)[], counts: Map<string, number>) {
  const digest = createHash('sha256').update(JSON.stringify([kind, ...fields])).digest('hex')
  const occurrence = (counts.get(digest) ?? 0) + 1
  counts.set(digest, occurrence)
  return `${kind}-${digest}-${occurrence}`
}

function eventIncident(row: RawEdielEvent, counts: Map<string, number>): EdielOpsIncident {
  const messageId = row.ediel_message_id ?? null
  return {
    id: row.id ?? (row.created_at != null
      ? `${messageId ?? 'event'}-${row.created_at}`
      : fallbackIncidentId('event', [messageId, row.event_type, row.event_status, row.message], counts)),
    title: `${row.event_type ?? 'Ediel-händelse'} · ${row.event_status ?? 'info'}`,
    description: row.message ?? 'Ediel-händelse kräver granskning.',
    tone: row.event_status === 'error' ? 'danger' : row.event_status === 'warning' ? 'warning' : 'info',
    createdAt: row.created_at ?? null,
    href: messageId ? `/admin/ediel/messages/${messageId}` : undefined,
  }
}

function messageIncident(row: RawEdielMessage): EdielOpsIncident {
  const reference = row.transaction_reference ?? row.interchange_reference ?? row.id ?? 'saknar referens'
  return {
    id: row.id ?? reference,
    title: `${row.message_family ?? 'EDIEL'} ${row.message_code ?? ''} · ${row.status ?? 'status saknas'}`,
    description: row.failure_reason ?? `Referens: ${reference}`,
    tone: row.status === 'failed' ? 'danger' : 'warning',
    createdAt: row.created_at ?? null,
    href: row.id ? `/admin/ediel/messages/${row.id}` : undefined,
  }
}

function auditIncident(row: RawAuditLog, counts: Map<string, number>): EdielOpsIncident {
  const action = row.action ?? 'audit'
  const entity = row.entity_type ?? 'ediel'
  const description = typeof row.metadata?.message === 'string' ? row.metadata.message : 'Audit-händelse registrerad.'
  return {
    id: row.id ?? (row.created_at != null
      ? `${entity}-${action}-${row.created_at}`
      : fallbackIncidentId('audit', [entity, action, description], counts)),
    title: `${entity} · ${action}`,
    description,
    tone: 'info',
    createdAt: row.created_at ?? null,
  }
}

type RowPage<T> = {
  items: T[]
  total: number | null
  page: number
  hasMore: boolean
  incomplete: boolean
}

export type EdielIncidentPage = RowPage<EdielOpsIncident>

function isReportRow(row: unknown): row is {
  id: string; company_id: string; ediel_message_id: string; created_at: string; payload: unknown
} {
  return !!row && typeof row === 'object'
    && 'id' in row && typeof row.id === 'string'
    && 'company_id' in row && typeof row.company_id === 'string'
    && 'ediel_message_id' in row && typeof row.ediel_message_id === 'string'
    && 'created_at' in row && typeof row.created_at === 'string'
    && 'payload' in row
}

async function listReportStarts(companyId: string | null, requestedPage = 1): Promise<EdielIncidentPage> {
  const page = validPage(requestedPage)
  const size = 4
  const start = (page - 1) * size
  try {
    // Only the guarded platform view may expand the scope beyond one company.
    // Apply the same explicit scope before counting, paging and reading sources.
    let companies: string[]
    if (companyId === null) {
      const { requirePlatformAdminAccess } = await import('@/lib/admin/guards')
      await requirePlatformAdminAccess()
      const { listPlatformCompanies } = await import('@/lib/tenant/scope')
      const [directory, total] = await Promise.all([listPlatformCompanies(), safeCount('companies', null)])
      companies = directory.map(company => company.id)
      // A capped directory must never produce a plausible partial platform total.
      if (companies.length !== total || new Set(companies).size !== total) throw Error('review_directory_incomplete')
    } else {
      companies = [companyId]
    }
    if (!companies.length || companies.some(id => !id?.trim())) throw Error('review_scope_unavailable')
    const selectReportRows = (table: 'ediel_manual_review_items' | 'ediel_messages', fields: string, count?: 'exact') => {
      if (companyId !== null) return tenantSelect(companyId, table, fields, { count })
      // Platform access and the complete directory were verified above. Keep
      // the directory filter on both queries, before counting or pagination.
      return tenantDb(companies[0]).unscoped().from(table).select(fields, { count }).in('company_id', companies)
    }
    const queue = selectReportRows('ediel_manual_review_items', 'id,company_id,ediel_message_id,created_at,payload', 'exact')
      .eq('issue_type', REPORT_START_ISSUE).in('status', ['open', 'in_review'])
      .order('created_at', { ascending:true }).order('id', { ascending:true }).range(start, start + size - 1)
    const { data, error, count } = await queue
    if (error || !data || count == null) throw Error('review_count_unavailable')
    const result: EdielIncidentPage = { items:[], page, total:count, hasMore:start + size < count, incomplete:false }
    if (!data.length) return result
    // The review store has no composite message FK. Verify the actual source
    // before showing a link, including in the all-companies platform view.
    const rawRows: unknown[] = data
    const rows = rawRows.filter(isReportRow)
    if (rows.length !== data.length) result.incomplete = true
    const ids = rows.map(row => row.ediel_message_id)
    if (!ids.length) return { ...result, incomplete:true }
    const sources = selectReportRows('ediel_messages', 'id,company_id,environment')
      .in('id', ids).eq('direction','inbound').eq('message_family','PRODAT').eq('message_code','Z14')
    const messages = await sources
    if (messages.error || !messages.data) return { ...result, incomplete:true }
    for (const row of rows) {
      const payload = row.payload
      const environment = payload && typeof payload === 'object' && !Array.isArray(payload) && 'environment' in payload ? payload.environment : null
      if (!row.company_id || !companies.includes(row.company_id)
        || (environment !== 'test' && environment !== 'production')
        || !messages.data.some(source => source && typeof source === 'object'
          && 'id' in source && 'company_id' in source && 'environment' in source
          && source.id === row.ediel_message_id
          && source.company_id === row.company_id && source.environment === environment)) {
        result.incomplete = true
        continue
      }
      result.items.push({
        id: `report-start-${row.id}`, title: `${REPORT_START_TITLE} · ${environment === 'production' ? 'Produktion' : 'Test'}`,
        description: REPORT_START_ACTION, tone: 'warning', createdAt: row.created_at,
        href: `/admin/ediel/messages/${row.ediel_message_id}`,
      })
    }
    return result
  } catch {
    return { items:[], page, total:null, hasMore:false, incomplete:true }
  }
}

export async function buildEdielControlTowerOperationsSummary(params: {
  reportStartPage?: number
  warningPage?: number
  failedPage?: number
  companyId: string | null
  scope: 'platform' | 'tenant'
}): Promise<EdielControlTowerOperationsSummary> {
  const companyId = params.companyId
  if (!(params.scope === 'platform' && companyId === null) && !companyId?.trim()) {
    throw new Error('ediel_control_tower_company_required')
  }
  const now = new Date()
  const last24h = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
  const nowIso = now.toISOString()

  const [
    totalMessages,
    failedMessages,
    inbound24h,
    sent24h,
    queuedOutbound,
    overdueViewCount,
    missingContrl,
    missingAperak,
    duplicateEvents,
    ackConflictEvents,
    unresolvedOutbound,
    routeLessOutbound,
    failedPreflight,
    failedEvents,
    activeActorSettings,
    enabledRouteProfiles,
    disabledRouteProfiles,
    activeRules,
    productionQueued,
    activeMailboxes,
    recentFailedMessages,
    recentFailedEvents,
    recentAudit,
    reportStarts,
  ] = await Promise.all([
    safeCount('ediel_messages', companyId),
    safeCount('ediel_messages', companyId, [{ column: 'status', value: 'failed' }]),
    safeCount('ediel_messages', companyId, [
      { column: 'direction', value: 'inbound' },
      { column: 'created_at', op: 'gte', value: last24h },
    ]),
    safeCount('ediel_messages', companyId, [
      { column: 'direction', value: 'outbound' },
      { column: 'message_sent_at', op: 'gte', value: last24h },
    ]),
    safeCount('ediel_messages', companyId, [
      { column: 'direction', value: 'outbound' },
      { column: 'status', op: 'in', value: ['draft', 'prepared', 'queued'] },
    ]),
    safeCount('ediel_overdue_message_acks_v', companyId),
    safeCount('ediel_messages', companyId, [
      { column: 'requires_contrl', value: true },
      { column: 'message_family', op: 'neq', value: 'CONTRL' },
      { column: 'contrl_status', op: 'in', value: ['pending', 'failed', 'rejected'] },
    ]),
    safeCount('ediel_messages', companyId, [
      { column: 'requires_aperak', value: true },
      { column: 'message_family', op: 'in', value: ['PRODAT', 'UTILTS', 'UTILTS_ERR'] },
      { column: 'aperak_status', op: 'in', value: ['pending', 'failed', 'rejected'] },
    ]),
    listCanonicalDuplicateBlockEvents({ companyId, limit: 25 }).catch(() => []),
    listCanonicalAckConflictEvents({ companyId, limit: 25 }).catch(() => []),
    safeCount('outbound_requests', companyId, [{ column: 'channel_type', value: 'unresolved' }]),
    safeCount('ediel_messages', companyId, [
      { column: 'direction', value: 'outbound' },
      { column: 'communication_route_id', op: 'is', value: null },
      { column: 'status', op: 'in', value: ['draft', 'prepared', 'queued', 'failed'] },
    ]),
    safeCount('ediel_messages', companyId, [
      { column: 'status', value: 'failed' },
      { column: 'failure_reason', op: 'ilike', value: '%preflight%' },
    ]),
    safeCount('ediel_message_events', companyId, [
      { column: 'event_type', value: 'failed' },
      { column: 'created_at', op: 'gte', value: last24h },
    ]),
    safeCount('ediel_actor_settings', companyId, [{ column: 'is_active', value: true }]),
    safeCount('ediel_route_profiles', companyId, [{ column: 'is_enabled', value: true }]),
    safeCount('ediel_route_profiles', companyId, [{ column: 'is_enabled', value: false }]),
    safeCount('ediel_message_rules', companyId, [{ column: 'is_active', value: true }]),
    safeCount('ediel_messages', companyId, [
      { column: 'environment', value: 'production' },
      { column: 'direction', value: 'outbound' },
      { column: 'status', op: 'in', value: ['prepared', 'queued'] },
    ]),
    safeCount('ediel_mailboxes', companyId, [{ column: 'is_active', value: true }]),
    safeRows<RawEdielMessage>({
      page: params.failedPage ?? 1,
      table: 'ediel_messages',
      companyId,
      select: 'id, message_family, message_code, direction, status, failure_reason, interchange_reference, transaction_reference, created_at',
      filters: [{ column: 'status', value: 'failed' }],
      limit: 8,
    }),
    safeRows<RawEdielEvent>({
      page: params.warningPage ?? 1,
      table: 'ediel_message_events',
      companyId,
      select: 'id, ediel_message_id, event_type, event_status, message, created_at',
      filters: [{ column: 'event_status', op: 'in', value: ['warning', 'error'] }],
      limit: 8,
    }),
    safeRows<RawAuditLog>({
      table: 'audit_logs',
      companyId,
      select: 'id, entity_type, action, metadata, created_at',
      filters: [{ column: 'entity_type', op: 'ilike', value: '%ediel%' }],
      limit: 8,
    }),
    params.scope === 'platform' ? listReportStarts(companyId, params.reportStartPage) : null,
  ])

  const ackOverdue = overdueViewCount
  const duplicateBlocked = duplicateEvents.length
  const ackConflicts = ackConflictEvents.length
  const routeFailures = unresolvedOutbound + routeLessOutbound
  const transportFailures = failedEvents + failedMessages
  const smtpConfigured = hasEnv('EDIEL_SMTP_HOST') && hasEnv('EDIEL_SMTP_USER') && hasEnv('EDIEL_SMTP_PASS')
  const activeMailboxConfigured = activeMailboxes > 0

  const metrics: EdielOpsMetric[] = [
    { key: 'messages', label: 'Ediel-meddelanden', value: totalMessages, tone: 'info', href: '/admin/ediel/messages' },
    { key: 'failed', label: 'Misslyckade', value: failedMessages, tone: toneFromCount(failedMessages), href: '/admin/ediel/messages?status=failed' },
    { key: 'inbound24h', label: 'Inbound 24h', value: inbound24h, tone: inbound24h > 0 ? 'success' : 'warning', href: '/admin/ediel/messages?direction=inbound' },
    { key: 'sent24h', label: 'Skickade 24h', value: sent24h, tone: sent24h > 0 ? 'success' : 'info', href: '/admin/ediel/messages?direction=outbound' },
    { key: 'overdue', label: 'ACK overdue', value: ackOverdue, tone: toneFromCount(ackOverdue), href: '/admin/ediel/messages' },
    { key: 'missingContrl', label: 'Saknar CONTRL', value: missingContrl, tone: toneFromCount(missingContrl), href: '/admin/ediel/messages' },
    { key: 'missingAperak', label: 'Saknar APERAK', value: missingAperak, tone: toneFromCount(missingAperak), href: '/admin/ediel/messages' },
    { key: 'sendLock', label: 'Live-kö', value: productionQueued, tone: productionQueued > 0 ? 'warning' : 'success', href: '/admin/ediel/messages?direction=outbound' },
  ]

  const monitors: EdielOpsMonitor[] = [
    {
      key: 'imap_health',
      title: 'Inbound mailbox health',
      status: activeMailboxConfigured ? (inbound24h > 0 ? 'healthy' : 'attention') : 'blocked',
      value: activeMailboxConfigured ? `${activeMailboxes} aktiv(a) mailbox(ar) · ${inbound24h} inbound senaste 24h` : 'Ingen aktiv Ediel-mailbox är konfigurerad',
      description: activeMailboxConfigured
        ? inbound24h > 0
          ? 'Mailboxen tar emot trafik och importflödet har färska inbound-meddelanden.'
          : 'Aktiv DB-mailbox finns men inga inbound-meddelanden har registrerats senaste 24 timmarna. Kontrollera om det är förväntat.'
        : 'No active Ediel mailbox is configured for this company/environment.',
      actionHref: '/admin/inbound-mail/diagnostics',
      actionLabel: 'Kontrollera mailboxar',
    },
    {
      key: 'smtp_health',
      title: 'Outbound SMTP health',
      status: smtpConfigured ? (failedMessages > 0 ? 'attention' : 'healthy') : 'blocked',
      value: smtpConfigured ? `${sent24h} skickade senaste 24h` : 'SMTP saknar env-konfiguration',
      description: smtpConfigured
        ? 'SMTP-konfiguration finns. Misslyckade meddelanden visas som separata incidenter.'
        : 'EDIEL_SMTP_HOST, EDIEL_SMTP_USER och EDIEL_SMTP_PASS behöver vara satta innan liveutskick kan tillåtas.',
      actionHref: '/admin/ediel/routes',
      actionLabel: 'Kontrollera routes',
    },
    monitorFromCount({
      key: 'failed_transport',
      title: 'Failed IMAP/SMTP events',
      count: transportFailures,
      healthyText: 'Inga misslyckade transporthändelser hittades i aktuell scope.',
      issueText: 'Det finns misslyckade transport- eller Ediel-händelser som bör följas upp.',
      issueStatus: 'blocked',
      actionHref: '/admin/ediel/messages?status=failed',
      actionLabel: 'Visa fel',
    }),
    monitorFromCount({
      key: 'ack_overdue',
      title: 'ACK overdue monitor',
      count: ackOverdue,
      healthyText: 'Inga försenade kvittenser hittades.',
      issueText: 'Meddelanden har passerat ack_due_at utan förväntad kvittens.',
      issueStatus: 'blocked',
      actionHref: '/admin/ediel/messages',
      actionLabel: 'Visa ACK-kedjor',
    }),
    monitorFromCount({
      key: 'missing_contrl',
      title: 'Missing CONTRL monitor',
      count: missingContrl,
      healthyText: 'Inga meddelanden väntar på CONTRL i aktuell scope.',
      issueText: 'Det finns meddelanden som fortfarande väntar på CONTRL eller där CONTRL misslyckats.',
      issueStatus: 'blocked',
      actionHref: '/admin/ediel/messages',
      actionLabel: 'Visa meddelanden',
    }),
    monitorFromCount({
      key: 'missing_aperak',
      title: 'Missing APERAK monitor',
      count: missingAperak,
      healthyText: 'Inga meddelanden väntar på APERAK i aktuell scope.',
      issueText: 'Det finns meddelanden som väntar på APERAK eller där APERAK misslyckats.',
      issueStatus: 'blocked',
      actionHref: '/admin/ediel/messages',
      actionLabel: 'Visa meddelanden',
    }),
    monitorFromCount({
      key: 'duplicate',
      title: 'Duplicate inbound/outbound monitor',
      count: duplicateBlocked,
      healthyText: 'Inga blockerade dubbletter hittades.',
      issueText: 'Dubblettskyddet har blockerat eller markerat Ediel-meddelanden.',
      actionHref: '/admin/ediel/messages',
      actionLabel: 'Visa dubbletter',
    }),
    monitorFromCount({
      key: 'ack_conflicts',
      title: 'ACK conflict monitor',
      count: ackConflicts,
      healthyText: 'Inga ACK-konflikter hittades i canonical engine.',
      issueText: 'Canonical engine har blockerat eller upptäckt ACK-konflikter.',
      issueStatus: 'blocked',
      actionHref: '/admin/ediel/messages',
      actionLabel: 'Visa ACK-kedjor',
    }),
    monitorFromCount({
      key: 'route_resolution',
      title: 'Failed route resolution',
      count: routeFailures,
      healthyText: 'Inga kända route-resolution-problem i aktuell scope.',
      issueText: 'Outbound eller meddelanden saknar tydlig route/kommunikationsprofil.',
      issueStatus: 'blocked',
      actionHref: '/admin/ediel/routes',
      actionLabel: 'Öppna routes',
    }),
    monitorFromCount({
      key: 'payload_preflight',
      title: 'Failed payload preflight',
      count: failedPreflight,
      healthyText: 'Inga blockerade payload-preflight-fel hittades.',
      issueText: 'Meddelanden har stoppats av payload preflight innan skick.',
      issueStatus: 'blocked',
      actionHref: '/admin/ediel/messages?status=failed',
      actionLabel: 'Visa preflight-fel',
    }),
  ]

  const readiness: EdielOpsReadinessCheck[] = [
    readinessCheck(
      'actor_settings',
      'Aktörsprofil finns',
      activeActorSettings > 0,
      `${activeActorSettings} aktiva Ediel-aktörsprofiler hittades.`,
      'Ingen aktiv Ediel-aktörsprofil hittades. Liveflöden ska blockeras tills tenant/aktör är komplett.'
    ),
    readinessCheck(
      'route_profiles',
      'Route-profiler aktiva',
      enabledRouteProfiles > 0,
      `${enabledRouteProfiles} aktiva route-profiler hittades.`,
      'Ingen aktiv route-profil hittades. Systemet kan inte säkert välja mottagare/transport.'
    ),
    readinessCheck(
      'message_rules',
      'Runtime-regler aktiva',
      activeRules > 0,
      `${activeRules} aktiva Ediel message rules hittades.`,
      'Inga aktiva Ediel message rules hittades. Version/ACK-policy kan inte styras säkert.'
    ),
    readinessCheck(
      'smtp_env',
      'SMTP-konfiguration',
      smtpConfigured,
      'SMTP env-konfiguration finns.',
      'SMTP env-konfiguration saknas eller är ofullständig.',
      'warning'
    ),
    readinessCheck(
      'imap_mailbox',
      'IMAP-konfiguration',
      activeMailboxConfigured,
      'Aktiv Ediel-mailbox finns i DB-konfigurationen.',
      'No active Ediel mailbox is configured for this company/environment.',
      'warning'
    ),
    {
      key: 'regression_gate_pending',
      label: 'Regelaktivering låst tills 2.5C',
      status: 'info',
      description:
        '2.5D-1 bygger drift och skydd. Nya tekniska regler ska inte aktiveras som live-regler innan 2.5C regression/golden suite är byggd och grön.',
    },
  ]

  const blockers = readiness.filter((check) => check.status === 'blocked')
  const warnings = readiness.filter((check) => check.status === 'warning')
  if (failedPreflight > 0) {
    blockers.push({
      key: 'payload_preflight_failures',
      label: 'Payload preflight-fel finns',
      status: 'blocked',
      description: `${failedPreflight} meddelanden har blockerats av payload preflight. Lös dessa innan live-send tillåts.`,
    })
  }
  if (routeFailures > 0) {
    blockers.push({
      key: 'route_failures',
      label: 'Route-resolution-fel finns',
      status: 'blocked',
      description: `${routeFailures} route-/outboundproblem hittades. Live-send ska blockeras tills de är lösta.`,
    })
  }
  if (ackOverdue > 0) {
    warnings.push({
      key: 'ack_overdue_warning',
      label: 'Försenade kvittenser finns',
      status: 'warning',
      description: `${ackOverdue} kvittenser är försenade. Detta är driftvarning även om nytt skick fortfarande kan vara tillåtet.`,
    })
  }

  const incidentCounts = new Map<string, number>()
  const warningsPage = { ...recentFailedEvents, items: recentFailedEvents.items.map(row => eventIncident(row, incidentCounts)) }
  const failedPage = { ...recentFailedMessages, items: recentFailedMessages.items.map(messageIncident) }
  const sendLockStatus = blockers.length > 0 ? 'blocked' : warnings.length > 0 ? 'warning' : 'ready'

  return {
    generatedAt: nowIso,
    companyId,
    scope: params.scope,
    metrics,
    monitors,
    readiness,
    reportStarts,
    warnings: warningsPage,
    failedMessages: failedPage,
    incidents: [...failedPage.items, ...warningsPage.items],
    auditTimeline: recentAudit.items.map(row => auditIncident(row, incidentCounts)),
    sendLock: {
      status: sendLockStatus,
      title:
        sendLockStatus === 'ready'
          ? 'Live-send foundation är grön'
          : sendLockStatus === 'warning'
            ? 'Live-send foundation har varningar'
            : 'Live-send ska blockeras vid osäkerhet',
      description:
        sendLockStatus === 'ready'
          ? 'Aktör, route och regelgrund finns. Full regelaktivering kräver fortfarande 2.5C regression.'
          : sendLockStatus === 'warning'
            ? 'Systemet kan köras i test/driftläge men bör inte gå live utan att varningarna är hanterade.'
            : 'Minst en blockerare finns. Systemet ska inte tillåta osäker live-sändning innan blockerare är lösta.',
      blockers,
      warnings,
    },
  }
}
