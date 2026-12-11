import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { listPeriodAttributionOverview } from '@/lib/metering/periodAttributionAdmin'
import { setPeriodAttributionModeAction } from './actions'

export const dynamic = 'force-dynamic'

function formatDate(value: string | null): string {
  if (!value) return 'Aldrig ändrat'
  return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Stockholm' }).format(new Date(value))
}

// Steg 9, ägarbeslut 2026-12-10: periodkopplingen av mätvärden körs i läget
// 'logg' tills plattformsadmin har mätt utfallet och slår på 'aktiv' per bolag.
export default async function MeteringPeriodAttributionPage() {
  const admin = await requirePlatformAdminAccess()
  const supabase = await createSupabaseServerClient()
  const rows = await listPeriodAttributionOverview(supabase)

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader
        title="Periodkoppling av mätvärden"
        subtitle="Mätvärden knyts till leveransperioden när de lagras. I läget logg ändras inget; i läget aktiv hålls värden utanför period i karantän."
        userEmail={admin.email}
        workspaceMode="platform"
      />
      <main className="space-y-6 p-4 sm:p-6 xl:p-8">
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-2xl font-black text-slate-950">Mätning före aktivering</h1>
          <p className="mt-2 max-w-4xl text-sm font-semibold leading-6 text-slate-700">
            Siffrorna kommer från läget logg: hur många lagrade värden som i läget aktiv skulle ha hamnat i karantän (ingen eller flera
            leveransperioder) och hur många som skulle ha fått periodens kund i stället för mätpunktens nuvarande ägare. Byte av läge
            kräver en motivering och skrivs i revisionsloggen.
          </p>
        </section>

        <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <caption className="sr-only">Periodkoppling per bolag</caption>
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-[0.14em] text-slate-600">
                <tr>
                  <th scope="col" className="px-6 py-4">Bolag</th>
                  <th scope="col" className="px-6 py-4">Läge</th>
                  <th scope="col" className="px-6 py-4 text-right">Skulle hamna i karantän</th>
                  <th scope="col" className="px-6 py-4 text-right">Skulle få annan kund</th>
                  <th scope="col" className="px-6 py-4 text-right">Berörda mätpunkter</th>
                  <th scope="col" className="px-6 py-4 text-right">I karantän nu</th>
                  <th scope="col" className="px-6 py-4">Byt läge</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => {
                  const next = row.mode === 'aktiv' ? 'logg' : 'aktiv'
                  return (
                    <tr key={row.companyId} className="align-top">
                      <td className="px-6 py-4">
                        <div className="font-black text-slate-950">{row.companyName ?? row.companyId}</div>
                        <div className="mt-1 text-xs font-semibold text-slate-500">Ändrat: {formatDate(row.changedAt)}</div>
                      </td>
                      <td className="px-6 py-4">
                        <span className={row.mode === 'aktiv'
                          ? 'rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-800'
                          : 'rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-black text-slate-700'}>
                          {row.mode}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right font-black tabular-nums text-slate-950">{row.wouldQuarantine}</td>
                      <td className="px-6 py-4 text-right font-black tabular-nums text-slate-950">{row.wouldRestamp}</td>
                      <td className="px-6 py-4 text-right tabular-nums text-slate-700">{row.affectedPoints}</td>
                      <td className="px-6 py-4 text-right tabular-nums text-slate-700">{row.quarantinedValues}</td>
                      <td className="px-6 py-4">
                        <form action={setPeriodAttributionModeAction} className="flex min-w-[280px] flex-col gap-2">
                          <input type="hidden" name="company_id" value={row.companyId} />
                          <input type="hidden" name="mode" value={next} />
                          <label className="text-xs font-bold text-slate-700" htmlFor={`note-${row.companyId}`}>Motivering (minst 10 tecken)</label>
                          <textarea id={`note-${row.companyId}`} name="note" required minLength={10} maxLength={500} rows={2}
                            className="rounded-xl border border-slate-300 px-3 py-2 text-sm" />
                          <button type="submit" className={next === 'aktiv'
                            ? 'rounded-xl bg-emerald-700 px-3 py-2 text-xs font-black text-white hover:bg-emerald-800'
                            : 'rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-black text-slate-800 hover:bg-slate-50'}>
                            {next === 'aktiv' ? 'Slå på aktiv' : 'Återgå till logg'}
                          </button>
                        </form>
                      </td>
                    </tr>
                  )
                })}
                {rows.length === 0 ? <tr><td colSpan={7} className="px-6 py-10 text-center text-slate-600">Inga bolag.</td></tr> : null}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  )
}
