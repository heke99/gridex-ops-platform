import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { formatAdminDateTime } from '@/lib/ui/format'
import { prepareEdielTestCenterRunAction, releaseEdielTestRunLockAction } from '@/app/admin/ediel/test-center/actions'

export const dynamic = 'force-dynamic'

const tabs = [
  { title: 'Leverantör PRODAT', cases: 'L1, L2, L3, L4, L5, L7', href: '/admin/ediel/agt' },
  { title: 'Leverantör UTILTS', cases: 'UL1, UL2, UL3, UL4, UL6', href: '/admin/ediel/system-tests' },
  { title: 'Energitjänsteföretag PRODAT', cases: 'E3, E4, E5, E6, E7, E8', href: '/admin/ediel/system-tests' },
  { title: 'Energitjänsteföretag UTILTS', cases: 'UE1, UE2', href: '/admin/ediel/system-tests' },
  { title: 'Transport & kryptering', cases: 'Okrypterat testläge och S/MIME testläge', href: '/admin/ediel/routes' },
]

const testCases = [
  { group: 'Leverantör AGT', cases: 'L1, L2, L3, L4, L5, L7', family: 'PRODAT' },
  { group: 'Leverantör UTILTS', cases: 'UL1, UL2, UL3, UL4, UL6', family: 'UTILTS' },
  { group: 'Energitjänsteföretag PRODAT', cases: 'E3, E4, E5, E6, E7, E8', family: 'PRODAT' },
  { group: 'Energitjänsteföretag UTILTS', cases: 'UE1, UE2', family: 'UTILTS' },
]

type TestCenterPageProps = {
  searchParams?: Promise<{
    runStatus?: string
    runMessage?: string
  }>
}

type RecentRunRow = {
  id: string
  company_id?: string | null
  test_case_code: string
  test_suite: string
  role_code: string
  status: string
  environment_type?: string | null
  encryption_mode?: string | null
  certificate_fingerprint_sha256?: string | null
  route_profile_id?: string | null
  created_at?: string | null
  failure_reason?: string | null
}

type ActiveLockRow = {
  id: string
  company_id: string | null
  actor_role: string
  message_family: string
  environment_type: string
  locked_at: string | null
  expires_at: string | null
}

async function listRecentRuns(): Promise<{
  runs: RecentRunRow[]
  warning: string | null
}> {
  const { data, error } = await supabaseService
    .from('ediel_test_runs')
    .select('id,company_id,test_case_code,test_suite,role_code,status,environment_type,encryption_mode,certificate_fingerprint_sha256,route_profile_id,created_at,failure_reason')
    .order('created_at', { ascending: false })
    .limit(8)

  if (error) return { runs: [], warning: 'Testkörningarna kunde inte läsas. Läs in sidan på nytt.' }
  return { runs: (data ?? []) as RecentRunRow[], warning: null }
}

async function listActiveLocks(): Promise<{ locks: ActiveLockRow[]; warning: string | null }> {
  const { data, error } = await supabaseService
    .from('ediel_test_run_locks' as never)
    .select('id,company_id,actor_role,message_family,environment_type,locked_at,expires_at')
    .is('released_at', null)
    .order('locked_at', { ascending: false })
    .limit(20)
  if (error) return { locks: [], warning: 'Testlåsen kunde inte läsas. Kontrollera låsen före nästa körning.' }
  return { locks: (data ?? []) as unknown as ActiveLockRow[], warning: null }
}

const RUN_STATUS_LABELS: Record<string, string> = {
  draft: 'Utkast',
  running: 'Pågår',
  passed: 'Godkänd',
  failed: 'Misslyckad',
  cancelled: 'Avbruten',
  completed: 'Klar',
}

function testEnvironment(value: string | null | undefined) {
  switch (value) {
    case 'tgt_test': return 'TGT / systemtest'
    case 'agt_test': return 'AGT / aktörstest'
    case 'bilateral_test': return 'Bilateralt test'
    case 'production': return 'Produktion'
    case 'test': return 'Test'
    default: return 'Okänd miljö'
  }
}

function testRole(value: string) {
  return value === 'supplier' ? 'Elleverantör' : value === 'esco' ? 'Energitjänsteföretag' : 'Okänd roll'
}

