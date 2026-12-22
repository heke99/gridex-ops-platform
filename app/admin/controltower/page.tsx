import { EDIEL_OPERATIONAL_CASE_SOURCES, isEdielOperationalCaseSource } from '@/lib/ediel/operations/operationalCaseSources'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { getCompanyById, isCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { getAdminPageRequirement, hasPermissionRequirement } from '@/lib/admin/accessModel'
import { resolveAdminSelectedCompanyReadScope, resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { isMissingRelationError } from '@/lib/tenant/scope'
import { supabaseService } from '@/lib/supabase/service'
import { customerCaseTypeLabel } from '@/lib/customer-cases/db'
import { formatStatusLabel } from '@/lib/ui/format'
import { canPresentCompanyOperationalAction, canPresentOperationalAction } from '@/lib/admin/actionPresentation'
import { BATCH2C_AUTOMATION_ACCESS, controlTowerQueueTypeAccess } from '@/lib/operations/automationPermissions'
import {
  createControlTowerCasesAction,
  resolveControlTowerQueueItemAction,
  runControlTowerPeriodMotorAction,
} from './actions'

export const dynamic = 'force-dynamic'

type SearchParams = Promise<{ status?: string; message?: string }>
type CountFilter = { column: string; value: string | string[] | boolean | null; op?: 'eq' | 'in' | 'is' | 'neq' }
type SafeSupabaseQuery = {
  eq: (column: string, value: unknown) => SafeSupabaseQuery
  neq: (column: string, value: unknown) => SafeSupabaseQuery
  in: (column: string, values: readonly unknown[]) => SafeSupabaseQuery
  is: (column: string, value: unknown) => SafeSupabaseQuery
  limit: (count: number) => SafeSupabaseQuery
  order: (column: string, options?: { ascending?: boolean }) => SafeSupabaseQuery
  then: PromiseLike<{ data?: unknown; count?: number | null; error?: unknown }>['then']
}
type RecentCaseRow = { id: string; title: string | null; status: string | null; priority: string | null; created_at: string | null; customer_id: string | null }
type CustomerCaseRow = { id: string; title: string | null; status: string | null; priority: string | null; created_at: string | null; customer_id: string | null; reason_category: string | null; source: string | null; metadata: Record<string, unknown> | null }
type QueueRow = { queue_type: string | null; company_id: string | null; source_id: string | null; title: string | null; severity: string | null; status: string | null; created_at: string | null; payload: Record<string, unknown> | null }

const SEVERITY_LABEL: Record<string, string> = { critical: 'Kritisk', warning: 'Varning', info: 'Info' }

function applyFilter(query: SafeSupabaseQuery, filter: CountFilter): SafeSupabaseQuery {
  if (filter.op === 'in') return query.in(filter.column, Array.isArray(filter.value) ? filter.value : [])
  if (filter.op === 'is') return query.is(filter.column, filter.value)
  if (filter.op === 'neq') return query.neq(filter.column, filter.value)
  return query.eq(filter.column, filter.value)
}
function isSafeDbError(error: unknown): boolean {
  const code = String((error as { code?: string } | null)?.code ?? '')
  return isMissingRelationError(error) || ['42703', '42P01', 'PGRST204', 'PGRST205'].includes(code)
}
async function safeCount(table: string, companyId: string | null, filters: CountFilter[] = []): Promise<number> {
  try {
    let query = supabaseService.from(table).select('*', { count: 'exact', head: true }) as unknown as SafeSupabaseQuery
    if (companyId) query = query.eq('company_id', companyId)
    for (const filter of filters) query = applyFilter(query, filter)
    const { count, error } = await query
    if (error) throw error
    return count ?? 0
  } catch (error) {
    if (isSafeDbError(error)) return 0
    throw error
  }
}
async function safeRows<T>(table: string, companyId: string | null, select: string, filters: CountFilter[] = [], limit = 8): Promise<T[]> {
  try {
    let query = supabaseService.from(table).select(select).limit(limit) as unknown as SafeSupabaseQuery
    if (companyId) query = query.eq('company_id', companyId)
    for (const filter of filters) query = applyFilter(query, filter)
    query = query.order('created_at', { ascending: false })
    const { data, error } = await query
    if (error) throw error
    return (data ?? []) as T[]
  } catch (error) {
    if (isSafeDbError(error)) return []
    throw error
  }
}
function toneClass(tone: 'danger' | 'warning' | 'success' | 'info') {
  if (tone === 'danger') return 'border-red-200 bg-red-50 text-red-800'
  if (tone === 'warning') return 'border-amber-200 bg-amber-50 text-amber-800'
  if (tone === 'success') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  return 'border-slate-200 bg-white text-slate-800'
}
function StatCard({ label, value, href, tone = 'info' }: { label: string; value: number; href?: string; tone?: 'danger' | 'warning' | 'success' | 'info' }) {
  const content = <><p className="text-xs font-semibold uppercase tracking-[0.18em] opacity-75">{label}</p><p className="mt-3 text-3xl font-semibold">{value}</p></>
  const className = `rounded-3xl border p-5 shadow-sm ${href ? 'transition hover:shadow-md ' : ''}${toneClass(tone)}`
  return href ? <Link href={href} className={className}>{content}</Link> : <div className={className}>{content}</div>
}
function formatDate(value: string | null | undefined) {
  if (!value) return '—'
  return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

export default async function AdminControlTowerPage({ searchParams }: { searchParams: SearchParams }) {
  const context = await requireAdminPageKeyAccess('operations.control_tower')
  const tenantScope = await resolveAdminTenantReadScope(context)
  const companyScope = await resolveAdminSelectedCompanyReadScope(context, { allowMissing: true })
  const canRunAutomation = await canPresentOperationalAction(BATCH2C_AUTOMATION_ACCESS, companyScope.companyId)
  const resolvedSearchParams = await searchParams
  const companyId = tenantScope.companyId
  if (!tenantScope.isPlatformAdmin && !companyId) {
    return <div className="min-h-screen bg-slate-50"><AdminHeader title="Driftöversikt" userEmail={context.email} workspaceName="Bolag saknas" workspaceMode="tenant" /><main className="p-6"><section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-amber-950"><h1 className="text-xl font-semibold">Bolagskoppling saknas</h1><p>Välj ett aktivt bolag för att läsa driftärenden.</p></section></main></div>
  }
  const canReadCases = tenantScope.isPlatformAdmin || hasPermissionRequirement(context.permissions, getAdminPageRequirement('customer.cases'))
  const canReadSupport = tenantScope.isPlatformAdmin || hasPermissionRequirement(context.permissions, getAdminPageRequirement('support.cases'))
  const canReadBilling = tenantScope.isPlatformAdmin || hasPermissionRequirement(context.permissions, getAdminPageRequirement('billing.workspace'))
  const canOpen = (pageKey: Parameters<typeof getAdminPageRequirement>[0]) => tenantScope.isPlatformAdmin || hasPermissionRequirement(context.permissions, getAdminPageRequirement(pageKey))
  const canOpenTasks = canOpen('operations.tasks')
  const exceptionTaskStatuses = ['open', 'in_progress', 'blocked', 'pending_review']
  const exceptionCaseStatuses = ['open', 'action_required', 'awaiting_external_response', 'billing_blocked', 'manual_follow_up']

  const [openTasks, highTasks, customerCases, edielCases, switchBlocked, outboundFailed, outboundUnresolved, meteringGaps, blockedBilling, recentTasks, recentCustomerCases, queueRows] = await Promise.all([
    safeCount('customer_operation_tasks', companyId, [{ column: 'status', op: 'in', value: exceptionTaskStatuses }]),
    safeCount('customer_operation_tasks', companyId, [{ column: 'status', op: 'in', value: exceptionTaskStatuses }, { column: 'priority', op: 'in', value: ['high', 'critical'] }]),
    safeCount('customer_cases', companyId, [{ column: 'status', op: 'in', value: exceptionCaseStatuses }]),
    safeCount('customer_cases', companyId, [{ column: 'source', op: 'in', value: [...EDIEL_OPERATIONAL_CASE_SOURCES] }, { column: 'status', op: 'in', value: exceptionCaseStatuses }]),
    safeCount('supplier_switch_requests', companyId, [{ column: 'status', op: 'in', value: ['blocked', 'rejected', 'cancelled'] }]),
    safeCount('outbound_requests', companyId, [{ column: 'status', value: 'failed' }]),
    safeCount('outbound_requests', companyId, [{ column: 'channel_type', value: 'unresolved' }]),
    safeCount('gridex_batch_2c_drift_queue_v', companyId, [{ column: 'queue_type', value: 'metering_period_gap' }]),
    safeCount('billing_underlays', companyId, [{ column: 'readiness_status', op: 'in', value: ['warning', 'blocked', 'requires_correction'] }]),
    safeRows<RecentCaseRow>('customer_operation_tasks', companyId, 'id,title,status,priority,created_at,customer_id', [{ column: 'status', op: 'in', value: exceptionTaskStatuses }], 8),
    safeRows<CustomerCaseRow>('customer_cases', companyId, 'id,title,status,priority,created_at,customer_id,reason_category,source,metadata', [{ column: 'status', op: 'in', value: exceptionCaseStatuses }], 8),
    safeRows<QueueRow>('gridex_batch_2c_drift_queue_v', companyId, 'queue_type,company_id,source_id,title,severity,status,created_at,payload', [], 8),
  ])
  // H33: one requirement per queue type, the same one the action enforces on the stored row type.
  const rowKey = (companyId: string, queueType: string) => `${companyId}|${queueType}`
  const rowGrants = [...new Set(queueRows.flatMap((row) =>
    row.company_id && row.source_id && row.queue_type && controlTowerQueueTypeAccess(row.queue_type) ? [rowKey(row.company_id, row.queue_type)] : []))]
  const operationalCompanies = new Map<string, Promise<boolean>>()
  const companyIsOperational = (id: string) => {
    if (!operationalCompanies.has(id)) operationalCompanies.set(id, getCompanyById(id).then((company) => Boolean(company && isCompanyOperationalForWrites(company.status))))
    return operationalCompanies.get(id) as Promise<boolean>
  }
  const resolvableRows = new Set(await Promise.all(rowGrants.map(async (key) => {
    const [id, queueType] = key.split('|')
    const requirement = controlTowerQueueTypeAccess(queueType)
    if (!requirement || !await canPresentCompanyOperationalAction(requirement, id)) return null
    return await companyIsOperational(id) ? key : null
  })))
  const exceptionSignals = openTasks + customerCases + switchBlocked + outboundFailed + outboundUnresolved + meteringGaps + blockedBilling
  const workspaceName = tenantScope.isPlatformAdmin ? 'Gridex Platform' : companyScope.companyName ?? 'Bolag saknas'

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader title="Driftöversikt" subtitle="Bara det som kräver åtgärd visas. Normala flöden döljs." userEmail={context.email} workspaceName={workspaceName} workspaceMode={tenantScope.isPlatformAdmin ? 'platform' : 'tenant'} />
      <main className="space-y-6 p-6 lg:p-8">
        {resolvedSearchParams.message ? <section className={`rounded-3xl border p-4 text-sm font-semibold ${resolvedSearchParams.status === 'error' ? toneClass('danger') : toneClass('success')}`}>{resolvedSearchParams.message}</section> : null}

        <section className={`rounded-3xl border p-6 shadow-sm ${exceptionSignals > 0 ? toneClass('warning') : toneClass('success')}`}>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] opacity-75">Öppna avvikelsesignaler</p>
          <p className="mt-2 text-4xl font-semibold">{exceptionSignals}</p>
          <p className="mt-2 text-sm">Normal drift, godkända flöden och aktiva leverantörsbyten utan problem räknas inte här.</p>
        </section>

        <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Driftuppgifter" value={openTasks} href={canOpenTasks ? '/admin/operations/tasks' : undefined} tone={openTasks > 0 ? 'warning' : 'success'} />
          <StatCard label="Hög prioritet" value={highTasks} href={canOpenTasks ? '/admin/operations/tasks' : undefined} tone={highTasks > 0 ? 'danger' : 'success'} />
          <StatCard label="Kundärenden (alla källor)" value={customerCases} tone={customerCases > 0 ? 'warning' : 'success'} />
          <StatCard label="Öppna Ediel-ärenden" value={edielCases} href={canReadCases ? '/admin/ediel/operational-cases?view=exceptions' : undefined} tone={edielCases > 0 ? 'warning' : 'success'} />
          <StatCard label="Blockerade leverantörsbyten" value={switchBlocked} href={canOpen('operations.switches') ? '/admin/operations/switches' : undefined} tone={switchBlocked > 0 ? 'danger' : 'success'} />
          <StatCard label="Utskick med fel" value={outboundFailed} href={canOpen('outbound.queue') ? '/admin/outbound' : undefined} tone={outboundFailed > 0 ? 'danger' : 'success'} />
          <StatCard label="Utskicksväg saknas" value={outboundUnresolved} href={canOpen('outbound.unresolved') ? '/admin/outbound/unresolved' : undefined} tone={outboundUnresolved > 0 ? 'warning' : 'success'} />
          <StatCard label="Mätvärdesluckor" value={meteringGaps} href={canOpen('outbound.missing_meter_values') ? '/admin/outbound/missing-meter-values' : undefined} tone={meteringGaps > 0 ? 'warning' : 'success'} />
          <StatCard label="Faktura blockerad" value={blockedBilling} href={canReadBilling ? '/admin/billing' : undefined} tone={blockedBilling > 0 ? 'danger' : 'success'} />
        </section>

        <section className="grid gap-6 xl:grid-cols-[1fr_360px]">
          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-start justify-between gap-4"><div><h2 className="text-lg font-semibold text-slate-950">Kräver åtgärd</h2><p className="mt-1 text-sm text-slate-600">Ärenden och driftuppgifter som behöver åtgärdas.</p></div>{canOpenTasks ? <Link href="/admin/operations/tasks" className="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Öppna driftkö</Link> : null}</div>
            <div className="mt-5 space-y-3">
              {recentTasks.length === 0 && recentCustomerCases.length === 0 && queueRows.length === 0 ? <p className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">Inga öppna avvikelser hittades för valt bolag.</p> : null}
              {recentCustomerCases.map((row) => {
                const href = isEdielOperationalCaseSource(row.source)
                  ? (canReadCases ? `/admin/ediel/operational-cases?caseId=${encodeURIComponent(row.id)}` : null)
                  : ((row.metadata?.support_case === true || String(row.source ?? '').startsWith('tenant_support_')) && canReadSupport ? '/admin/customer-cases' : null)
                const content = <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-semibold text-slate-950">{row.title ?? 'Kundärende'}</p><p className="mt-1 text-xs text-slate-500">{customerCaseTypeLabel(row.reason_category)} · {formatDate(row.created_at)}</p>{isEdielOperationalCaseSource(row.source) && !canReadCases ? <p className="mt-1 text-xs text-slate-600">Ärendedetaljer kräver ärendeläsbehörighet.</p> : null}</div><span className="rounded-full border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-600">{formatStatusLabel(row.priority ?? 'normal', 'Normal', 'Behöver granskning')} · {formatStatusLabel(row.status ?? 'open', 'Öppen', 'Behöver granskning')}</span></div>
                return href ? <Link key={`case-${row.id}`} href={href} className="block rounded-2xl border border-slate-200 p-4 hover:bg-slate-50">{content}</Link> : <article key={`case-${row.id}`} className="rounded-2xl border border-slate-200 p-4">{content}</article>
              })}
              {recentTasks.map((row) => <Link key={`task-${row.id}`} href={canOpenTasks ? '/admin/operations/tasks' : '#'} aria-disabled={!canOpenTasks} className={`block rounded-2xl border border-slate-200 p-4 ${canOpenTasks ? 'hover:bg-slate-50' : 'pointer-events-none'}`}><div className="flex flex-wrap items-center justify-between gap-3"><p className="font-semibold text-slate-950">{row.title ?? 'Driftuppgift'}</p><span className="rounded-full border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-600">{formatStatusLabel(row.priority ?? 'normal', 'Normal', 'Behöver granskning')} · {formatStatusLabel(row.status ?? 'open', 'Öppen', 'Behöver granskning')}</span></div><p className="mt-2 text-xs text-slate-500">{formatDate(row.created_at)}</p></Link>)}
              {queueRows.map((row) => {
                const key = `${row.queue_type}-${row.source_id}`
                const heading = (
                  <div>
                    <p className="font-semibold text-slate-950">{row.title ?? row.queue_type ?? 'Driftkö'}</p>
                    <p className="mt-1 text-xs text-slate-500">{SEVERITY_LABEL[row.severity ?? 'info'] ?? 'Info'} · {formatDate(row.created_at)}</p>
                  </div>
                )
                if (row.queue_type === 'billing_export_item') {
                  const underlay = row.payload?.billing_underlay_id
                  const href = typeof underlay === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(underlay)
                    ? `/admin/billing/underlays/${encodeURIComponent(underlay)}` : '/admin/billing'
                  return (
                    <article key={key} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 p-4">
                      {heading}
                      {canReadBilling ? <Link href={href} className="text-sm font-semibold underline">Öppna fakturaunderlag</Link>
                        : <p className="text-sm text-slate-600">Blockeringen hanteras i faktureringen.</p>}
                    </article>
                  )
                }
                if (!row.company_id || !row.source_id || !row.queue_type || !resolvableRows.has(rowKey(row.company_id, row.queue_type))) {
                  return <article key={key} className="rounded-2xl border border-slate-200 p-4">{heading}</article>
                }
                return (
                  <form key={key} action={resolveControlTowerQueueItemAction} className="rounded-2xl border border-slate-200 p-4">
                    <input type="hidden" name="company_id" value={row.company_id ?? ''} />
                    <input type="hidden" name="queue_type" value={row.queue_type ?? ''} />
                    <input type="hidden" name="source_id" value={row.source_id ?? ''} />
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      {heading}
                      <button className="rounded-2xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">Markera hanterad</button>
                    </div>
                  </form>
                )
              })}
            </div>
          </div>

          {canRunAutomation || canReadSupport || canOpen('operations.automation') ? <aside className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-slate-950">Snabbåtgärder</h2>
            {canRunAutomation ? <form action={runControlTowerPeriodMotorAction} className="rounded-2xl border border-slate-200 p-4"><p className="text-sm font-semibold text-slate-900">Kör periodmotor</p><p className="mt-1 text-xs text-slate-600">Identifierar mätvärdesluckor och förbereder begäranden och uppföljning.</p><div className="mt-3 grid gap-2"><input aria-label="Startmånad, t.ex. 2026-01" name="start_month" placeholder="Startmånad, t.ex. 2026-01" className="rounded-xl border border-slate-300 px-3 py-2 text-sm" /><input aria-label="Slutmånad, t.ex. 2026-05" name="end_month" placeholder="Slutmånad, t.ex. 2026-05" className="rounded-xl border border-slate-300 px-3 py-2 text-sm" /></div><button className="mt-3 w-full rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800">Kör</button></form> : null}
            {canRunAutomation ? <form action={createControlTowerCasesAction} className="rounded-2xl border border-slate-200 p-4"><p className="text-sm font-semibold text-slate-900">Skapa driftuppgifter från köer</p><p className="mt-1 text-xs text-slate-600">Följer upp mätvärdesluckor och blockerade faktura- eller partnerexportrader.</p><button className="mt-3 w-full rounded-2xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Skapa/uppdatera driftuppgifter</button></form> : null}
            {canOpen('operations.automation') ? <Link href="/admin/operations/automation" className="block rounded-2xl border border-slate-200 p-4 text-sm font-semibold text-slate-800 hover:bg-slate-50">Öppna automatiska körningar →</Link> : null}
            {canReadSupport ? <Link href="/admin/customer-cases" className="block rounded-2xl border border-slate-200 p-4 text-sm font-semibold text-slate-800 hover:bg-slate-50">Öppna supportärenden →</Link> : null}
          </aside> : null}
        </section>
      </main>
    </div>
  )
}
