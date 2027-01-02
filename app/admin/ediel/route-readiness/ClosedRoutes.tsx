import { adminProblem } from '@/lib/admin/adminProblem'
import { approveRouteProfileProductionAction } from './actions'

export type ClosedRoute = {
  id: string; company_id: string | null; message_family: string | null; message_code: string | null
  receiver_ediel_id: string | null; updated_at: string | null; metadata: unknown
}

export const CLOSED_ROUTES_SHOWN = 200

function dynamicWizardRoute(route: ClosedRoute) {
  if (route.receiver_ediel_id || !route.metadata || typeof route.metadata !== 'object') return false
  const info = route.metadata as Record<string, unknown>
  return info.source === 'platform_go_live_route_wizard' && info.receiverResolutionOwner === 'system' && info.manualReceiverAllowed === false
}

function reasons(metadata: unknown): string[] {
  const blockers = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>).production_readiness_blockers : null
  const messages = !Array.isArray(blockers) ? [] : blockers.flatMap(blocker => blocker && typeof blocker === 'object' && typeof blocker.message === 'string' ? [blocker.message as string] : [])
  return messages.length ? messages : ['Ingen orsak sparad.']
}

/** TR.11: production routes in use that are closed. The page reads them after its platform admin check. */
export function ClosedRoutes({ routes, names, unreadable }: { routes: ClosedRoute[]; names: ReadonlyMap<string, string | null>; unreadable: boolean }) {
  if (!unreadable && !routes.length) return null
  return (
    <section className="rounded-2xl border border-red-200 bg-red-50 p-4 shadow-sm">
      <h2 className="text-base font-semibold text-red-950">Stängda sändningsvägar i drift</h2>
      <p className="mt-1 text-sm text-red-900">
        {unreadable ? adminProblem('GX-EDIEL-D106', 'De stängda sändningsvägarna kunde inte läsas.') : 'Rätta orsaken först. Alla krav prövas igen när sändningsvägen godkänns.'}
        {routes.length === CLOSED_ROUTES_SHOWN ? ` De ${CLOSED_ROUTES_SHOWN} senast ändrade visas.` : ''}
      </p>
      <div className="mt-4 grid gap-3">
        {routes.map(route => (
          <div key={route.id} className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
            <div className="font-medium text-slate-950">
              {(route.company_id && names.get(route.company_id)) || `Bolag ${route.company_id ?? 'saknas'}`} · {route.message_family ?? '—'}/{route.message_code ?? '—'} · mottagare {route.receiver_ediel_id ?? '—'}
            </div>
            {dynamicWizardRoute(route) && (
              <p className="mt-1 text-sm text-slate-700">
                Det här är en mall från guiden för sändningsvägar. Systemet hämtar mottagaren från kundens nätägare.
                Kontrollera den operativa sändningsvägen för rätt nätägare och meddelande innan du godkänner den.
                Mallen ska vara stängd så länge den saknar mottagare.
              </p>
            )}
            <ul className="mt-1 text-xs text-slate-600">{reasons(route.metadata).map(reason => <li key={reason}>{reason}</li>)}</ul>
            <form action={approveRouteProfileProductionAction} className="mt-3">
              <input type="hidden" name="routeProfileId" value={route.id} />
              <button className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100">Godkänn sändningsvägen</button>
            </form>
          </div>
        ))}
      </div>
    </section>
  )
}
