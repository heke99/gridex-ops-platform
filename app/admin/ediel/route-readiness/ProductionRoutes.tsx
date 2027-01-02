import { adminProblem } from '@/lib/admin/adminProblem'
import type { CompanyProductionRoutes } from '@/lib/ediel/productionRouteOverview'
import { openCompanyProductionRoutesAction } from './actions'

/** TR.11, TR.12: closed production routes and receivers without a usable certificate, per company. The page reads them
 * after its platform admin check. */
export function ProductionRoutes({ companies }: { companies: CompanyProductionRoutes[] | null }) {
  if (companies?.length === 0) return null
  return (
    <section id="produktionsrutter" className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm">
      <h2 className="text-base font-semibold text-slate-950">Sändningsvägar i drift per bolag</h2>
      <p className="mt-1 text-sm text-slate-700">
        {companies ? 'Varje sändningsväg prövas för sig. En öppen sändningsväg räcker inte för att sätta bolaget i drift. Kontrollera aktörstesten och godkännandet på bolagets driftsida. Sändningsvägar för kvittenser som saknas skapas ur registret. Kvittenser använder TLS utan kryptering av innehållet. Inget meddelande skickas vid kontrollen.' : adminProblem('GX-EDIEL-D107', 'Sändningsvägarna kunde inte läsas.')}
      </p>
      <div className="mt-4 grid gap-3">
        {companies?.map(company => (
          <div key={company.companyId} className="rounded-xl border border-slate-200 p-3 text-sm">
            <div className="font-medium text-slate-950">{company.name ?? `Bolag ${company.companyId}`}</div>
            <div className="mt-1 text-xs text-slate-600">
              {company.closed} stängda sändningsvägar · {company.quarantined} {company.quarantined === 1 ? 'avstängd anslutning' : 'avstängda anslutningar'} för mätvärden · {company.withoutCertificate.length} motparter utan giltigt certifikat
            </div>
            <div className="mt-1 text-xs text-slate-600">Sändningsvägar för kvittenser: {company.replies.open} öppna · {company.replies.closed} stängda · {company.replies.missing} saknas</div>
            {company.testSystemMissing > 0 ? <div className="mt-1 text-xs text-slate-600">Svar till testsystemet 91100: sändningsväg saknas. Den behövs under bolagets aktörstest och bär bara kvittenser.</div> : null}
            {company.replies.reasons.length + company.replies.problems.length + company.replies.unclear.length > 0 ? (
              <ul className="mt-2 text-xs text-slate-600">
                {company.replies.problems.map(problem => <li key={problem}>Sändningsvägar för kvittenser kan inte skapas: {problem}</li>)}
                {company.replies.reasons.map(reason => <li key={reason.text}>{reason.routes} sändningsvägar för kvittenser: {reason.text}</li>)}
                {company.replies.unclear.length > 0 ? <li>Registret har oklar adress eller tillåter inte automatisk sändning för {company.replies.unclear.join(', ')}. Ingen sändningsväg för kvittenser skapas dit.</li> : null}
              </ul>
            ) : null}
            {company.reasons.length > 0 ? (
              <ul className="mt-2 text-xs text-slate-600">{company.reasons.map(reason => <li key={reason.text}>{reason.routes} {reason.routes === 1 ? 'anslutning' : 'anslutningar'} för mätvärden · {reason.text}</li>)}</ul>
            ) : null}
            {company.closed + company.quarantined + company.replies.closed + company.replies.missing + company.testSystemMissing > 0 ? (
              <form action={openCompanyProductionRoutesAction} className="mt-3">
                <input type="hidden" name="companyId" value={company.companyId} />
                <button className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100">Pröva och öppna bolagets sändningsvägar</button>
              </form>
            ) : null}
            {company.withoutCertificate.length > 0 ? (
              <details className="mt-3">
                <summary className="cursor-pointer text-xs font-medium text-slate-900">Motparter utan giltigt certifikat</summary>
                <ul className="mt-2 grid gap-1 text-xs text-slate-600">
                  {company.withoutCertificate.map(entry => (
                    <li key={`${entry.receiverEdielId}-${entry.reason}`}>{entry.receiverName ? `${entry.receiverName} (${entry.receiverEdielId})` : entry.receiverEdielId} · {entry.families.map(family => family === 'PRODAT' ? 'avtalsärenden' : family === 'UTILTS' ? 'mätvärden' : family).join(' och ')} · {entry.reason}</li>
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
