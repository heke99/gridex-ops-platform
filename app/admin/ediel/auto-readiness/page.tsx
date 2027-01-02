import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import { readinessLabel } from './labels'
import { mailEnvironment } from '@/lib/ui/mailLabels'
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { listActorSendReadiness, type ActorSendReadinessRow } from '@/lib/ediel/operations/actorAutoReadiness'
import { supabaseService } from '@/lib/supabase/service'
import { applyActorAutoSendReadinessAction, confirmSafeBlankSubaddressesAction, refreshActorCertificatesAction, runActorReadinessBackfillAction } from './actions'

export const dynamic = 'force-dynamic'

type PageProps = {
  searchParams?: Promise<{ role?: string; family?: string; status?: string; q?: string; autoRun?: string }>
}

type RunRow = {
  id: string
  run_type: string
  status: string
  started_at: string
  finished_at: string | null
  checked_actor_count: number | null
  checked_route_count: number | null
  checked_certificate_count: number | null
  auto_enabled_count: number | null
  auto_disabled_count: number | null
  failed_count: number | null
}

type CertRow = {
  id: string
  actor_id: string | null
  ediel_id: string | null
  environment: string
  purpose: string
  status: string
  fingerprint_sha256: string | null
  subject: string | null
  issuer: string | null
  valid_from: string | null
  valid_to: string | null
  last_checked_at: string | null
  next_check_at: string | null
}


type RoleReadinessRow = {
  role_group: string
  actor_count: number | null
  supplier_switch_ready_count: number | null
  excluded_from_electricity_scope_count: number | null
  manual_review_required_count: number | null
  missing_or_invalid_certificate_count: number | null
  missing_prodat_route_count: number | null
  unsafe_or_missing_subaddress_count: number | null
  missing_contact_path_count: number | null
  missing_ediel_id_count: number | null
  open_blocking_conflicts_count: number | null
}

type GridOwnerSupplierSwitchRow = {
  platform_market_actor_id: string
  actor_name: string | null
  ediel_id: string | null
  supplier_switch_readiness_status: string | null
  can_start_supplier_switch: boolean | null
  is_electricity_grid_owner_scope: boolean | null
  electricity_scope_status: string | null
  missing_or_invalid_certificate: boolean | null
  missing_prodat_route: boolean | null
  unsafe_or_missing_subaddress: boolean | null
  missing_contact_path: boolean | null
  missing_ediel_id: boolean | null
  manual_review_required: boolean | null
}

type ActorSummary = {
  actor_id: string
  actor_name: string | null
  ediel_id: string | null
  actor_roles: string[]
  routes: ActorSendReadinessRow[]
  electricityRoutes: ActorSendReadinessRow[]
  routeCount: number
  prodatCount: number
  utiltsCount: number
  autoSendEnabledCount: number
  readyCount: number
  missingRequiredCertificateCount: number
  hardBlockedCount: number
  status: 'ready' | 'partial' | 'missing_required_certificate' | 'blocked' | 'needs_review' | 'no_electricity_routes'
  primaryBlocker: string | null
  blockingReasons: string[]
  lastCheckedAt: string | null
  nextCheckAt: string | null
}

function asTextArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item ?? '').trim()).filter(Boolean)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return []
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) return parsed.map((item) => String(item ?? '').trim()).filter(Boolean)
    } catch {}
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      return trimmed.slice(1, -1).split(',').map((item) => item.replace(/^"|"$/g, '').trim()).filter(Boolean)
    }
    return [trimmed]
  }
  return []
}

function safeDateValue(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  const textValue = String(value)
  const timestamp = Date.parse(textValue)
  return Number.isFinite(timestamp) ? textValue : null
}

function normalizeReadinessRow(row: ActorSendReadinessRow): ActorSendReadinessRow {
  return {
    ...row,
    actor_id: String(row.actor_id ?? `unknown-${row.route_id ?? 'route'}`),
    route_id: String(row.route_id ?? `${row.actor_id ?? 'unknown'}-${row.message_family ?? 'route'}-${row.communication_address ?? 'no-address'}`),
    actor_roles: asTextArray(row.actor_roles),
    blocking_reasons: asTextArray(row.blocking_reasons),
    warnings: asTextArray(row.warnings),
    last_checked_at: safeDateValue(row.last_checked_at),
    next_check_at: safeDateValue(row.next_check_at),
    certificate_valid_to: safeDateValue(row.certificate_valid_to),
  }
}

function normalizeCertificate(row: CertRow): CertRow {
  return {
    ...row,
    id: String(row.id ?? `${row.ediel_id ?? 'unknown'}-${row.environment ?? 'env'}-${row.purpose ?? 'purpose'}`),
    fingerprint_sha256: row.fingerprint_sha256 ? String(row.fingerprint_sha256) : null,
    valid_to: safeDateValue(row.valid_to),
    next_check_at: safeDateValue(row.next_check_at),
  }
}

