import { supabaseService } from '@/lib/supabase/service'
import { approveRouteProfileProductionAction, confirmBlankSubaddressAction } from './actions'

type SwitchRoute = {
  company_id: string
  company_name: string
  grid_owner_name: string
  platform_actor_route_id: string
  route_profile_id: string
  blank_subaddress_unconfirmed: boolean
  blockers: Array<{ message?: string }>
}

/** The company's routes for supplier switches (Z03) in production that are not approved yet. */
export async function SwitchRoutesSection() {
  const { data, error } = await supabaseService.rpc('gridex_switch_routes_awaiting_approval_v1')
  if (error) return <p role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">Vägarna för leverantörsbyte kunde inte läsas. Ladda om sidan.</p>
  const rows = (data ?? []) as SwitchRoute[]
  if (rows.length === 0) return null
  return (
    <section aria-labelledby="bytesvagar" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 id="bytesvagar" className="text-base font-semibold text-slate-950">Vägar för leverantörsbyte som väntar på godkännande</h2>
      <p className="mt-1 text-sm text-slate-600">Ett byte (Z03) skickas i skarp drift först när vägen till nätägaren är godkänd här. Kontrollen läser mottagare, certifikat och lås på nytt varje gång.</p>
      <ul className="mt-4 grid gap-3">
        {rows.map((row) => (
          <li key={row.route_profile_id} className="rounded-xl border border-slate-200 p-3 text-sm">
            <p className="font-medium text-slate-950">{row.company_name} · {row.grid_owner_name}</p>
            {row.blockers.length > 0 ? (
              <ul className="mt-1 list-disc pl-5 text-xs text-slate-700">{row.blockers.map((blocker, index) => <li key={index}>{blocker.message}</li>)}</ul>
            ) : null}
            {row.blank_subaddress_unconfirmed ? (
              <form action={confirmBlankSubaddressAction} className="mt-3 grid gap-2 md:grid-cols-3">
                <input type="hidden" name="platformActorRouteId" value={row.platform_actor_route_id} />
                <label className="text-xs font-medium text-slate-700">Källa
                  <input name="sourceReference" required minLength={3} placeholder="Edielportalen, datum" className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                </label>
                <label className="text-xs font-medium text-slate-700">Vad du kontrollerade
                  <input name="reason" required minLength={5} className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                </label>
                <button className="self-end rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-900 hover:bg-slate-50">Bekräfta att nätägaren saknar underadress</button>
              </form>
            ) : null}
            <form action={approveRouteProfileProductionAction} className="mt-3">
              <input type="hidden" name="routeProfileId" value={row.route_profile_id} />
              <button className="rounded-lg bg-slate-950 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800">Kontrollera och godkänn vägen</button>
            </form>
          </li>
        ))}
      </ul>
    </section>
  )
}
