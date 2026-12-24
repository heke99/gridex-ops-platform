import type { CompanyProductionRoutes } from '@/lib/ediel/productionRouteOverview'
import { openCompanyProductionRoutesAction } from './actions'

/** TR.11, TR.12: closed production routes and receivers without a usable certificate, per company. The page reads them
 * after its platform admin check. */
export function ProductionRoutes({ companies }: { companies: CompanyProductionRoutes[] | null }) {
  if (companies?.length === 0) return null
  return (
    <section className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm">
      <h2 className="text-base font-semibold text-slate-950">Produktionsrutter per bolag</h2>
      <p className="mt-1 text-sm text-slate-700">
        {companies ? 'Varje rutt prövas mot registret, bolagets aktörstest och mottagarens certifikat. Den som inte klarar kraven förblir stängd. Inget meddelande skickas.' : 'Rutterna kunde inte läsas.'}
      </p>
      <div className="mt-4 grid gap-3">
        {companies?.map(company => (
          <div key={company.companyId} className="rounded-xl border border-slate-200 p-3 text-sm">
            <div className="font-medium text-slate-950">{company.name ?? `Bolag ${company.companyId}`}</div>
            <div className="mt-1 text-xs text-slate-600">
              {company.closed} stängda rutter · {company.quarantined} avstängda UTILTS-rutter · {company.withoutCertificate.length} motparter utan giltigt certifikat
            </div>
            {company.reasons.length > 0 ? (
              <ul className="mt-2 text-xs text-slate-600">{company.reasons.map(reason => <li key={reason.text}>{reason.routes} UTILTS-rutter: {reason.text}</li>)}</ul>
            ) : null}
            {company.closed + company.quarantined > 0 ? (
              <form action={openCompanyProductionRoutesAction} className="mt-3">
                <input type="hidden" name="companyId" value={company.companyId} />
                <button className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100">Pröva och öppna bolagets rutter</button>
              </form>
            ) : null}
            {company.withoutCertificate.length > 0 ? (
              <details className="mt-3">
                <summary className="cursor-pointer text-xs font-medium text-slate-900">Motparter utan giltigt certifikat</summary>
                <ul className="mt-2 grid gap-1 text-xs text-slate-600">
                  {company.withoutCertificate.map(entry => (
                    <li key={`${entry.receiverEdielId}-${entry.reason}`}>{entry.receiverName ? `${entry.receiverName} (${entry.receiverEdielId})` : entry.receiverEdielId} · {entry.families.join(' och ')} · {entry.reason}</li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  )
}