function actorMatchesRoleFilter(roles: string[] | null | undefined, filter: string) {
  const normalized = (roles ?? []).map((role) => String(role).toLowerCase())
  if (!filter || filter === 'all') return true
  if (filter === 'grid_owner') return normalized.some((role) => ['grid_owner', 'network_owner', 'netowner'].includes(role))
  if (filter === 'electricity_supplier') return normalized.some((role) => ['electricity_supplier', 'supplier', 'powersupplier'].includes(role))
  if (filter === 'energy_service_company') return normalized.some((role) => ['energy_service_company', 'esp', 'asp'].includes(role))
  if (filter === 'system_supplier') return normalized.some((role) => ['system_supplier', 'systemleverantor', 'systemleverantör'].includes(role))
  if (filter === 'balance_responsible_party') return normalized.some((role) => ['balance_responsible_party', 'balanceresponsible', 'balanceresponsibleparty', 'balanceresponsible', 'brp', 'bsp'].includes(role))
  if (filter === 'gas') return normalized.some((role) => ['gas_grid_owner', 'gas_owner', 'gas_network_owner', 'gas_distribution_system_operator', 'gasnat', 'gasnät'].includes(role))
  return normalized.includes(filter)
}

function field(value: string | number | boolean | null | undefined) {
  if (value === null || value === undefined || value === '') return '—'
  return String(value)
}

function roleLabel(role: string) {
  const value = role.toLowerCase()
  if (actorMatchesRoleFilter([value], 'grid_owner')) return 'Nätägare'
  if (actorMatchesRoleFilter([value], 'electricity_supplier')) return 'Elleverantör'
  if (actorMatchesRoleFilter([value], 'energy_service_company')) return 'Energitjänsteföretag'
  if (actorMatchesRoleFilter([value], 'system_supplier')) return 'Systemleverantör'
  if (actorMatchesRoleFilter([value], 'gas')) return 'Gasnät'
  if (value === 'bsp') return 'Leverantör av balanstjänster'
  if (actorMatchesRoleFilter([value], 'balance_responsible_party')) return 'Balansansvarig'
  return ['electricity_grid_owner', 'balance_responsible', 'other'].includes(value) ? statusLabel(value) : 'Övrig roll'
}

function statusLabel(value: string | null | undefined) {
  switch (value) {
    case 'ready': return 'Klar'
    case 'partial': return 'Delvis klar'
    case 'blocked': return 'Blockerad'
    case 'missing_required_certificate': return 'Certifikat för avtalsärenden saknas'
    case 'no_electricity_routes': return 'Saknar sändningsvägar för elhandel'
    case 'ready_for_auto_send': return 'Redo för automatiska utskick'
    case 'missing_certificate': return 'Saknar certifikat'
    case 'missing_or_invalid_certificate': return 'Saknar/ogiltigt certifikat'
    case 'missing_prodat_route': return 'Saknar sändningsväg för avtalsärenden'
    case 'unsafe_or_missing_subaddress': return 'Saknar/osäker subadress'
    case 'missing_contact_path': return 'Saknar kontaktväg'
    case 'missing_ediel_id': return 'Saknar Ediel-ID'
    case 'expired_certificate': return 'Certifikat utgånget'
    case 'certificate_expires_soon': return 'Certifikat går ut snart'
    case 'missing_smtp_address': return 'Saknar e-postadress för SMTP'
    case 'needs_manual_review': return 'Behöver granskning'
    case 'needs_review': return 'Behöver granskning'
    case 'manual_review_required': return 'Manuell granskning'
    case 'excluded_from_electricity_scope': return 'Exkluderad från elhandel'
    case 'gas_grid_owner': return 'Gas, separat hantering'
    case 'electricity_grid_owner': return 'Elnät'
    case 'electricity_supplier': return 'Elhandlare'
    case 'system_supplier': return 'Systemleverantör'
    case 'energy_service_company': return 'Energitjänst/ASP/ESP'
    case 'balance_responsible': return 'Balansansvarig'
    case 'other': return 'Övrigt'
    default: return readinessLabel(value)
  }
}

function tone(value: string | null | undefined) {
  if (value === 'ready' || value === 'ready_for_auto_send') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  if (value === 'excluded_from_electricity_scope' || value === 'gas_grid_owner') return 'border-slate-200 bg-slate-50 text-slate-700'
  if (value === 'partial') return 'border-sky-200 bg-sky-50 text-sky-800'
  if (value === 'missing_required_certificate' || value === 'missing_certificate' || value === 'expired_certificate') return 'border-red-200 bg-red-50 text-red-800'
  if (value === 'blocked') return 'border-red-300 bg-red-100 text-red-900'
  if (value === 'certificate_expires_soon' || value === 'route_not_verified' || value === 'needs_manual_review' || value === 'needs_review') return 'border-amber-200 bg-amber-50 text-amber-900'
  return 'border-slate-200 bg-slate-50 text-slate-700'
}

