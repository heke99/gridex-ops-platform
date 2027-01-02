import { adminProblem } from '@/lib/admin/adminProblem'
import { edielMessageTypeLabel } from '@/lib/ediel/businessLabels'
import { readAllRows } from '@/lib/db/completeRead'
import { formatSwedishTime } from '@/lib/time/swedishTime'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { runEdielClockHealthCheckAction, saveAgtReadinessAction } from '@/app/admin/ediel/readiness/actions'
import NewBusinessSection from '@/app/admin/ediel/readiness/NewBusinessSection'
import { readNewBusinessOverview, readTestCompanies } from '@/lib/tenant/edielPortalStatus'

export const dynamic = 'force-dynamic'

type CompanyRow = {
  id: string; name: string | null; status: string; lifecycle_status: string; is_active: boolean; archived_at: string | null
}
type ReadinessRow = {
  id: string
  company_id: string
  actor_role: string
  message_family: string
  readiness_status: string
  needs_retest: boolean
  retest_reason?: string | null
  test_resource_name?: string | null
  test_resource_email?: string | null
  updated_at?: string | null
}
type LockRow = {
  id: string
  company_id: string
  actor_role: string
  message_family: string
  environment_type: string
  locked_at: string | null
  expires_at: string | null
  released_at: string | null
}
type HealthRow = {
  id: string
  status: string
  measured_offset_ms: number | null
  checked_at: string | null
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return formatSwedishTime(date, { dateStyle: 'medium', timeStyle: 'short' })
}

// Databasens koder visas aldrig för användaren.
const READINESS_STATUS: Readonly<Record<string, string>> = {
  needs_retest: 'Under test', portal_ready: 'Förberedelserna är klara', not_ready: 'Förberedelserna är inte klara',
}
const ACTOR_ROLE: Readonly<Record<string, string>> = {
  supplier: 'elhandlare', electricity_supplier: 'elhandlare', esco: 'energitjänst', energy_service_company: 'energitjänst',
}

function clockStatus(status: string) {
  if (status === 'healthy') return 'Klockan går rätt inom tillåten avvikelse.'
  if (status === 'critical') return 'Klockan avviker för mycket. Kontakta driftansvarig.'
  return 'Klockan kan gå fel. Kontrollera klockan igen och kontakta driftansvarig om varningen kvarstår.'
}

function environmentName(environment: string) {
  const names: Record<string, string> = { production: 'Drift', agt_test: 'Aktörstest', tgt_test: 'Systemtest', bilateral_test: 'Bilateralt test' }
  return names[environment] ?? 'Annan miljö'
}

function tone(status: string): string {
  if (status === 'critical' || status === 'blocked' || status === 'not_ready') return 'border-red-200 bg-red-50 text-red-800'
  if (status === 'warning' || status === 'needs_retest') return 'border-amber-200 bg-amber-50 text-amber-800'
  return 'border-emerald-200 bg-emerald-50 text-emerald-800'
}

const PAGE_SIZE = 100

type ReadinessTable = 'ediel_agt_readiness' | 'ediel_test_run_locks' | 'ediel_runtime_health_checks'

async function pageRows<T>(table: ReadinessTable, columns: string, offset = 0): Promise<T[] | null> {
  try {
    let query = supabaseService.from(table).select(columns)
    if (table === 'ediel_test_run_locks') {
      query = query.is('released_at', null).gt('expires_at', new Date().toISOString())
    }
    const { data, error } = await (table === 'ediel_runtime_health_checks'
      ? query.order('checked_at', { ascending: false }).limit(1)
      : query.order('created_at', { ascending: false }).order('id').range(offset, offset + PAGE_SIZE))
    return !error && Array.isArray(data) ? data as T[] : null
  } catch {
    return null
  }
}

