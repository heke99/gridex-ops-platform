import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import { providerFormDefault } from '@/lib/billing/providers/providerFormDefault'
import { formatStatusLabel } from '@/lib/ui/format'
import BillingIntegrationBusinessView from '@/components/admin/billing/BillingIntegrationBusinessView'
import AdminDisclosurePanel from "@/components/admin/ui/AdminDisclosurePanel"
import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { fmt, safeListRows, statusBadge } from '@/lib/pricing/adminData'
import { supabaseService } from '@/lib/supabase/service'
import {
  reprocessInvoiceProviderEventsAction,
  saveNordfinClientIdAction,
  selectInvoiceProviderAction,
  setInvoiceDispatchEnabledAction,
  testCapwayConnectionAction,
} from './actions'
import { listInvoiceProviderCatalog, loadTenantInvoiceProviderSelection } from '@/lib/billing/providers/registry'

export const dynamic = 'force-dynamic'

function connectionStatus(value: unknown) {
  if (value === 'incomplete') return 'Ofullständig'
  if (value === 'disabled') return 'Avstängd'
  return formatStatusLabel(typeof value === 'string' ? value : null, 'Status saknas', 'Okänd status. Kontrollera uppgifterna.')
}

const settingNames = new Map([
  ['base_url', 'tjänsteadress'], ['token_url', 'adress för inloggning'],
  ['client_id', 'klient-id'], ['client_secret', 'klienthemlighet'],
  ['api_key', 'API-nyckel'], ['api_key_header', 'namn på rubriken för API-nyckeln'],
])

function failedTestAdvice(error: unknown) {
  // Bara fältens svenska namn får lämna diagnostiken, aldrig leverantörens svar.
  if (typeof error === 'string') {
    const fields = /^Capway\/Aptic är inte färdigkonfigurerad \(([a-z_, ]+) saknas\)\.$/.exec(error)
    if (fields) {
      const names = fields[1].split(', ').map(key => settingNames.get(key))
      if (names.every((name): name is string => Boolean(name))) {
        return 'Komplettera ' + new Intl.ListFormat('sv-SE').format(names) + ' och testa anslutningen igen.'
      }
    }
    if (error === 'Capway/Aptic API-key-konfiguration saknar key eller headernamn.') return 'Kontrollera API-nyckeln och namnet på rubriken för nyckeln.'
    if (error === 'Capway OAuth-token begärdes för en API-key-konfiguration.') return 'Kontrollera om anslutningen ska använda OAuth eller API-nyckel.'
    if (error === 'Capway/Aptic är inte färdigkonfigurerad (OAuth token_url/client_id/client_secret saknas).') return 'Kontrollera adress för inloggning, klient-id och klienthemlighet.'
    if (/^Capway(?: token kunde inte hämtas \((401|403)\)|\/Aptic API (401|403)):/.test(error)) return 'Kontrollera inloggningsuppgifterna och bolagets behörighet hos Aptic.'
    if (error.startsWith('Capway/Aptic API kunde inte nås:') || error === 'Capway token timeout') return 'Kontrollera nätverksanslutningen och tjänsteadressen. Testa igen om en stund.'
    if (/^Capway(?: token kunde inte hämtas \(5\d\d\)|\/Aptic API 5\d\d):/.test(error)) return 'Aptic svarade med ett serverfel. Testa igen om en stund.'
    if (error.startsWith('Capway token kunde inte hämtas (')) return 'Inloggningen hos Aptic misslyckades. Kontrollera adressen för inloggning och bolagets uppgifter.'
  }
  return 'Kontrollera anslutningsuppgifterna för bolaget och testa anslutningen igen.'
}

function connectionAdvice(code: unknown, error: unknown) {
  if (code === 'connection_test_failed') return failedTestAdvice(error)
  if (code === 'connection_test_required') return 'Anslutningen behöver testas. Välj Testa Aptic-anslutning.'
  return 'Anslutningen behöver ses över. Be den som ansvarar för anslutningen att granska inställningarna.'
}