function isElectricityRoute(row: ActorSendReadinessRow) {
  const family = String(row.message_family ?? '').toUpperCase()
  const subaddress = String(row.subaddress ?? '').toUpperCase()
  return ['PRODAT', 'UTILTS'].includes(family) && subaddress !== 'GAS'
}

function routeMatchesFamilyFilter(row: ActorSendReadinessRow, familyFilter: string) {
  const family = String(row.message_family ?? '').toUpperCase()
  const subaddress = String(row.subaddress ?? '').toUpperCase()
  return familyFilter === 'all'
    || (familyFilter === 'electricity' && ['PRODAT', 'UTILTS'].includes(family) && subaddress !== 'GAS')
    || family === familyFilter.toUpperCase()
}

function summarizeActors(rows: ActorSendReadinessRow[]): ActorSummary[] {
  const byActor = new Map<string, ActorSendReadinessRow[]>()
  for (const row of rows) {
    const key = row.actor_id
    byActor.set(key, [...(byActor.get(key) ?? []), row])
  }

  return Array.from(byActor.entries()).map(([actor_id, routes]) => {
    const first = routes[0]
    const electricityRoutes = routes.filter(isElectricityRoute)
    const relevant = electricityRoutes.length > 0 ? electricityRoutes : routes
    const blockingReasons = Array.from(new Set(relevant.flatMap((route) => asTextArray(route.blocking_reasons)))).sort((a, b) => a.localeCompare(b, 'sv'))
    const hardBlockedReasons = new Set(['party_id_mismatch', 'interchange_party_id_mismatch', 'wrong_environment', 'missing_transport_channel', 'tenant_routing_not_verified', 'route_not_active', 'route_not_verified'])
    const hardBlockedCount = relevant.filter((route) => asTextArray(route.blocking_reasons).some((reason) => hardBlockedReasons.has(reason))).length
    const missingRequiredCertificateCount = relevant.filter((route) => route.requires_certificate === true && route.certificate_status !== 'valid').length
    const readyCount = relevant.filter((route) => route.readiness_status === 'ready_for_auto_send').length
    const autoSendEnabledCount = relevant.filter((route) => route.auto_send_allowed === true).length
    const routeCount = relevant.length
    const prodatCount = relevant.filter((route) => String(route.message_family ?? '').toUpperCase() === 'PRODAT').length
    const utiltsCount = relevant.filter((route) => String(route.message_family ?? '').toUpperCase() === 'UTILTS').length

    let status: ActorSummary['status'] = 'needs_review'
    let primaryBlocker: string | null = blockingReasons[0] ?? null
    if (electricityRoutes.length === 0) {
      status = 'no_electricity_routes'
      primaryBlocker = 'no_electricity_routes'
    } else if (hardBlockedCount > 0) {
      status = 'blocked'
      primaryBlocker = blockingReasons.find((reason) => hardBlockedReasons.has(reason)) ?? 'blocked'
    } else if (readyCount === routeCount && routeCount > 0) {
      status = 'ready'
      primaryBlocker = null
    } else if (readyCount > 0 && missingRequiredCertificateCount > 0) {
      status = 'partial'
      primaryBlocker = 'missing_required_certificate'
    } else if (missingRequiredCertificateCount > 0) {
      status = 'missing_required_certificate'
      primaryBlocker = 'missing_required_certificate'
    } else if (readyCount > 0) {
      status = 'partial'
      primaryBlocker = blockingReasons[0] ?? null
    }

    return {
      actor_id,
      actor_name: first?.actor_name ?? null,
      ediel_id: first?.ediel_id ?? null,
      actor_roles: asTextArray(first?.actor_roles),
      routes,
      electricityRoutes,
      routeCount,
      prodatCount,
      utiltsCount,
      autoSendEnabledCount,
      readyCount,
      missingRequiredCertificateCount,
      hardBlockedCount,
      status,
      primaryBlocker,
      blockingReasons,
      lastCheckedAt: relevant.map((row) => row.last_checked_at).filter(Boolean).sort().at(-1) ?? null,
      nextCheckAt: relevant.map((row) => row.next_check_at).filter(Boolean).sort()[0] ?? null,
    }
  })
}

function summarizeStatus(rows: ActorSummary[]) {
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(row.status, (counts.get(row.status) ?? 0) + 1)
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])
}