function testFeedback(status: string, message: string) {
  if (status === 'success') return 'Kontrollera resultatet i testhistoriken. Öppna AGT eller Systemtester för att fortsätta.'
  if ([
    'Bolag, testkund, Ediel-meddelande och fakturamånad krävs.',
    'Bolag, testkund och fakturamånad krävs.',
    'EDIFACT-filen får vara högst 2 MB.',
    'Ladda upp en EDIFACT-fil eller klistra in EDIFACT-innehåll.',
  ].includes(message)) return message
  if (message === 'Den uppladdade EDIFACT-filen är tom.') return 'EDIFACT-filen är tom. Välj en fil med innehåll.'
  if (message === 'Testlås saknas.') return 'Testlåset saknas. Läs in testlåsen på nytt.'
  if (message === 'Ogiltigt Testcenter-scenario.') return 'Välj ett giltigt testscenario.'
  if (message === 'Välj bolag/tenant.') return 'Välj ett bolag innan du fortsätter.'
  if (message === 'Välj testfall.' || message === 'Starta detta prov under Systemtester för att kontrollera utgångsläget.') return message
  if (message === 'Välj en giltig aktörsroll explicit.') return 'Välj aktörsroll i listan.'
  return 'Testet kunde inte bekräftas. Kontrollera testunderlaget, körningshistoriken och aktiva testlås.'
}

