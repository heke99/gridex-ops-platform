import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { runInboundMailSmokeTests } from '@/lib/inbound-mail/smokeTests'
import { mailCheckText } from '@/lib/inbound-mail/checkText'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'

export const dynamic = 'force-dynamic'

function tone(status: string) {
  if (status === 'pass') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  if (status === 'warning') return 'border-amber-200 bg-amber-50 text-amber-800'
  return 'border-red-200 bg-red-50 text-red-800'
}

export default async function InboundMailDiagnosticsPage() {
  const admin = await requirePlatformAdminAccess()
  const technical = admin.isPlatformAdmin && admin.roles?.some(isPlatformSuperAdminRole)
  const results = await runInboundMailSmokeTests()
  const failed = results.filter((result) => result.status === 'fail').length
  const warnings = results.filter((result) => result.status === 'warning').length

  return (
    <div>
      <AdminHeader
        title="Kontrollera inkommande post"
        subtitle="Se om brevlådorna är klara och om systemet kan läsa inkommande meddelanden."
        userEmail={admin.email}
        workspaceMode="platform"
      />
      <main className="space-y-6 px-6 py-6 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/admin/inbound-mail" className="rounded-2xl border border-emerald-100 bg-white px-4 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50">
            Tillbaka till inkommande post
          </Link>
          <div className="text-sm font-semibold text-slate-700">{failed} fel · {warnings} varningar · {results.length} kontroller</div>
        </div>

        <section className="overflow-hidden rounded-3xl border border-emerald-100 bg-white shadow-sm shadow-emerald-950/5">
          <div className="border-b border-slate-100 p-5">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Resultat</p>
            <h2 className="mt-2 text-lg font-semibold text-slate-950">Mottagning och hämtning</h2>
          </div>
          <div className="divide-y divide-slate-100">
            {results.map((result) => {
              const [title, message] = mailCheckText(result)
              return (
              <div key={result.name} className="grid gap-3 p-4 md:grid-cols-[220px_120px_1fr] md:items-start">
                <div className="font-semibold text-slate-950">{title}</div>
                <span className={`inline-flex w-fit rounded-full border px-2.5 py-1 text-xs font-semibold ${tone(result.status)}`}>{result.status === 'pass' ? 'Klar' : result.status === 'warning' ? 'Kontrollera' : 'Fel'}</span>
                <div className="text-sm text-slate-700">
                  {message}
                  {technical && <details className="mt-2">
                    <summary>Tekniska uppgifter</summary>
                    <p>{result.name}</p>
                  {result.details ? <pre className="mt-2 max-h-40 overflow-auto rounded-2xl bg-slate-50 p-3 text-xs text-slate-600">{JSON.stringify(result.details, null, 2)}</pre> : null}
                </details>}
                </div>
              </div>
            )})}
          </div>
        </section>
      </main>
    </div>
  )
}