// Older auto_send_apply summaries store zero even when the journal has checks.
// Read just one completed run, never an id taken directly from the query string.
async function autoSendEvidence(runId: string) {
  const actors = new Set<string>()
  const routes = new Set<string>()
  const checks = new Set<string>()
  let total: number | null = null
  do {
    const start = checks.size
    const { data, error, count } = await supabaseService
      .from('platform_actor_readiness_checks')
      .select('id,run_id,actor_id,route_id', { count: 'exact' })
      .eq('run_id', runId)
      .eq('check_type', 'auto_send')
      .order('id')
      .range(start, start + 999)
    if (error || !data || count === null || !Number.isSafeInteger(count) || count < 0 ||
        (total !== null && total !== count) || start + data.length > count || (!data.length && start < count)) return null
    total = count
    for (const row of data) {
      if (!row.id || checks.has(row.id) || row.run_id !== runId || !row.actor_id || !row.route_id) return null
      checks.add(row.id)
      actors.add(row.actor_id)
      routes.add(row.route_id)
    }
  } while (checks.size < total)
  return { actors: actors.size, routes: routes.size }
}

async function loadRuns(): Promise<RunRow[]> {
  const result = await supabaseService
    .from('platform_actor_readiness_runs')
    .select('id,run_type,status,started_at,finished_at,checked_actor_count,checked_route_count,checked_certificate_count,auto_enabled_count,auto_disabled_count,failed_count')
    .order('started_at', { ascending: false })
    .limit(8)

  if (result.error) {
    if (['42P01', '42703', 'PGRST205'].includes(result.error.code ?? '')) return []
    throw result.error
  }
  return (result.data ?? []) as RunRow[]
}

async function loadRoleReadinessSummary(): Promise<RoleReadinessRow[]> {
  const result = await supabaseService
    .from('actor_readiness_by_role_v')
    .select('role_group,actor_count,supplier_switch_ready_count,excluded_from_electricity_scope_count,manual_review_required_count,missing_or_invalid_certificate_count,missing_prodat_route_count,unsafe_or_missing_subaddress_count,missing_contact_path_count,missing_ediel_id_count,open_blocking_conflicts_count')

  if (result.error) {
    if (['42P01', '42703', 'PGRST205'].includes(result.error.code ?? '')) return []
    throw result.error
  }
  return (result.data ?? []) as RoleReadinessRow[]
}

async function loadGridOwnerSupplierSwitchReadiness(): Promise<GridOwnerSupplierSwitchRow[]> {
  const result = await supabaseService
    .from('grid_owner_supplier_switch_readiness_v')
    .select('platform_market_actor_id,actor_name,ediel_id,supplier_switch_readiness_status,can_start_supplier_switch,is_electricity_grid_owner_scope,electricity_scope_status,missing_or_invalid_certificate,missing_prodat_route,unsafe_or_missing_subaddress,missing_contact_path,missing_ediel_id,manual_review_required')
    .limit(1000)

  if (result.error) {
    if (['42P01', '42703', 'PGRST205'].includes(result.error.code ?? '')) return []
    throw result.error
  }
  return (result.data ?? []) as GridOwnerSupplierSwitchRow[]
}

async function loadCertificates(): Promise<CertRow[]> {
  const result = await supabaseService
    .from('platform_actor_certificates')
    .select('id,actor_id,ediel_id,environment,purpose,status,fingerprint_sha256,subject,issuer,valid_from,valid_to,last_checked_at,next_check_at')
    .order('next_check_at', { ascending: true, nullsFirst: true })
    .limit(40)

  if (result.error) {
    if (['42P01', '42703', 'PGRST205'].includes(result.error.code ?? '')) return []
    throw result.error
  }
  return ((result.data ?? []) as CertRow[]).map(normalizeCertificate)
}

