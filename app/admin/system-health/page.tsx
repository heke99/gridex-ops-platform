import { adminProblem } from '@/lib/admin/adminProblem'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { platformMailPanel } from '../platform/go-live/PlatformMailPanel'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import AdminHeader from '@/components/admin/AdminHeader'
import { isPlatformAdminContext, requireAdminPageAccess } from '@/lib/admin/guards'
import { humanizeLaunchError, safeCount } from '@/lib/launch/readiness'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { runProductionConsistencyChecks, type ReconciliationCheckResult } from '@/lib/ops/reconciliation'
import { getOpsHealth } from '@/lib/ops/health'
import { readContractHealth } from '@/lib/ops/contractHealth'
import { reconcileWithdrawalEmailAcceptanceAction, requeueUncertainEmailAction } from './actions'
import { automationAccountPanel } from './automationAccountPanel'
import { internalJobPanel } from './internalJobPanel'
import { scheduledJobPanel } from './scheduledJobPanel'
import { stoppedMailPanel } from './stoppedMailPanel'
import { provisioningJobPanel } from './provisioningJobPanel'
import { formatStatusLabel } from '@/lib/ui/format'

export const dynamic = 'force-dynamic'

type ErrorRow = {
  company_id: string | null
  id: string
  source_table: string
  error_key: string
  status: string
  severity: string
  recommended_action: string | null
  created_at: string
}

function tone(severity: string) {
  if (['critical', 'blocking', 'error'].includes(severity)) return 'border-red-200 bg-red-50 text-red-800'
  if (['warning', 'warn'].includes(severity)) return 'border-amber-200 bg-amber-50 text-amber-900'
  return 'border-slate-200 bg-slate-50 text-slate-700'
}

function Card({ label, value, hint, danger = false }: { label: string; value: number | null; hint: string; danger?: boolean }) {
  const style = value === null ? 'border-amber-200 bg-amber-50'
    : danger && value > 0 ? 'border-red-200 bg-red-50' : 'border-slate-200 bg-white'
  return (
    <div className={`rounded-2xl border p-4 ${style}`}>
      <div className="text-sm font-medium text-slate-600">{label}</div>
      <div className={`mt-2 font-semibold text-slate-950 ${value === null ? 'text-lg' : 'text-3xl'}`}>{value ?? 'Otillgängligt'}</div>
      <div className="mt-1 text-xs text-slate-500">{hint}</div>
    </div>
  )
}

type UncertainEmailRow = {
  id: string
  company_id: string | null
  to_email?: string | null
  recipient_email?: string | null
  subject?: string | null
  email_type?: string | null
  withdrawal_uncertain_attempt_id?: string | null
  delivery_review_id?: string | null
  delivery_uncertain_at?: string | null
  review_state?: 'unknown' | 'unknown_retention' | 'accepted_ready' | 'accepted_review'
  accepted_at?: string | null
  acceptance_token?: string | null
}

async function loadUncertainEmails(actorUserId: string) {
  const [tenant, manual] = await Promise.all([
    supabaseService.rpc('gridex_read_system_health_tenant_email_review_v1', { p_actor_user_id: actorUserId }),
    supabaseService
      .from('manual_email_outbox')
      .select('id,company_id,to_email,subject,delivery_uncertain_at,delivery_review_id')
      .eq('status', 'delivery_uncertain')
      .order('delivery_uncertain_at', { ascending: true })
      .limit(20),
  ])
  const tenantRows = (tenant.data ?? []) as UncertainEmailRow[]
  // Keep the platform/retention-aware selection. For ordinary mail only,
  // load the displayed fields and their version together for those IDs.
  const ordinary = tenantRows.filter(row => row.review_state === 'unknown' && row.email_type !== 'withdrawal_received')
  const groups = Map.groupBy(ordinary, row => row.company_id)
  await mapWithConcurrency([...groups], 6, async ([companyId, rows]) => {
    if (!companyId) return
    const { data, error } = await tenantSelect(companyId, 'tenant_email_outbox',
      'id,to_email,subject,email_type,delivery_uncertain_at,delivery_review_id')
      .in('id', rows.map(row => row.id)).eq('status', 'delivery_uncertain').neq('email_type', 'withdrawal_received')
    if (error || !data) return
    for (const row of rows) {
      const current = (data as UncertainEmailRow[]).find(candidate => candidate.id === row.id)
      if (current) Object.assign(row, current)
    }
  })
  return {
    tenantReadFailed: Boolean(tenant.error),
    manualReadFailed: Boolean(manual.error),
    emails: [
      ...tenantRows.map((row) => ({ ...row, kind: 'tenant' as const })),
      ...((manual.data ?? []) as UncertainEmailRow[]).map((row) => ({ ...row, kind: 'manual' as const })),
    ],
  }
}