export default async function EdielTestCenterPage({ searchParams }: TestCenterPageProps) {
  const context = await requirePlatformAdminAccess()
  const resolvedSearchParams = await searchParams
  const runStatus = resolvedSearchParams?.runStatus === 'success' ? 'success' : resolvedSearchParams?.runStatus === 'error' ? 'error' : null
  const runMessage = resolvedSearchParams?.runMessage ?? null
  const [{ data: companies }, recentRunsResult, activeLocksResult] = await Promise.all([
    supabaseService
      .from('companies')
      .select('id,name')
      .eq('status', 'active')
      .eq('lifecycle_status', 'active')
      .eq('is_active', true)
      .is('archived_at', null)
      .order('name', { ascending: true })
      .limit(100),
    listRecentRuns(),
    listActiveLocks(),
  ])
  const recentRuns = recentRunsResult.runs
  const activeLocks = activeLocksResult.locks
  const companyName = (id: string | null | undefined) =>
    id ? ((companies ?? []).find((company) => company.id === id)?.name ?? 'Okänt bolag') : 'Plattform'
  const loadWarnings = [recentRunsResult.warning, activeLocksResult.warning].filter(Boolean)

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader
        title="Ediels testcenter"
        subtitle="Förbered TGT- och AGT-tester och granska kryptering och överföring. Testerna bygger och läser meddelanden på samma sätt som i produktion."
        userEmail={context.email}
        workspaceName="Platform"
        workspaceMode="platform"
      />
      <main className="space-y-6 p-8">
        {runStatus && runMessage ? (
          <section className={`rounded-2xl border px-4 py-3 text-sm font-semibold ${
            runStatus === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}>
            {testFeedback(runStatus, runMessage)}
          </section>
        ) : null}
        {loadWarnings.map((warning) => (
          <section key={warning} className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900">
            {warning}
          </section>
        ))}
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-2xl font-black text-slate-950">Testfamiljer</h1>
          <p className="mt-2 max-w-3xl text-sm font-medium leading-6 text-slate-700">
            Välj flöde nedan. På testsidan kan du se EDIFACT-originalet, tolkningen, CONTRL, APERAK, UTILTS-ERR och eventuella fel.
          </p>
          <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {tabs.map((tab) => (
              <Link key={tab.title} href={tab.href} className="rounded-3xl border border-slate-200 bg-slate-50 p-5 shadow-sm transition hover:border-emerald-300 hover:bg-emerald-50">
                <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-800">{tab.cases}</p>
                <h2 className="mt-2 text-lg font-black text-slate-950">{tab.title}</h2>
                <p className="mt-2 text-sm font-medium text-slate-700">Öppna testarbetsyta</p>
              </Link>
            ))}
          </div>
        </section>

        <section className="rounded-3xl border border-emerald-200 bg-emerald-50 p-6 shadow-sm">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-800">Rekommenderat arbetssätt</p>
          <h2 className="mt-2 text-xl font-black text-slate-950">Kör tester i AGT eller Systemtester</h2>
          <p className="mt-2 max-w-4xl text-sm leading-6 text-emerald-900">
            Förbered krypteringen här och följ testets status. Öppna AGT för L1–L7 eller Systemtester för TGT och UTILTS när du ska köra testet.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link href="/admin/ediel/agt" className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white">Öppna AGT</Link>
            <Link href="/admin/ediel/system-tests" className="rounded-xl border border-emerald-300 bg-white px-4 py-2 text-sm font-bold text-emerald-800">Öppna Systemtester</Link>
          </div>
        </section>

        <section className="rounded-3xl border border-emerald-200 bg-white p-6 shadow-sm">
          <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-800">Starta testkörning</p>
          <h2 className="mt-2 text-xl font-black text-slate-950">Förbered testet</h2>
          <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-700">
            Välj bolag, roll, testfall och transportläge. Systemet hämtar sändningsväg och certifikat från inställningarna och sparar det förväntade förloppet.
          </p>
          <form action={prepareEdielTestCenterRunAction} className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <select aria-label="Bolag" name="companyId" className="rounded-xl border border-slate-300 px-3 py-2 text-sm" required>
              <option value="">Välj bolag</option>
              {(companies ?? []).map((company) => (
                <option key={company.id} value={company.id}>{company.name ?? company.id}</option>
              ))}
            </select>
            <select aria-label="Rollkod" name="roleCode" required defaultValue="" className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
              <option value="">Välj aktörsroll</option>
              <option value="supplier">Elleverantör</option>
              <option value="esco">Energitjänsteföretag / DGI</option>
            </select>
            <select aria-label="Testsvit" name="testSuite" defaultValue="PRODAT" className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
              <option value="PRODAT">PRODAT</option>
              <option value="UTILTS">UTILTS</option>
            </select>
            <select aria-label="Testfall" name="testCaseCode" defaultValue="L1" className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
              <option value="L1">L1 - Z03</option>
              <option value="L2">L2 - Z04</option>
              <option value="L3">L3 - Z05</option>
              <option value="L4">L4 - Z06</option>
              <option value="L5">L5 - Z10</option>
              <option value="L7">L7 - Z09F eller Z09G</option>
              <option value="UL1">UL1 - S03</option>
              <option value="UL2">UL2 - E66-KVART</option>
              <option value="UL3">UL3 - E66-SCH</option>
              <option value="UL4">UL4 - S02</option>
              <option value="UL6">UL6 - E31-SCH</option>
              <option value="E3">E3</option>
              <option value="E4">E4</option>
              <option value="E5">E5</option>
              <option value="E6">E6</option>
              <option value="E7">E7</option>
              <option value="E8">E8</option>
              <option value="UE1">UE1</option>
              <option value="UE2">UE2</option>
            </select>
            <select aria-label="Miljötyp" name="environmentType" defaultValue="agt_test" className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
              <option value="tgt_test">TGT / systemtest</option>
              <option value="agt_test">AGT / aktörtest</option>
              <option value="bilateral_test">Bilateralt test</option>
              <option value="production">Produktion</option>
            </select>
            <select aria-label="Kryptering" name="encryptionMode" defaultValue="none" className="rounded-xl border border-slate-300 px-3 py-2 text-sm">
              <option value="none">Kör okrypterat test</option>
              <option value="smime">Kör krypterat test</option>
            </select>
            <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
              <input type="checkbox" name="productionLike" value="true" className="h-4 w-4 rounded border-slate-300" />
              Produktionslikt test
            </label>
            <button className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white">
              Förbered testkörning
            </button>
          </form>
        </section>

        {activeLocks.length > 0 ? (
          <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 shadow-sm">
            <p className="text-xs font-black uppercase tracking-[0.18em] text-amber-800">Testlås för AGT</p>
            <h2 className="mt-2 text-xl font-black text-amber-950">Ett AGT-test är redan aktivt</h2>
            <p className="mt-2 text-sm leading-6 text-amber-900">
              Avsluta eller markera det som misslyckat innan du startar ett nytt.
            </p>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {activeLocks.map((lock) => (
                <div key={lock.id} className="rounded-2xl border border-amber-300 bg-white p-4">
                  <div className="font-bold text-slate-950">{testEnvironment(lock.environment_type)} · {testRole(lock.actor_role)} · {lock.message_family}</div>
                  <div className="mt-1 text-xs text-slate-600">Bolag: {companyName(lock.company_id)} · Går ut: {formatAdminDateTime(lock.expires_at)}</div>
                  <form action={releaseEdielTestRunLockAction} className="mt-3 flex gap-2">
                    <input type="hidden" name="lockId" value={lock.id} />
                    <input type="hidden" name="releaseReason" value="Manual release from Test Center." />
                    <button className="rounded-xl border border-amber-300 px-3 py-2 text-xs font-bold text-amber-900">Släpp lås</button>
                  </form>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-800">Säker överföring</p>
              <h2 className="mt-2 text-xl font-black text-slate-950">Krypterade och okrypterade testlägen</h2>
              <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-700">
                Testet bygger och kontrollerar ett EDIFACT-meddelande före överföring via SMTP med TLS. Om du väljer kryptering skyddas själva meddelandet också med S/MIME och certifikatets fingeravtryck sparas.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-bold text-slate-700">Kör okrypterat test</span>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">Kör krypterat test</span>
            </div>
          </div>

          <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {testCases.map((item) => (
              <div key={item.group} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div className="text-sm font-black text-slate-950">{item.group}</div>
                <div className="mt-1 text-xs font-bold uppercase tracking-wide text-slate-600">{item.family}</div>
                <div className="mt-3 text-sm text-slate-700">{item.cases}</div>
              </div>
            ))}
          </div>

          <div className="mt-5 grid gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="text-sm font-black text-slate-950">Testets steg</div>
              <ol className="mt-3 space-y-1 text-sm text-slate-700">
                <li>1. Förbereder EDIFACT</li>
                <li>2. Validerar EDIFACT</li>
                <li>3. Krypterar med S/MIME vid valt läge</li>
                <li>4. Skickar via SMTP/TLS</li>
                <li>5. Väntar på CONTRL och APERAK</li>
              </ol>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
              <div className="text-sm font-black text-amber-950">Kontroll av sändningsväg och certifikat</div>
              <p className="mt-3 text-sm leading-6 text-amber-800">
                Krypterade tester stoppas om sändningsvägen saknar ett giltigt certifikat. Subadressen kontrolleras när sändningsvägen kräver den.
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="text-sm font-black text-slate-950">Sparade testuppgifter</div>
              <p className="mt-3 text-sm leading-6 text-slate-700">
                Systemet sparar uppgifter om kryptering, certifikat, sändningsväg, förväntat och faktiskt förlopp, EDIFACT-original och en hänvisning till krypterat innehåll.
              </p>
            </div>
          </div>
        </section>
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-xl font-black text-slate-950">Senaste testkörningar</h2>
          <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-100 text-left text-xs uppercase tracking-[0.14em] text-slate-600">
                <tr><th className="p-3">Test</th><th className="p-3">Bolag</th><th className="p-3">Miljö</th><th className="p-3">Transport</th><th className="p-3">Skapad</th><th className="p-3">Status</th></tr>
              </thead>
              <tbody>
                {!recentRunsResult.warning && recentRuns.length === 0 ? (
                  <tr><td colSpan={6} className="p-4 text-center text-slate-600">Inga testkörningar ännu.</td></tr>
                ) : null}
                {recentRuns.map((run) => (
                  <tr key={run.id} className="border-t border-slate-100">
                    <td className="p-3 font-semibold">{run.test_suite} {run.test_case_code}<div className="text-xs font-normal text-slate-500">{testRole(run.role_code)}</div></td>
                    <td className="p-3">{companyName(run.company_id)}</td>
                    <td className="p-3">{testEnvironment(run.environment_type)}</td>
                    <td className="p-3">{run.encryption_mode === 'smime' ? 'Krypterad (S/MIME)' : run.encryption_mode === 'none' ? 'Okrypterad' : 'Kontrollera krypteringen'}{run.route_profile_id ? null : <div className="text-xs text-slate-500">Ingen sändningsväg vald</div>}</td>
                    <td className="p-3 whitespace-nowrap">{formatAdminDateTime(run.created_at)}</td>
                    <td className="p-3">{Object.hasOwn(RUN_STATUS_LABELS, run.status) ? RUN_STATUS_LABELS[run.status] : 'Okänd teststatus'}{run.failure_reason ? <div className="text-xs text-red-700">Testet rapporterade ett fel. Granska testresultatet före nästa försök.</div> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  )
}