function envStatus(name: string) {
  return process.env[name] ? 'Konfigurerad' : 'Saknas'
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

const REVIEW_EVENT_PREVIEW_SIZE = 25

async function readInvoiceQueue(
  table: 'invoice_dead_letters' | 'invoice_provider_events',
  companyId: string | null,
  status: 'open' | 'needs_review',
  includeRecent = false,
): Promise<{ total: number; rows: Record<string, unknown>[] } | null> {
  try {
    const columns = includeRecent ? 'id,event_type,provider,status,provider_invoice_guid,received_at' : 'id'
    let query = supabaseService.from(table).select(columns, { count: 'exact', head: !includeRecent }).eq('status', status)
    if (companyId) query = query.eq('company_id', companyId)
    if (includeRecent) {
      query = query.order('received_at', { ascending: false }).order('id', { ascending: false }).limit(REVIEW_EVENT_PREVIEW_SIZE)
    }
    const { count, data, error } = await query
    if (error || count === null || !Number.isSafeInteger(count) || count < 0) return null
    if (includeRecent && (!Array.isArray(data) || data.length > count || (count > 0 && data.length === 0))) return null
    return { total: count, rows: (data ?? []) as unknown as Record<string, unknown>[] }
  } catch {
    return null
  }
}

const PROVIDER_NOTICES: Record<string, { tone: 'ok' | 'error'; text: string }> = {
  selected: { tone: 'ok', text: 'Fakturaleverantören är sparad. Testa kopplingen och aktivera sedan utskick.' },
  enabled: { tone: 'ok', text: 'Utskick via fakturaleverantören är aktiverat.' },
  disabled: { tone: 'ok', text: 'Utskick via fakturaleverantören är avstängt.' },
  invoice_provider_not_available: { tone: 'error', text: 'Leverantören går inte att välja ännu.' },
  invoice_provider_switch_blocked_open_exports: { tone: 'error', text: 'Det finns pågående fakturaexporter. Byt leverantör eller miljö när de är klara.' },
  invoice_provider_not_selected: { tone: 'error', text: 'Välj en fakturaleverantör först.' },
  invoice_provider_connection_not_ready: { tone: 'error', text: 'Kopplingen måste testas med godkänt resultat innan utskick kan aktiveras.' },
  nordfin_client_id_saved: { tone: 'ok', text: 'Nordfins ClientId är sparat.' },
  nordfin_client_id_invalid: { tone: 'error', text: 'ClientId får bara innehålla bokstäver, siffror, - och _ (högst 40 tecken).' },
}

export default async function BillingIntegrationsPage({
  searchParams,
}: {
  searchParams: Promise<{ provider?: string }>
}) {
  const notice = PROVIDER_NOTICES[(await searchParams).provider ?? ''] ?? null
  const admin = await requireAdminPageKeyAccess('billing.workspace')
  const { companyId, companyName, isPlatformAdmin } = await resolveAdminSelectedCompanyReadScope(admin)
  const [connections, runs, deadLetters, reviewQueue] = await Promise.all([
    safeListRows('billing_provider_connections', companyId, '*', 80),
    safeListRows('invoice_export_runs', companyId, '*', 40),
    readInvoiceQueue('invoice_dead_letters', companyId, 'open'),
    readInvoiceQueue('invoice_provider_events', companyId, 'needs_review', isPlatformAdmin),
  ])
  let settingsUnavailable = false
  const [catalog, selection] = companyId
    ? await Promise.all([
        listInvoiceProviderCatalog(companyId).catch(() => { settingsUnavailable = true; return [] }),
        loadTenantInvoiceProviderSelection(companyId).catch(() => { settingsUnavailable = true; return null }),
      ])
    : [[], null]
  const providerField = providerFormDefault(companyId, selection, catalog)
  function providerName(provider: unknown) {
    const label = catalog.find(entry => entry.provider === provider)?.label
    if (label) return label
    if (provider === 'capway_aptic') return 'Capway/Aptic'
    if (provider === 'nordfin') return 'Nordfin'
    if (provider === 'file_export') return 'Filexport'
    return 'Annan leverantör'
  }
  const selectedConnection = selection?.invoice_export_target_system
    ? connections.find(
        (row) =>
          String(row.provider ?? '') === selection.invoice_export_target_system &&
          String(row.environment ?? '') === (selection.billing_provider_environment ?? ''),
      )
    : undefined
  const selectedConnectionReady = ['ready', 'active'].includes(String(selectedConnection?.status ?? ''))
  const capwayTest = connections.find(
    (row) =>
      String(row.provider ?? '') === 'capway_aptic' &&
      String(row.environment ?? '') === 'test',
  )
  const capwayLastTest = isObject(capwayTest?.last_test_result)
    ? capwayTest.last_test_result
    : {}
  const capwayIssues = Array.isArray(capwayTest?.readiness_issues)
    ? capwayTest.readiness_issues
    : []

  const codesLink = selection?.invoice_export_target_system === 'capway_aptic' &&
    (isPlatformAdmin || admin.permissions.some(permission => ['billing_underlay.export', 'pricing.write'].includes(permission)))
    ? <Link href="/admin/billing/integrations/capway" className="inline-block px-4 py-3 font-semibold underline">Bolagets koder hos Capway</Link>
    : null
  if (!isPlatformAdmin) {
    return (
      <div className="min-h-screen">
        <AdminHeader title="Fakturapartner" subtitle="Fakturaleverantör, anslutning och automatiska utskick." userEmail={admin.email} workspaceName={companyName} />
        {codesLink}
        <BillingIntegrationBusinessView
          providerField={providerField}
          catalog={catalog}
          selection={selection}
          connection={selectedConnection}
          runs={runs}
          canManage={admin.permissions.some(permission => ['billing_underlay.export', 'pricing.write'].includes(permission))}
          unavailable={settingsUnavailable}
          reviewCount={reviewQueue?.total ?? null}
          failedCount={deadLetters?.total ?? null}
          notice={notice}
        />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader
        title="Fakturaintegrationer"
        subtitle="Styr fakturaexport, Capway/Aptic, fakturaköp och anslutningar per elhandelsbolag."
        userEmail={admin.email}
        workspaceName={companyName}
      />
      <main className="min-w-0 space-y-4 p-4 lg:p-6 [&_input:not([type=radio])]:min-w-0 [&_select]:min-w-0 [&_select]:w-full [&_label]:min-w-0 [&_label]:grid-cols-1">
        {codesLink}
        <section className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <div className="rounded-2xl border bg-white p-3">
            <div className="text-sm text-slate-600">Providerkopplingar</div>
            <div className="mt-1 text-2xl font-semibold">{connections.length}</div>
          </div>
          <div className="rounded-2xl border bg-white p-3">
            <div className="text-sm text-slate-600">Exportkörningar</div>
            <div className="mt-1 text-2xl font-semibold">{runs.length}</div>
          </div>
          <div className="rounded-2xl border bg-white p-3">
            <div className="text-sm text-slate-600">Misslyckade poster</div>
            <div className="mt-1 text-2xl font-semibold">
              {deadLetters?.total ?? adminProblem('GX-BILLING-INTEGRATIONS-01', 'Kunde inte läsas')}
            </div>
          </div>
          <div className="rounded-2xl border bg-white p-3">
            <div className="text-sm text-slate-600">Capway test-env</div>
            <div className="mt-2 text-sm font-semibold text-slate-950">
              {envStatus('CAPWAY_APTIC_TEST_BASE_URL')} /{' '}
              {envStatus('CAPWAY_APTIC_TEST_CLIENT_ID')}
            </div>
          </div>
        </section>

        <section className="rounded-3xl border bg-white p-6 shadow-sm" aria-labelledby="invoice-provider-heading">
          <h2 id="invoice-provider-heading" className="text-lg font-semibold text-slate-950">Fakturaleverantör</h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-700">
            Godkända fakturor skickas via den leverantör bolaget väljer här. Byte av leverantör eller miljö
            stänger av utskick tills den nya kopplingen är testad och utskick aktiveras igen.
          </p>
          {notice ? (
            <p role="status" className={`mt-4 rounded-2xl border p-3 text-sm ${notice.tone === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-rose-200 bg-rose-50 text-rose-900'}`}>
              {notice.text}
            </p>
          ) : null}
          <AdminDisclosurePanel id="billing-select-provider" title="Välj eller byt leverantör och miljö" defaultOpen={!selection?.invoice_export_target_system} className="mt-4 rounded-xl border border-slate-200 p-3"><form action={selectInvoiceProviderAction} className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,160px)_auto] lg:items-end">
            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium text-slate-800">Leverantör</legend>
              {providerField.notice && <p className="text-sm text-slate-700">{providerField.notice}</p>}
              {catalog.filter((entry) => entry.selectable || entry.provider === selection?.invoice_export_target_system).map((entry) => (
                <label key={entry.provider} className={`flex items-start gap-3 rounded-2xl border p-3 text-sm ${entry.selectable ? 'border-slate-200' : 'border-slate-100 bg-slate-50 text-slate-500'}`}>
                  <input
                    type="radio"
                    name="provider"
                    value={entry.provider}
                    required
                    disabled={!entry.selectable}
                    defaultChecked={providerField.value === entry.provider}
                    className="mt-1"
                  />
                  <span>
                    <span className="font-semibold">{entry.label}</span>
                    {!entry.selectable && entry.unavailable_reason ? (
                      <span className="block text-xs">{entry.unavailable_reason}</span>
                    ) : null}
                  </span>
                </label>
              ))}
            </fieldset>
            <label className="grid gap-1 text-sm font-medium text-slate-800">
              Miljö
              <select
                name="environment"
                aria-label="Miljö"
                defaultValue={selection?.billing_provider_environment === 'production' ? 'production' : 'test'}
                className="rounded-xl border border-slate-300 px-3 py-2"
              >
                <option value="test">Test</option>
                <option value="production">Produktion</option>
              </select>
            </label>
            <button type="submit" className="rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600">
              Spara leverantör
            </button>
          </form></AdminDisclosurePanel>
          <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-3">
            <div className="rounded-2xl border p-3">
              <dt className="text-slate-600">Vald leverantör</dt>
              <dd className="mt-1 font-semibold">
                {catalog.find((entry) => entry.provider === selection?.invoice_export_target_system)?.label ?? 'Ingen vald'}
                {selection?.billing_provider_environment ? ` (${selection.billing_provider_environment === 'production' ? 'produktion' : 'test'})` : ''}
              </dd>
            </div>
            <div className="rounded-2xl border p-3">
              <dt className="text-slate-600">Koppling</dt>
              <dd className="mt-1 font-semibold">{selectedConnectionReady ? 'Testad och godkänd' : selectedConnection ? 'Behöver testas' : '—'}</dd>
            </div>
            <div className="rounded-2xl border p-3">
              <dt className="text-slate-600">Utskick</dt>
              <dd className="mt-1 flex flex-wrap items-center gap-3 font-semibold">
                {selection?.invoice_export_enabled ? 'Aktiverat' : 'Avstängt'}
                <form action={setInvoiceDispatchEnabledAction}>
                  <input type="hidden" name="enabled" value={selection?.invoice_export_enabled ? 'false' : 'true'} />
                  <button
                    type="submit"
                    disabled={!selection?.invoice_export_enabled && !selectedConnectionReady}
                    className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {selection?.invoice_export_enabled ? 'Stäng av utskick' : 'Aktivera utskick'}
                  </button>
                </form>
              </dd>
            </div>
          </dl>
          {selection?.invoice_export_target_system === 'nordfin' ? (
            <form action={saveNordfinClientIdAction} className="mt-4 flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 p-3">
              <label className="grid gap-1 text-sm font-medium text-slate-800">
                Nordfin ClientId ({selection.billing_provider_environment === 'production' ? 'produktion' : 'test'})
                <input
                  name="client_id"
                  required
                  maxLength={40}
                  pattern="[A-Za-z0-9_\-]{1,40}"
                  defaultValue={typeof (selectedConnection?.settings as Record<string, unknown> | undefined)?.client_id === 'string' ? String((selectedConnection?.settings as Record<string, unknown>).client_id) : ''}
                  className="rounded-xl border border-slate-300 px-3 py-2"
                />
              </label>
              <button type="submit" className="rounded-2xl border border-slate-300 px-4 py-2.5 text-sm font-semibold">Spara ClientId</button>
              <p className="w-full text-xs text-slate-600">Det id Nordfin har gett ert bolag. Det skrivs in i varje fakturafil till Nordfin.</p>
            </form>
          ) : null}
        </section>

        <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-950">
                Anslutningsstatus för Capway/Aptic
              </h2>
              <p className="mt-2 max-w-4xl text-sm leading-6 text-amber-950">
                Testa att bolaget kan logga in och nå Aptic innan du aktiverar fakturaexport.
                Ett godkänt test startar varken fakturering eller export.
              </p>
            </div>
            <form action={testCapwayConnectionAction}>
              <button
                type="submit"
                className="rounded-2xl bg-amber-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-950"
              >
                Testa Aptic-anslutning
              </button>
            </form>
          </div>

          <div className="mt-4 grid min-w-0 grid-cols-2 gap-2 xl:grid-cols-4">
            {[
              ['CAPWAY_APTIC_TEST_TOKEN_URL', 'Adress för inloggning'],
              ['CAPWAY_APTIC_TEST_BASE_URL', 'Adress till Aptic'],
              ['CAPWAY_APTIC_TEST_CLIENT_ID', 'Klientens id'],
              ['CAPWAY_APTIC_TEST_CLIENT_SECRET', 'Klientens hemlighet'],
            ].map(([name, label]) => (
              <div
                key={name}
                className="rounded-2xl border border-amber-200 bg-white p-4 text-sm"
              >
                <div className="break-words text-xs text-slate-600">{label}</div>
                <div className="mt-1 font-semibold text-slate-950">
                  {envStatus(name)}
                </div>
                <details className="mt-1 text-xs">
                  <summary className="cursor-pointer">Tekniskt namn</summary>
                  <code className="break-all">{name}</code>
                </details>
              </div>
            ))}
          </div>

          {capwayTest ? (
            <div className="mt-4 rounded-2xl border border-amber-200 bg-white p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-950">
                    {capwayTest.display_name ? fmt(capwayTest.display_name) : 'Capway/Aptic test'}
                  </div>
                  <div className="mt-1 text-slate-600">
                    Status: {connectionStatus(capwayTest.status)} · senast testad{' '}
                    {capwayTest.last_tested_at ? fmt(capwayTest.last_tested_at) : 'aldrig'}
                  </div>
                </div>
                <span
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${statusBadge(capwayTest.status)}`}
                >
                  {connectionStatus(capwayTest.status)}
                </span>
              </div>
              {Object.keys(capwayLastTest).length > 0 ? (
                <div className="mt-3 text-xs text-slate-600">
                  Senaste test: {capwayLastTest.ok === true ? 'godkänt' : 'ej godkänt'}
                  {capwayLastTest.ok === false && !capwayIssues.some(issue => isObject(issue) && issue.code === 'connection_test_failed')
                    ? ` · ${connectionAdvice('connection_test_failed', capwayLastTest.error)}`
                    : ''}
                </div>
              ) : null}
              {capwayIssues.length > 0 ? (
                <div className="mt-3 space-y-1 text-xs text-amber-900">
                  {capwayIssues.map((issue, index) => {
                    const row = isObject(issue) ? issue : {}
                    return (
                      <div key={`${String(row.code ?? 'issue')}-${index}`}>
                        • {connectionAdvice(row.code, capwayLastTest.error)}
                      </div>
                    )
                  })}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="mt-4 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
              Ingen testanslutning till Capway/Aptic finns för valt bolag.
            </div>
          )}
        </section>

        <section className="grid gap-6 xl:grid-cols-2">
          <div className="rounded-3xl border bg-white shadow-sm">
            <div className="border-b px-6 py-5">
              <h2 className="text-lg font-semibold">Providerkopplingar</h2>
              <p className="mt-1 text-sm text-slate-700">
                Anslutningsuppgifter hanteras säkert av plattformen. Här visas anslutningens status.
              </p>
            </div>
            <div className="divide-y">
              {connections.length === 0 ? (
                <div className="p-6 text-sm text-slate-600">
                  Ingen Capway-koppling finns ännu.
                </div>
              ) : null}
              {connections.map((row) => (
                <div key={String(row.id)} className="min-w-0 break-words p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="font-semibold">
                      {row.display_name ? fmt(row.display_name) : providerName(row.provider)}
                    </div>
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${statusBadge(row.status)}`}
                    >
                      {connectionStatus(row.status)}
                    </span>
                  </div>
                  <div className="mt-2 text-slate-600">
                    {providerName(row.provider)} · {row.environment === 'production' ? 'Produktion' : row.environment === 'test' ? 'Test' : 'Miljö saknas'}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-3xl border bg-white shadow-sm">
            <div className="border-b px-6 py-5">
              <h2 className="text-lg font-semibold">Senaste fakturaexporter</h2>
              <p className="mt-1 text-sm text-slate-700">
                Här visas exportkörningar mot Capway/Aptic och andra fakturapartners.
              </p>
            </div>
            <div className="divide-y">
              {runs.length === 0 ? (
                <div className="p-6 text-sm text-slate-600">
                  Inga exportkörningar finns ännu.
                </div>
              ) : null}
              {runs.map((row) => (
                <div key={String(row.id)} className="min-w-0 break-words p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="font-semibold">
                      {fmt(row.billing_month)} · {providerName(row.provider)}
                    </div>
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${statusBadge(row.status)}`}
                    >
                      {connectionStatus(row.status)}
                    </span>
                  </div>
                  <div className="mt-2 text-slate-600">
                    Poster: {fmt(row.total_items)} · skickade: {fmt(row.sent_items)} ·
                    fel: {fmt(row.failed_items)}
                  </div>
                  <details className="mt-2 text-xs text-slate-600"><summary className="cursor-pointer">Körnings-id</summary><p className="mt-1 break-all font-mono">{String(row.id)}</p></details>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="rounded-3xl border bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-6 py-5">
            <div>
              <h2 className="text-lg font-semibold">
                Providerhändelser som kräver granskning
              </h2>
              <p className="mt-1 text-sm text-slate-700">
                Webhookhändelser som inte kunde matchas mot en fakturaexport
                automatiskt. Ombearbetning matchar om händelser där underliggande
                data har kommit på plats.
              </p>
            </div>
            <form action={reprocessInvoiceProviderEventsAction}>
              <button
                type="submit"
                className="rounded-2xl bg-slate-950 px-4 py-2 text-sm font-semibold text-white"
              >
                Ombearbeta händelser
              </button>
            </form>
          </div>
          <div className="divide-y">
            {!reviewQueue ? (
              <div role="alert" className="p-6 text-sm text-amber-950">
                {adminProblem('GX-BILLING-INTEGRATIONS-02', 'Granskningskön kunde inte läsas.')}
              </div>
            ) : reviewQueue.total === 0 ? (
              <div className="p-6 text-sm text-slate-600">
                Inga händelser väntar på granskning.
              </div>
            ) : null}
            {reviewQueue?.rows.map((row) => (
              <div key={String(row.id)} className="min-w-0 break-words p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="font-semibold">
                    Fakturahändelse · {providerName(row.provider)}
                    <details className="mt-1 text-xs">
                      <summary className="cursor-pointer">Teknisk händelsetyp</summary>
                      {fmt(row.event_type)}
                    </details>
                  </div>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${statusBadge(row.status)}`}
                  >
                    {connectionStatus(row.status)}
                  </span>
                </div>
                <div className="mt-2 text-slate-600">
                  Fakturans id: {row.provider_invoice_guid ? fmt(row.provider_invoice_guid) : 'saknas'} ·
                  mottagen {fmt(row.received_at)}
                </div>
              </div>
            ))}
            {reviewQueue && reviewQueue.total > reviewQueue.rows.length ? (
              <div className="p-4 text-xs text-slate-500">
                Visar {reviewQueue.rows.length} av {reviewQueue.total} händelser.
              </div>
            ) : null}
          </div>
        </section>
      </main>
    </div>
  )
}