export default async function EdielReadinessPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await requirePlatformAdminAccess()
  const { nyaAffarer: feedback, sida } = await searchParams
  const page = typeof sida === 'string' && /^[1-9]\d{0,6}$/.test(sida) ? Number(sida) : 1
  const offset = (page - 1) * PAGE_SIZE
  const [companies, readiness, locks, health, newBusiness, testCompanies] = await Promise.all([
    readAllRows<CompanyRow>((from, to) => supabaseService.from('companies')
      .select('id,name,status,lifecycle_status,is_active,archived_at').order('name').order('id').range(from, to)).catch(() => null),
    pageRows<ReadinessRow>('ediel_agt_readiness',
      'id,company_id,actor_role,message_family,readiness_status,needs_retest,retest_reason,test_resource_name,test_resource_email,updated_at', offset),
    pageRows<LockRow>('ediel_test_run_locks',
      'id,company_id,actor_role,message_family,environment_type,locked_at,expires_at,released_at', offset),
    pageRows<HealthRow>('ediel_runtime_health_checks', 'id,status,measured_offset_ms,checked_at'),
    readNewBusinessOverview(context.userId),
    readTestCompanies(context.userId),
  ])
  const latestHealth = health?.[0]
  // Historiska rader behöver bolagets namn även när det inte längre får väljas för ett nytt prov.
  const names = new Map((companies ?? []).map(company => [company.id, company.name || 'Bolag utan namn']))
  const selectable = (companies ?? []).filter(company => !company.archived_at
    && (company.status === 'onboarding' || (company.status === 'active' && company.is_active))
    && !['suspended', 'closing', 'closed'].includes(company.lifecycle_status))
  const hasNext = (readiness?.length ?? 0) > PAGE_SIZE || (locks?.length ?? 0) > PAGE_SIZE

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader
        title="Förberedelser för Ediel"
        subtitle="Förbered aktörstesten och kontrollera vad som återstår innan bolaget kan gå i drift."
        userEmail={context.email}
        workspaceName="Plattform"
        workspaceMode="platform"
      />
      <main className="space-y-6 p-8">
        <section className="grid gap-4 lg:grid-cols-4">
          {[
            ['Systemtest', 'tgt_test', 'Kontrollera att systemet kan skapa, läsa och kvittera meddelanden.'],
            ['Aktörstest', 'agt_test', 'Kontrollera bolagets uppgifter och anslutning till Edielportalen.'],
            ['Produktion', 'production', 'Kontrollera certifikat, sändvägar och brevlådor före driftstart.'],
            ['Bilaterala tester', 'bilateral_test', 'Direkta tester mellan verkliga Ediel-aktörer.'],
          ].map(([title, env, text]) => (
            <div key={env} className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="mt-2 text-lg font-black text-slate-950">{title}</h2>
              <p className="mt-2 text-sm leading-6 text-slate-700">{text}</p>
            </div>
          ))}
        </section>

        <NewBusinessSection overview={newBusiness} testCompanies={testCompanies} feedback={typeof feedback === 'string' ? feedback : null} />

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-xl font-black text-slate-950">Förbered aktörstestet</h2>
          <p className="mt-2 text-sm leading-6 text-slate-700">
            Förberedelserna måste vara klara och systemtestet godkänt. Vänta tills eventuella pågående aktörstest har avslutats. Att spara här ändrar inte statusen Under test.
          </p>
          {!companies ? <p role="alert">{adminProblem('GX-EDIEL-READINESS-01', 'Bolagen kunde inte läsas. Försök igen.')}</p> : null}
          <form action={saveAgtReadinessAction} className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <select aria-label="Bolag" name="companyId" disabled={!companies} required className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
              <option value="">Välj bolag</option>
              {selectable.map((company) => <option key={company.id} value={company.id}>{names.get(company.id)}{company.status === 'onboarding' ? ' (under uppstart)' : ''}</option>)}
            </select>
            <select aria-label="Aktörsroll" name="actorRole" required defaultValue="" className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
              <option value="">Välj aktörsroll</option>
              <option value="supplier">Elhandlare</option>
              <option value="esco">Energitjänsteföretag</option>
            </select>
            <select aria-label="Meddelandefamilj" name="messageFamily" className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
              <option value="PRODAT">Avtal och leverantörsbyten</option>
              <option value="UTILTS">Mätvärden</option>
            </select>
            <input aria-label="Godkännandeversion" name="currentApprovalVersion" placeholder="Godkännandeversion" className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            <input aria-label="Testansvarigs namn" name="testResourceName" placeholder="Testansvarigs namn" className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            <input aria-label="Testansvarigs e-post" name="testResourceEmail" type="email" placeholder="Testansvarigs e-post" className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            {[
              ['testResourceConfirmed', 'Testresurs bekräftad'],
              ['edielPortalLoginConfirmed', 'Inloggning i Edielportalen bekräftad'],
              ['applicationSystemSelected', 'Affärssystem valt'],
              ['ediSystemSelected', 'System för meddelandeutbyte valt'],
            ].map(([name, label]) => (
              <label key={name} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                <input type="checkbox" name={name} />
                {label}
              </label>
            ))}
            <button disabled={!companies} className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white">Spara förberedelserna</button>
          </form>
        </section>

        <section id="teststatus" className="grid gap-6 xl:grid-cols-2">
          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-black text-slate-950">Aktörstestens status</h2>
            <div className="mt-4 space-y-3">
              {!readiness ? <p role="alert">{adminProblem('GX-EDIEL-READINESS-02', 'Teststatusen kunde inte läsas. Försök igen.')}</p> : null}
              {readiness?.length === 0 && page === 1 ? <p className="text-sm text-slate-500">Inga förberedelser har sparats ännu.</p> : null}
              {readiness?.slice(0, PAGE_SIZE).map((row) => {
                const status = row.needs_retest ? 'needs_retest' : row.readiness_status
                return (
                  <div key={row.id} className={`rounded-2xl border p-4 ${tone(status)}`}>
                    <div className="font-bold">{names.get(row.company_id) ?? 'Okänt bolag'} · {ACTOR_ROLE[row.actor_role] ?? 'okänd roll'} · {edielMessageTypeLabel(row.message_family)}</div>
                    <div className="mt-1 text-sm">Status: {READINESS_STATUS[status] ?? 'okänd'}</div>
                    <div className="mt-1 text-xs">Testresurs: {row.test_resource_name ?? '—'} · {row.test_resource_email ?? '—'}</div>
                    {row.retest_reason ? <div className="mt-2 text-sm">{row.retest_reason}</div> : null}
                  </div>
                )
              })}
            </div>
          </div>
          <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-black text-slate-950">Aktiva testlås</h2>
            <div className="mt-4 space-y-3">
              {!locks ? <p role="alert">{adminProblem('GX-EDIEL-READINESS-03', 'Testlåsen kunde inte läsas. Försök igen.')}</p> : null}
              {locks?.length === 0 && page === 1 ? <p className="text-sm text-slate-500">Inga aktiva lås.</p> : null}
              {locks?.slice(0, PAGE_SIZE).map((lock) => (
                <div key={lock.id} className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                  <div className="font-bold">{names.get(lock.company_id) ?? 'Okänt bolag'} · {ACTOR_ROLE[lock.actor_role] ?? 'okänd roll'} · {environmentName(lock.environment_type)} · {edielMessageTypeLabel(lock.message_family)}</div>
                  <div>Låst: {formatDate(lock.locked_at)} · Går ut: {formatDate(lock.expires_at)}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {page > 1 || hasNext ? <nav className="flex gap-4" aria-label="Teststatus och aktiva lås">
          {page > 1 ? <Link href={`?sida=${page - 1}#teststatus`}>Föregående sida</Link> : null}
          <span>Sida {page}</span>
          {hasNext ? <Link href={`?sida=${page + 1}#teststatus`}>Nästa sida</Link> : null}
        </nav> : null}

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-black text-slate-950">Kontroll av systemklockan</h2>
              {!health ? <p role="alert">{adminProblem('GX-EDIEL-READINESS-04', 'Klockkontrollen kunde inte läsas. Försök igen.')}</p> :
              <p className="mt-2 text-sm text-slate-700">Senaste kontroll: {latestHealth ? `${clockStatus(latestHealth.status)} · ${latestHealth.measured_offset_ms === null ? 'Tidsavvikelse okänd' : latestHealth.measured_offset_ms + ' ms'} · ${formatDate(latestHealth.checked_at)}` : 'saknas'}</p>}
            </div>
            <form action={runEdielClockHealthCheckAction} className="flex flex-wrap gap-2">
              <select aria-label="Miljötyp" name="environmentType" defaultValue="production" className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
                <option value="production">Drift</option>
                <option value="agt_test">Aktörstest</option>
                <option value="tgt_test">Systemtest</option>
                <option value="bilateral_test">Bilateralt test</option>
              </select>
              <button className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white">Kontrollera klockan</button>
            </form>
          </div>
        </section>

        <div className="flex flex-wrap gap-3">
          <Link href="/admin/ediel/test-center" className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white">Öppna testcentret</Link>
          <Link href="/admin/platform/go-live" className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700">Öppna driftkontrollen</Link>
        </div>
      </main>
    </div>
  )
}