export default async function EdielAutoReadinessPage({ searchParams }: PageProps) {
  await requirePlatformAdminAccess()
  const params = searchParams ? await searchParams : {}
  const roleFilter = params.role ?? 'all'
  const familyFilter = params.family ?? 'electricity'
  const statusFilter = params.status ?? 'all'
  const queryFilter = String(params.q ?? '').trim().toLowerCase()
  const loadErrors: string[] = []
  const [rawRows, runs, certificates, roleReadiness, gridOwnerReadiness] = await Promise.all([
    listActorSendReadiness(3000).catch(() => {
      loadErrors.push(adminProblem('GX-EDIEL-AUTO-READINESS-01', 'Sändningsberedskapen kunde inte läsas.'))
      return [] as ActorSendReadinessRow[]
    }),
    loadRuns().catch(() => {
      loadErrors.push(adminProblem('GX-EDIEL-AUTO-READINESS-02', 'Körningshistoriken kunde inte läsas.'))
      return [] as RunRow[]
    }),
    loadCertificates().catch(() => {
      loadErrors.push(adminProblem('GX-EDIEL-AUTO-READINESS-03', 'Certifikatkontrollerna kunde inte läsas.'))
      return [] as CertRow[]
    }),
    loadRoleReadinessSummary().catch(() => {
      loadErrors.push(adminProblem('GX-EDIEL-AUTO-READINESS-04', 'Beredskapen per roll kunde inte läsas.'))
      return [] as RoleReadinessRow[]
    }),
    loadGridOwnerSupplierSwitchReadiness().catch(() => {
      loadErrors.push(adminProblem('GX-EDIEL-AUTO-READINESS-05', 'Nätägarnas beredskap kunde inte läsas.'))
      return [] as GridOwnerSupplierSwitchRow[]
    }),
  ])
  const finished = runs.filter(run => run.run_type === 'auto_send_apply' && run.finished_at &&
    (run.status === 'completed' || run.status === 'completed_with_issues'))
  const selected = finished.find(run => run.id === params.autoRun) ?? finished[0]
  const evidence = selected ? await autoSendEvidence(selected.id).catch(() => null) : null
  const rows = rawRows.map(normalizeReadinessRow)
  const filteredRows = rows.filter((row) => {
    const matchesFamily = routeMatchesFamilyFilter(row, familyFilter)
    const matchesRole = actorMatchesRoleFilter(row.actor_roles, roleFilter)
    const matchesQuery = !queryFilter || [row.actor_name, row.ediel_id, row.communication_address, row.message_family, row.subaddress, ...(row.actor_roles ?? [])]
      .filter(Boolean)
      .some((item) => String(item).toLowerCase().includes(queryFilter))
    return matchesFamily && matchesRole && matchesQuery
  })
  const actorSummaries = summarizeActors(filteredRows)
    .filter((summary) => statusFilter === 'all' || summary.status === statusFilter || summary.primaryBlocker === statusFilter)
    .sort((a, b) => {
      const statusOrder = ['blocked', 'missing_required_certificate', 'partial', 'needs_review', 'no_electricity_routes', 'ready']
      const byStatus = statusOrder.indexOf(a.status) - statusOrder.indexOf(b.status)
      if (byStatus !== 0) return byStatus
      return field(a.actor_name).localeCompare(field(b.actor_name), 'sv')
    })

  const electricityGridOwners = gridOwnerReadiness.filter((row) => row.is_electricity_grid_owner_scope === true)
  const excludedGridOwners = gridOwnerReadiness.filter((row) => row.electricity_scope_status === 'excluded_from_electricity_scope')
  const gridOwnerMetric = {
    total: electricityGridOwners.length,
    ready: electricityGridOwners.filter((row) => row.can_start_supplier_switch === true).length,
    missingCertificate: electricityGridOwners.filter((row) => row.missing_or_invalid_certificate === true).length,
    missingRoute: electricityGridOwners.filter((row) => row.missing_prodat_route === true).length,
    missingSubaddress: electricityGridOwners.filter((row) => row.unsafe_or_missing_subaddress === true).length,
    missingContact: electricityGridOwners.filter((row) => row.missing_contact_path === true).length,
    missingEdielId: electricityGridOwners.filter((row) => row.missing_ediel_id === true).length,
    manualReview: electricityGridOwners.filter((row) => row.manual_review_required === true).length,
    excluded: excludedGridOwners.length,
  }
  const roleSummaryByGroup = new Map(roleReadiness.map((row) => [row.role_group, row]))
  const separateRoleGroups = ['electricity_supplier', 'system_supplier', 'energy_service_company', 'balance_responsible', 'gas_grid_owner', 'other']

  return (
    <main className="space-y-6">
      <AdminHeader
        title="Aktörsberedskap och autosändning"
        subtitle="Beredskap per roll. Leverantörsbyte räknar bara elnät, medan gas, systemleverantörer och övriga roller visas separat."
      />

      {loadErrors.length > 0 ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <div className="font-semibold">Adminvyn laddades med varningar</div>
          <div className="mt-1">Uppgifterna är ofullständiga. Läs in sidan på nytt innan du fattar beslut.</div>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {loadErrors.map((error) => <li key={error}>{error}</li>)}
          </ul>
        </section>
      ) : null}

      <section className="grid gap-3 md:grid-cols-4">
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
          <div className="text-2xl font-semibold">{gridOwnerMetric.ready}/{gridOwnerMetric.total}</div>
          <div className="mt-1 text-sm font-medium">Nätägare redo för elhandel</div>
          <div className="mt-1 text-xs">Endast elnät som omfattas av leverantörsbyte.</div>
        </div>
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-red-900">
          <div className="text-2xl font-semibold">{gridOwnerMetric.missingCertificate}</div>
          <div className="mt-1 text-sm font-medium">Elnät saknar certifikat</div>
          <div className="mt-1 text-xs">O6.4A cert-refresh kör bara dessa säkra kandidater.</div>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
          <div className="text-2xl font-semibold">{gridOwnerMetric.missingRoute}</div>
          <div className="mt-1 text-sm font-medium">Sändningsväg för avtalsärenden saknas</div>
          <div className="mt-1 text-xs">Manuell granskning. Kontrollera sändningsvägen.</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-slate-800">
          <div className="text-2xl font-semibold">{gridOwnerMetric.excluded}</div>
          <div className="mt-1 text-sm font-medium">Gas/test/system exkluderade</div>
          <div className="mt-1 text-xs">Blockerar inte elhandelns leverantörsbyte.</div>
        </div>
      </section>

      <section className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
        {separateRoleGroups.map((roleGroup) => {
          const row = roleSummaryByGroup.get(roleGroup)
          if (!row) return null
          return (
            <div key={roleGroup} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xl font-semibold text-slate-950">{field(row.actor_count)}</div>
              <div className="mt-1 text-sm font-medium text-slate-700">{statusLabel(roleGroup)}</div>
              <div className="mt-1 text-xs text-slate-500">Redo elflöde: {field(row.supplier_switch_ready_count)} · Exkluderade: {field(row.excluded_from_electricity_scope_count)}</div>
            </div>
          )
        })}
      </section>

      <section className="grid gap-3 md:grid-cols-4">
        {summarizeStatus(actorSummaries).map(([status, count]) => (
          <div key={status} className={`rounded-2xl border p-4 ${tone(status)}`}>
            <div className="text-2xl font-semibold">{count}</div>
            <div className="mt-1 text-sm font-medium">{statusLabel(status)}</div>
          </div>
        ))}
        {actorSummaries.length === 0 ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 md:col-span-4">
            Inga uppgifter om sändningsberedskap visas. Kontrollera aktörsregistret och filtren.
          </div>
        ) : null}
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <form action={runActorReadinessBackfillAction} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-base font-semibold text-slate-950">1. Komplettera och verifiera</h2>
          <p className="mt-1 text-sm text-slate-600">Matchar importerad aktörsdata, verifierar säkra sändningsvägar för avtalsärenden och mätvärden och skapar certifikatkontroller.</p>
          <button className="mt-4 rounded-xl bg-slate-950 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800">Komplettera nu</button>
        </form>
        <form action={applyActorAutoSendReadinessAction} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-base font-semibold text-slate-950">2. Aktivera automatiskt skick</h2>
          <p className="mt-1 text-sm text-slate-600">Bara godkända anslutningar aktiveras. För avtalsärenden krävs ett giltigt certifikat för mottagaren.</p>
          <button className="mt-4 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700">Aktivera där säkert</button>
        </form>
      </section>

      <details className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <summary className="cursor-pointer text-sm font-semibold text-slate-800">Fler kontroller</summary>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <form action={refreshActorCertificatesAction}>
            <h3 className="text-sm font-semibold text-slate-950">Kontrollera certifikat</h3>
            <p className="mt-1 text-sm text-slate-600">Söker mottagarcertifikat för blockerade elnät som behövs för leverantörsbyten.</p>
            <button className="mt-3 rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Kontrollera igen</button>
          </form>
          <form action={confirmSafeBlankSubaddressesAction}>
            <h3 className="text-sm font-semibold text-slate-950">Bekräfta tom subadress</h3>
            <p className="mt-1 text-sm text-slate-600">Markerar unika, verifierade sändningsvägar där registret visar att subadress inte krävs.</p>
            <button className="mt-3 rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Bekräfta säkra sändningsvägar</button>
          </form>
        </div>
      </details>

      <form className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" action="/admin/ediel/auto-readiness">
        <div className="grid gap-3 md:grid-cols-5">
          <label className="text-xs font-bold text-slate-700">Roll
            <select aria-label="Roll" name="role" defaultValue={roleFilter} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs">
              <option value="all">Alla roller</option>
              <option value="grid_owner">Nätägare</option>
              <option value="electricity_supplier">Elleverantörer</option>
              <option value="energy_service_company">Energitjänsteföretag</option>
              <option value="balance_responsible_party">Balansansvariga</option>
              <option value="system_supplier">Systemleverantörer</option>
              <option value="gas">Gas, separat hantering</option>
            </select>
          </label>
          <label className="text-xs font-bold text-slate-700">Sändningsvägar
            <select aria-label="Sändningsvägar" name="family" defaultValue={familyFilter} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs">
              <option value="electricity">Avtalsärenden och mätvärden för elhandel</option>
              <option value="PRODAT">Avtalsärenden</option>
              <option value="UTILTS">Mätvärden</option>
              <option value="DELFOR">DELFOR</option>
              <option value="all">Alla typer av sändningsvägar</option>
            </select>
          </label>
          <label className="text-xs font-bold text-slate-700">Sändningsberedskap
            <select aria-label="Sändningsberedskap" name="status" defaultValue={statusFilter} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs">
              <option value="all">Alla statusar</option>
              <option value="ready">Klar</option>
              <option value="partial">Delvis klar</option>
              <option value="missing_required_certificate">Saknar certifikat för avtalsärenden</option>
              <option value="blocked">Blockerad</option>
              <option value="needs_review">Behöver granskning</option>
            </select>
          </label>
          <label className="text-xs font-bold text-slate-700">Sök
            <input aria-label="Sök" name="q" defaultValue={params.q ?? ''} placeholder="Aktör, nummer i Ediel eller mejladress" className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs" />
          </label>
          <div className="flex items-end gap-2">
            <button className="rounded-xl bg-slate-950 px-3 py-2 text-xs font-bold text-white">Filtrera</button>
            <a href="/admin/ediel/auto-readiness" className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700">Rensa</a>
          </div>
        </div>
        <p className="mt-2 text-xs text-slate-500">Visar {actorSummaries.length} aktörer baserat på {filteredRows.length} sändningsvägar. Leverantörsbyte räknar bara elnät; gas och övriga roller visas separat och blockerar inte elflödet.</p>
      </form>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-4 flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-950">Aktörer</h2>
            <p className="text-sm text-slate-600">En rad per aktör. Öppna den för att kontrollera avtal, mätvärden, certifikat och vad som behöver åtgärdas.</p>
          </div>
          <a href="/admin/ediel/routes" className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Öppna sändningsvägar</a>
        </div>
        <div className="space-y-3">
          {actorSummaries.map((actor) => (
            <details key={actor.actor_id} className="rounded-2xl border border-slate-200 bg-white p-4 open:bg-slate-50">
              <summary className="cursor-pointer list-none">
                <div className="grid gap-3 md:grid-cols-[1.7fr_1fr_1fr_1.2fr] md:items-center">
                  <div>
                    <div className="font-semibold text-slate-950">{field(actor.actor_name)}</div>
                    <div className="text-xs text-slate-500">Ediel-ID: {field(actor.ediel_id)} · Roller: {actor.actor_roles.map(roleLabel).join(', ') || '—'}</div>
                  </div>
                  <div className="text-xs text-slate-600">
                    <div>Avtalsärenden: {actor.prodatCount}</div>
                    <div>Mätvärden: {actor.utiltsCount}</div>
                    <div>Automatiska utskick: {actor.autoSendEnabledCount}/{actor.routeCount}</div>
                  </div>
                  <div>
                    <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-medium ${tone(actor.status)}`}>{statusLabel(actor.status)}</span>
                    {actor.primaryBlocker ? <div className="mt-1 text-xs text-slate-500">Hinder: {statusLabel(actor.primaryBlocker)}</div> : null}
                  </div>
                  <div className="text-xs text-slate-600">
                    <div>Klara sändningsvägar: {actor.readyCount}/{actor.routeCount}</div>
                    <div>Saknar krävt certifikat: {actor.missingRequiredCertificateCount}</div>
                    <div>Hårda fel: {actor.hardBlockedCount}</div>
                  </div>
                </div>
              </summary>
              <div className="mt-4 overflow-x-auto border-t border-slate-200 pt-4">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-100 text-left uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Sändningsväg</th>
                      <th className="px-3 py-2">Transport</th>
                      <th className="px-3 py-2">Automatiska utskick</th>
                      <th className="px-3 py-2">Certifikat</th>
                      <th className="px-3 py-2">Saknas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {actor.routes.filter((row) => routeMatchesFamilyFilter(row, familyFilter)).map((row) => (
                      <tr key={row.route_id} className="align-top">
                        <td className="px-3 py-3">
                          <div className="font-medium text-slate-900">{field(row.message_family)} · {mailEnvironment(row.environment)}</div>
                          <div className="text-slate-500">Subadress: {field(row.subaddress)} · Applikationsreferens: {field(row.application_reference)}</div>
                        </td>
                        <td className="px-3 py-3 text-slate-700">
                          <div>Utgående mejl: {field(row.communication_address)}</div>
                          <div>Aktör: {field(row.party_id)} · UNB: {field(row.interchange_party_id)}</div>
                        </td>
                        <td className="px-3 py-3">
                          <span className={`inline-flex rounded-full border px-2 py-0.5 font-medium ${tone(row.readiness_status)}`}>{statusLabel(row.readiness_status)}</span>
                          <div className="mt-1 text-slate-500">Tillåten: {row.auto_send_allowed ? 'Ja' : 'Nej'} · Verifierad: {row.route_verified ? 'Ja' : 'Nej'}</div>
                        </td>
                        <td className="px-3 py-3 text-slate-700">
                          <div>Krävs: {row.requires_certificate ? 'Ja' : 'Nej'}</div>
                          <div>Status: {readinessLabel(row.certificate_status)}</div>
                          <div>Gäller till: {field(row.certificate_valid_to)}</div>
                          <div>Fingeravtryck: {row.certificate_fingerprint_sha256 ? `${String(row.certificate_fingerprint_sha256).slice(0, 16)}…` : '—'}</div>
                        </td>
                        <td className="px-3 py-3 text-slate-700">
                          {asTextArray(row.blocking_reasons).length === 0 && asTextArray(row.warnings).length === 0 ? 'Inga blockerande punkter' : null}
                          {asTextArray(row.blocking_reasons).map((reason) => (
                            <div key={reason} className="mb-1 rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-red-800">{statusLabel(reason)}</div>
                          ))}
                          {asTextArray(row.warnings).map((warning) => (
                            <div key={warning} className="mb-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-amber-900">{statusLabel(warning)}</div>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ))}
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 id="historik" className="text-lg font-semibold text-slate-950">Senaste körningar</h2>
          <div className="mt-3 space-y-2 text-sm">
            {runs.map((run) => {
              const auto = run.run_type === 'auto_send_apply'
              const done = finished.includes(run)
              const current = run === selected
              const issues = run.status === 'completed_with_issues'
              let status = readinessLabel(run.status)
              if (auto && (issues || run.status === 'completed')) {
                status = issues ? 'Avslutad med avvikelser' : 'Avslutad'
                if (!done) status = issues ? 'Avvikelser finns. Sluttid saknas.' : 'Sluttid saknas. Kontrollera körningen.'
                else if (current && !evidence) status += ' · Kontrollunderlaget kunde inte bekräftas'
                else if (current && !evidence?.routes) status += ' · Inga kontrollerade sändningsvägar finns i historiken'
              }
              return <div key={run.id} className="rounded-xl border border-slate-200 p-3">
                <div className="font-medium text-slate-950">{readinessLabel(run.run_type)} · {status}</div>
                <div className="text-xs text-slate-500">Start {run.started_at} · Avslutad {field(run.finished_at)}</div>
                {!auto && <div className="mt-1 text-xs text-slate-600">Aktörer {field(run.checked_actor_count)} · Sändningsvägar {field(run.checked_route_count)} · Certifikat {field(run.checked_certificate_count)}</div>}
                {current && evidence && evidence.routes > 0 && <div className="mt-1 text-xs text-slate-600">
                  <p>Enligt sparad kontrolljournal för hela plattformen, alla miljöer och meddelandetyper. Även spärrade vägar räknas.</p>
                  Kontrollerade aktörer {evidence.actors} · Kontrollerade sändningsvägar {evidence.routes}</div>}
                {done && !current && <Link prefetch={false} href={{ pathname: '/admin/ediel/auto-readiness', query: { ...params, autoRun: run.id }, hash: 'historik' }}
                  className="text-xs underline">Visa antal kontrollerade aktörer och vägar</Link>}
                <div className="mt-1 text-xs text-slate-600">Ändrade vägar · Automatiska utskick på {field(run.auto_enabled_count)} · Av {field(run.auto_disabled_count)}</div>
              </div>
            })}
            {runs.length === 0 ? <div className="text-sm text-slate-500">Inga beredskapskontroller visas.</div> : null}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-950">Certifikatkontroller</h2>
          <div className="mt-3 space-y-2 text-sm">
            {certificates.map((cert) => (
              <div key={cert.id} className="rounded-xl border border-slate-200 p-3">
                <div className="font-medium text-slate-950">Ediel-ID {field(cert.ediel_id)} · {mailEnvironment(cert.environment)} · {readinessLabel(cert.purpose)}</div>
                <div className="text-xs text-slate-600">Status: {readinessLabel(cert.status)} · Gäller till: {field(cert.valid_to)}</div>
                <div className="text-xs text-slate-500">Nästa kontroll: {field(cert.next_check_at)} · Fingeravtryck: {cert.fingerprint_sha256 ? `${String(cert.fingerprint_sha256).slice(0, 18)}…` : '—'}</div>
              </div>
            ))}
            {certificates.length === 0 ? <div className="text-sm text-slate-500">Inga certifikat visas. Kontrollera att underlaget kunde läsas.</div> : null}
          </div>
        </div>
      </section>
    </main>
  )
}
