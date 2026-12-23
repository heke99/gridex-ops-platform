import { supabaseService } from '@/lib/supabase/service'
import { approveRouteProfileProductionAction } from './actions'

type ClosedRoute = {
  id: string; company_id: string | null; message_family: string | null; message_code: string | null
  receiver_ediel_id: string | null; updated_at: string | null; metadata: unknown
}

const LIMIT = 200

function reasons(metadata: unknown): string[] {
  const blockers = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>).production_readiness_blockers : null
  const messages = !Array.isArray(blockers) ? [] : blockers.flatMap(blocker => blocker && typeof blocker === 'object' && typeof blocker.message === 'string' ? [blocker.message as string] : [])
  return messages.length ? messages : ['Ingen orsak sparad.']
}

/** TR.11: production routes in use that are closed. The page itself requires a platform admin. */
export async function ClosedRoutes() {
  const { data, error } = await supabaseService.from('ediel_route_profiles')
    .select('id,company_id,message_family,message_code,receiver_ediel_id,updated_at,metadata')
    .eq('environment', 'production').or('is_enabled.is.null,is_enabled.eq.true').or('is_active.is.null,is_active.eq.true')
    .or('production_mode.eq.disabled,is_production_ready.eq.false')
    .order('updated_at', { ascending: false }).order('id').limit(LIMIT)
  const routes = (data ?? []) as ClosedRoute[]
  const companyIds = [...new Set(routes.flatMap(route => route.company_id ? [route.company_id] : []))]
  const companies = companyIds.length ? await supabaseService.from('companies').select('id,name').in('id', companyIds) : null
  const names = new Map((companies?.data ?? []).map(company => [company.id, company.name]))
  if (!error && !routes.length) return null
  return (
    <section className="rounded-2xl border border-red-200 bg-red-50 p-4 shadow-sm">
      <h2 className="text-base font-semibold text-red-950">Stängda produktionsrutter</h2>
      <p className="mt-1 text-sm text-red-900">
        {error ? 'De stängda rutterna kunde inte läsas.' : 'Rätta orsaken först. Alla krav prövas igen när rutten godkänns.'}
        {routes.length === LIMIT ? ` De ${LIMIT} senast ändrade visas.` : ''}
      </p>
      <div className="mt-4 grid gap-3">
        {routes.map(route => (
          <div key={route.id} className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
            <div className="font-medium text-slate-950">
              {(route.company_id && names.get(route.company_id)) || `Bolag ${route.company_id ?? 'saknas'}`} · {route.message_family ?? '—'}/{route.message_code ?? '—'} · mottagare {route.receiver_ediel_id ?? '—'}
            </div>
            <ul className="mt-1 text-xs text-slate-600">{reasons(route.metadata).map(reason => <li key={reason}>{reason}</li>)}</ul>
            <form action={approveRouteProfileProductionAction} className="mt-3">
              <input type="hidden" name="routeProfileId" value={route.id} />
              <button className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100">Godkänn rutten</button>
            </form>
          </div>
        ))}
      </div>
    </section>
  )
}