async function loadErrors(companyId: string | null, isPlatformAdmin: boolean) {
  let query = supabaseService
    .from('gridex_launch_error_summary_v')
    .select('company_id,id,source_table,error_key,status,severity,recommended_action,created_at')
    .neq('status', 'resolved')
    .order('created_at', { ascending: false })
    .limit(50)

  if (!isPlatformAdmin && companyId) query = query.eq('company_id', companyId)

  const { data, error } = await query
  if (error && ['42P01', '42703', 'PGRST205'].includes(error.code ?? '')) return [] as ErrorRow[]
  if (error) throw error
  return (data ?? []) as ErrorRow[]
}

async function countRecentApiErrors(companyId: string | null, statusStart: 400 | 500, window: { from: string; until: string }) {
  const query = supabaseService.from('integration_api_requests')
    .select('id', { head: true, count: 'exact' })
    .gte('status_code', statusStart)
    .lt('status_code', statusStart + 100)
    .gte('created_at', window.from)
    .lt('created_at', window.until)
  const { count, error } = await (companyId ? query.eq('company_id', companyId) : query)
  return !error && count !== null && Number.isSafeInteger(count) && count >= 0 ? count : null
}

// API-138: 429 events are counted in the same bounded window, never over the whole table.
async function countRecentRateLimitEvents(companyId: string | null, window: { from: string; until: string }) {
  const query = supabaseService.from('integration_api_rate_limit_events')
    .select('id', { head: true, count: 'exact' })
    .gte('created_at', window.from)
    .lt('created_at', window.until)
  const { count, error } = await (companyId ? query.eq('company_id', companyId) : query)
  return !error && count !== null && Number.isSafeInteger(count) && count >= 0 ? count : null
}

function loadRecentApiErrors(companyId: string | null) {
  const now = Date.now()
  const window = {
    from: new Date(now - 24 * 60 * 60 * 1000).toISOString(),
    until: new Date(now).toISOString(),
  }
  return Promise.all([
    countRecentApiErrors(companyId, 400, window).catch(() => null),
    countRecentApiErrors(companyId, 500, window).catch(() => null),
    countRecentRateLimitEvents(companyId, window).catch(() => null),
  ])
}

export default async function SystemHealthPage({ searchParams }: {
  searchParams?: Promise<{ jobCompany?: string; mailPage?: string }>
} = {}) {
  const context = await requireAdminPageAccess(['admin.dashboard.read'])
  const isPlatformAdmin = isPlatformAdminContext(context)
  const scope = await resolveAdminTenantReadScope(context)
  const companyId = scope.companyId
  const jobCompany = (await searchParams)?.jobCompany ?? context.companyId

  const [
    [apiClientErrors, apiServerErrors, rateLimitEvents],
    [signingFailures, confirmationErrors],
    webhookFailures,
    edielFailures,
    unresolvedInbound,
    blockedOutbound,
    billingBlocked,
    missingRoutes,
    importIssues,
    emailFailures,
    dbSecurityWarnings,
    failedJobs,
    deadEvents,
    errors,
    reconciliation,
    opsHealth,
  ] = await Promise.all([
    loadRecentApiErrors(companyId),
    readContractHealth(companyId),
    safeCount('webhook_deliveries', companyId, [{ column: 'status', operator: 'in', value: ['failed', 'dead_letter'] }]).catch(() => null),
    safeCount('ediel_messages', companyId, [{ column: 'status', operator: 'in', value: ['failed', 'blocked'] }]).catch(() => null),
    safeCount('ediel_messages', companyId, [{ column: 'status', operator: 'eq', value: 'unresolved' }]).catch(() => null),
    safeCount('ediel_messages', companyId, [{ column: 'direction', operator: 'eq', value: 'outbound' }, { column: 'status', operator: 'in', value: ['blocked', 'failed'] }]).catch(() => null),
    safeCount('billing_underlays', companyId, [{ column: 'readiness_status', operator: 'in', value: ['blocked', 'failed', 'needs_review'] }]).catch(() => null),
    // Platform-wide signal: never computed or shown for a tenant.
    isPlatformAdmin ? safeCount('gridex_route_readiness_v', null, [{ column: 'readiness_status', operator: 'in', value: ['critical_missing_route', 'recommended_missing_route', 'not_sendable', 'needs_review'] }]).catch(() => null) : Promise.resolve(0),
    // Platform-wide signal: never computed or shown for a tenant.
    isPlatformAdmin ? safeCount('platform_actor_import_issues', null, [{ column: 'status', operator: 'eq', value: 'open' }]).catch(() => null) : Promise.resolve(0),
    safeCount('communication_logs', companyId, [{ column: 'status', operator: 'in', value: ['failed', 'bounced'] }]).catch(() => null),
    // Platform-wide signal: never computed or shown for a tenant.
    isPlatformAdmin ? safeCount('gridex_launch_db_security_warnings_v', null, [{ column: 'severity', operator: 'in', value: ['critical', 'warning'] }]).catch(() => null) : Promise.resolve(0),
    // Real stuck-job sources: e-mail outboxes with failed/uncertain deliveries.
    // (The legacy event_outbox queue had no processor and was removed from the
    // emit path — counting it here only produced a permanently red metric.)
    Promise.all([
      safeCount('tenant_email_outbox', companyId, [{ column: 'status', operator: 'in', value: ['failed', 'delivery_uncertain'] }]).catch(() => null),
      safeCount('manual_email_outbox', companyId, [{ column: 'status', operator: 'in', value: ['failed', 'delivery_uncertain'] }]).catch(() => null),
    ]).then(([tenantOutbox, manualOutbox]) => tenantOutbox === null || manualOutbox === null ? null : tenantOutbox + manualOutbox),
    // Händelser som gett upp. De larmas även av den dagliga driftkontrollen.
    isPlatformAdmin ? safeCount('event_outbox', null, [{ column: 'status', operator: 'eq', value: 'dead_letter' }]).catch(() => null) : Promise.resolve(0),
    loadErrors(companyId, isPlatformAdmin).catch(() => null),
    runProductionConsistencyChecks({ companyId }).catch(() => ({
      checks: [] as ReconciliationCheckResult[],
      criticalCount: 0,
      warningCount: 0,
    })),
    getOpsHealth().catch(() => null),
  ])

  // Ett totalt läsfel får inte visas som noll fel i de äldre räknarna.
  if (errors === null && [apiClientErrors, apiServerErrors, rateLimitEvents, signingFailures, confirmationErrors].every(value => value === null)) {
    return (
      <main className="space-y-4 p-6">
        <h1 className="text-xl font-semibold">Systemstatus</h1>
        <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-900">
          {adminProblem('GX-SYSTEM-HEALTH-01', 'Systemstatus kunde inte läsas från databasen. Kontrollera anslutningen och läs in sidan igen.')}
        </p>
      </main>
    )
  }

  const { emails: uncertainEmails, tenantReadFailed, manualReadFailed } = isPlatformAdmin
    ? await loadUncertainEmails(context.userId)
    : { emails: [], tenantReadFailed: false, manualReadFailed: false }
  const failedChecks = reconciliation.checks.filter((check) => check.error).length
  const marketPriceHealth = opsHealth?.rows.filter((row) => row.check_key.startsWith('spot_')) ?? []
  const hasMarketPriceReadings = marketPriceHealth.length > 0
  const marketPriceHealthComplete = hasMarketPriceReadings && opsHealth?.checkVersion === 'v5' && opsHealth.schemaReady
  const healthVersion = opsHealth?.checkVersion

  return (
    <main className="space-y-6">
      <AdminHeader
        title="Systemstatus"
        subtitle="Fel och blockeringar i systemanslutning, automatiska besked, Ediel, e-post och fakturering."
        userEmail={context.email}
        workspaceName={isPlatformAdmin ? 'Gridex Platform' : scope.companyName}
        workspaceMode={isPlatformAdmin ? 'platform' : 'tenant'}
      />

      {isPlatformAdmin && await platformMailPanel()}
      {isPlatformAdmin && await scheduledJobPanel(context.userId)}
      {isPlatformAdmin && await internalJobPanel(context.userId, jobCompany)}
      {isPlatformAdmin && await provisioningJobPanel()}
      {isPlatformAdmin && await stoppedMailPanel((await searchParams)?.mailPage, jobCompany)}

      <section className="grid gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Card label="Fel i anslutet system" value={apiClientErrors} hint="Senaste 24 timmarna · HTTP 4xx" danger />
        <Card label="Fel på servern" value={apiServerErrors} hint="Senaste 24 timmarna · HTTP 5xx" danger />
        <Card label="Fel i automatiska besked" value={webhookFailures} hint="Utskick som misslyckades eller gav upp" danger />
        <Card label="Begränsade anrop" value={rateLimitEvents} hint="Senaste 24 timmarna · HTTP 429" danger />
        <Card label="Ediel-fel" value={edielFailures} hint="Blockerade eller misslyckade meddelanden" danger />
        <Card label="Omatchade inkommande" value={unresolvedInbound} hint="Meddelanden som inte kunnat kopplas" danger />
        <Card label="Stoppade utgående" value={blockedOutbound} hint="Skickas inte förrän uppgifterna är kompletta" danger />
        <Card label="Faktureringsstopp" value={billingBlocked} hint="Underlag som behöver kontrolleras" danger />
        <Card label="E-postfel" value={emailFailures} hint="Kundmejl och notiser som inte gick fram" danger />
        <Card label="Signeringsförsök som misslyckats" value={signingFailures} hint="Senaste dygnet. Kontrollera avtalets status före ett nytt försök." danger />
        <Card label="Avtalsbekräftelser med fel" value={confirmationErrors} hint="Signerade avtal som väntar efter fel. Kontrollera filarkivet och e-postkön." danger />
        <Card label="Fastnade utskick" value={failedJobs} hint="Utskick som behöver nytt försök eller hantering" danger />
        {isPlatformAdmin ? (
          <>
            <Card label="Saknade sändningsvägar" value={missingRoutes} hint="Sändningsvägar saknas eller behöver kontrolleras" danger />
            <Card label="Importkonflikter" value={importIssues} hint="Konflikter i aktörs- och masterdata" danger />
            <Card label="Händelser som gett upp" value={deadEvents} hint="Interna händelser som inte levererades efter alla försök" danger />
            <Card label="DB-varningar" value={dbSecurityWarnings} hint="RLS, anon-behörigheter och security definer" danger />
          </>
        ) : null}
      </section>

      {isPlatformAdmin && await automationAccountPanel(context)}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-lg font-semibold text-slate-950">Marknadspris och bolagets anslutning</h2>
        <p className="mt-1 text-sm text-slate-500">
          Kontrollera priser för alla fyra elområden, de senaste 30 dagarna och vad bolaget gör när priser saknas.
        </p>
        {!marketPriceHealthComplete ? (
          <div role="status" className={`mt-4 rounded-xl border px-4 py-3 text-sm ${tone('warning')}`}>
            <p className="font-medium">
              {hasMarketPriceReadings ? 'Begränsad marknadspriskontroll' : 'Marknadspriskontrollerna är otillgängliga'}
            </p>
            <p className="mt-1">
              {hasMarketPriceReadings
                ? 'Raderna visar de enskilda kontroller som gick att läsa. Helhetsbedömningen är otillgänglig.'
                : 'Driftstatus kunde inte hämta ett användbart kontrollresultat.'}
            </p>
            {isPlatformAdmin && healthVersion && healthVersion !== 'v5' ? (
              <p className="mt-1">Reservversion {healthVersion}</p>
            ) : null}
          </div>
        ) : null}
        {hasMarketPriceReadings ? (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Kontroll</th>
                  <th className="px-3 py-3">Antal</th>
                  <th className="px-3 py-3">Detaljer</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {marketPriceHealth.map((row) => (
                  <tr key={row.check_key} className={row.status === 'blocking' ? 'bg-red-50/50' : row.status === 'warning' ? 'bg-amber-50/50' : ''}>
                    <td className="px-3 py-3">
                      <span className={`rounded-full border px-2 py-1 text-xs font-medium ${row.status === 'ok' && marketPriceHealthComplete ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : tone(row.status)}`}>
                        {formatStatusLabel(row.status)}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-mono text-xs font-medium text-slate-900">{row.check_key}</td>
                    <td className="px-3 py-3 text-slate-700">{row.issue_count}</td>
                    <td className="px-3 py-3 text-xs text-slate-600">{row.details ? JSON.stringify(row.details) : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      {isPlatformAdmin && (uncertainEmails.length > 0 || tenantReadFailed || manualReadFailed) ? (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-950">Avstämning av e-postleveranser</h2>
          {tenantReadFailed ? <p role="alert" className="mt-1 text-sm text-amber-900">{adminProblem('GX-SYSTEM-HEALTH-02', 'Kundmejlens avstämningsunderlag kunde inte läsas.')}</p> : null}
          {manualReadFailed ? <p role="alert" className="mt-1 text-sm text-amber-900">{adminProblem('GX-SYSTEM-HEALTH-03', 'Nätägarmejlens avstämningsunderlag kunde inte läsas.')}</p> : null}
          <div className="mt-3 divide-y divide-amber-200/60">
            {uncertainEmails.map((row) => (
              <div key={`${row.kind}:${row.id}`} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                {row.review_state === 'accepted_ready' || row.review_state === 'accepted_review' ? (
                  <>
                    <div>
                      <div className="font-medium text-slate-900">Leverantören har tagit emot ångerbekräftelsen</div>
                      <div className="text-xs text-slate-600">
                        Lokal avstämning återstår · {row.accepted_at ?? 'okänd tidpunkt'} · köpost {row.id}
                      </div>
                    </div>
                    {row.review_state === 'accepted_ready' ? (
                      <form action={reconcileWithdrawalEmailAcceptanceAction}>
                        <input type="hidden" name="outbox_id" value={row.id} />
                        <input type="hidden" name="company_id" value={row.company_id ?? ''} />
                        <input type="hidden" name="acceptance_token" value={row.acceptance_token ?? ''} />
                        <input type="hidden" name="reviewed_withdrawal_attempt_id" value={row.withdrawal_uncertain_attempt_id ?? ''} />
                        <button type="submit" className="rounded-xl bg-slate-950 px-3 py-2 text-xs font-semibold text-white">
                          Stäm av mottagningskvittot
                        </button>
                      </form>
                    ) : <p className="text-xs text-slate-600">Transportunderlaget kräver fortsatt manuell granskning.</p>}
                  </>
                ) : row.review_state === 'unknown_retention' ? (
                  <div>
                    <div className="font-medium text-slate-900">Transportutfallet är okänt</div>
                    <div className="text-xs text-slate-600">
                      Omsändning är spärrad efter gallring · köpost {row.id}
                    </div>
                  </div>
                ) : row.email_type !== 'withdrawal_received' && row.delivery_review_id === undefined ? (
                  <p role="alert">{adminProblem('GX-SYSTEM-HEALTH-04', 'Det aktuella transportförsöket kunde inte läsas. Ladda om sidan och granska igen.')}</p>
                ) : (
                  <>
                    <div>
                      <div className="font-medium text-slate-900">
                        {row.subject ?? '(utan ämne)'} · {row.to_email ?? row.recipient_email ?? 'okänd mottagare'}
                      </div>
                      <div className="text-xs text-slate-600">
                        {row.kind === 'tenant' ? 'Kundmail' : 'Manuell nätägarmail'} · okänt transportutfall sedan {row.delivery_uncertain_at ?? 'okänt'}
                      </div>
                    </div>
                    <form action={requeueUncertainEmailAction}>
                      <input type="hidden" name="outbox_id" value={row.id} />
                      <input type="hidden" name="outbox_kind" value={row.kind} />
                      <input type="hidden" name="company_id" value={row.company_id ?? ''} />
                      {row.kind === 'tenant' && row.email_type === 'withdrawal_received' ? (
                        <input type="hidden" name="reviewed_withdrawal_attempt_id" value={row.withdrawal_uncertain_attempt_id ?? ''} />
                      ) : (
                        <input type="hidden" name="reviewed_email_attempt_id"
                          value={row.delivery_review_id ?? `${row.kind}:${row.company_id}:${row.id}`} />
                      )}
                      <button type="submit" className="rounded-xl bg-slate-950 px-3 py-2 text-xs font-semibold text-white">
                        Köa om efter granskning
                      </button>
                    </form>
                  </>
                )}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-lg font-semibold text-slate-950">Avstämningar (produktion)</h2>
        <p className="mt-1 text-sm text-slate-500">
          Konsistenskontroller för avtal, leverantörsbyten, fakturaunderlag och exporter. {reconciliation.criticalCount} kritiska och {reconciliation.warningCount} varningar just nu.
          {failedChecks > 0 ? ` ${failedChecks} kontroller kunde inte köras.` : ''}
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3">Kontroll</th>
                <th className="px-3 py-3">Antal</th>
                <th className="px-3 py-3">Beskrivning</th>
                <th className="px-3 py-3">Exempel-id</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {reconciliation.checks.map((check) => (
                <tr key={check.key} className={check.error ? 'bg-amber-50/50' : check.count > 0 ? (check.severity === 'critical' ? 'bg-red-50/50' : 'bg-amber-50/50') : ''}>
                  <td className="px-3 py-3">
                    <span className={`rounded-full border px-2 py-1 text-xs font-medium ${check.error ? tone('warning') : check.count > 0 ? tone(check.severity) : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
                      {check.error ? 'kunde inte köras' : check.count > 0 ? check.severity : 'ok'}
                    </span>
                  </td>
                  <td className="px-3 py-3 font-medium text-slate-900">{check.label}</td>
                  <td className="px-3 py-3 text-slate-700">{check.error ? '–' : check.count}</td>
                  <td className="px-3 py-3 text-slate-600">{check.error ? `Kontrollen kunde inte köras (${check.error}).` : check.description}</td>
                  <td className="px-3 py-3 font-mono text-xs text-slate-500">{check.sampleIds.join(', ') || '–'}</td>
                </tr>
              ))}
              {reconciliation.checks.length === 0 ? (
                <tr><td colSpan={5} className="px-3 py-8 text-center text-slate-500">Avstämningarna kunde inte köras.</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-lg font-semibold text-slate-950">Senaste öppna fel</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-3">Allvar</th>
                <th className="px-3 py-3">Källa</th>
                <th className="px-3 py-3">Fel</th>
                <th className="px-3 py-3">Nästa åtgärd</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {errors?.map((row) => (
                <tr key={`${row.source_table}-${row.id}`}>
                  <td className="px-3 py-3"><span className={`rounded-full border px-2 py-1 text-xs font-medium ${tone(row.severity)}`}>{formatStatusLabel(row.severity)}</span></td>
                  <td className="px-3 py-3 text-slate-700">{row.source_table}</td>
                  <td className="px-3 py-3 font-medium text-slate-900">{humanizeLaunchError(row.error_key)}</td>
                  <td className="px-3 py-3 text-slate-700">{row.recommended_action ?? humanizeLaunchError(row.error_key)}</td>
                </tr>
              ))}
              {errors === null ? <tr><td colSpan={4} role="alert" className="px-3 py-8 text-red-800">{adminProblem('GX-SYSTEM-HEALTH-05', 'Fellistan kunde inte läsas.')}</td></tr> : null}
              {errors?.length === 0 ? <tr><td colSpan={4} className="px-3 py-8 text-center text-slate-500">Inga öppna launch-fel hittades.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  )
}
