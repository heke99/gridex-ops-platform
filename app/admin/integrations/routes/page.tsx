import { tenantReadCompanyId } from '@/lib/tenant/adminScope'
import { redirect } from 'next/navigation'
import AdminHeader from '@/components/admin/AdminHeader'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { isPlatformAdminContext, requirePlatformAdminAccess } from '@/lib/admin/guards'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import { listCommunicationRoutes } from '@/lib/cis/db'
import { listGridOwners } from '@/lib/masterdata/db'
import { saveCommunicationRouteAction } from '@/app/admin/cis/actions'

export const dynamic = 'force-dynamic'

type PageProps = {
 searchParams: Promise<{
 scope?: string
 q?: string
 }>
}

export default async function CommunicationRoutesPage({
 searchParams,
}: PageProps) {
 const access = await requirePlatformAdminAccess()
 const isPlatformAdmin = isPlatformAdminContext(access)
 const companyScope = await getOperationalCompanyScope(access.userId)
 if (!isPlatformAdmin && !companyScope.companyId) {
  redirect('/admin/company-settings')
 }

 const params = await searchParams
 const scope = (params.scope ?? 'all').trim()
 const query = (params.q ?? '').trim()

 const supabase = await createSupabaseServerClient()
 const {
 data: { user },
 } = await supabase.auth.getUser()

 const [routes, gridOwners] = await Promise.all([
 listCommunicationRoutes({
 routeScope: scope,
 query,
 companyId: tenantReadCompanyId(isPlatformAdmin, companyScope.companyId),
 }),
 listGridOwners(supabase, { companyId: companyScope.companyId }),
 ])

 return (
 <div className="min-h-screen">
 <AdminHeader
 title="Kommunikationsrutter"
 subtitle="Plattformen styr vart uppgifter om byten, mätvärden och fakturaunderlag skickas. Bolaget ser driftstatus."
 userEmail={user?.email ?? null}
 />

 <div className="space-y-6 p-8">
 <section className="grid gap-6 xl:grid-cols-[420px_minmax(0,1fr)]">
 <form
 action={saveCommunicationRouteAction}
 className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm "
 >
 <h2 className="text-lg font-semibold text-slate-950 ">
 Ny / uppdatera meddelandeväg
 </h2>

 <div className="mt-5 grid gap-4">
 <input name="id" type="hidden" />
 {!isPlatformAdmin && companyScope.companyId ? (
 <input name="company_id" type="hidden" value={companyScope.companyId} />
 ) : null}

 <input aria-label="Routens namn"
 name="route_name"
 placeholder="Routens namn"
 className="h-11 rounded-2xl border border-slate-300 px-4 text-sm "
 required
 />

 <select aria-label="Typ av underlag"
 name="route_scope"
 defaultValue="meter_values"
 className="h-11 rounded-2xl border border-slate-300 px-4 text-sm "
 >
 <option value="supplier_switch">Leverantörsbyte</option>
 <option value="customer_masterdata">Kund- och anläggningskontroll / Z01</option>
 <option value="meter_values">Mätvärden</option>
 <option value="billing_underlay">Faktureringsunderlag</option>
 </select>

 <select aria-label="Leveranssätt"
 name="route_type"
 defaultValue="partner_api"
 className="h-11 rounded-2xl border border-slate-300 px-4 text-sm "
 >
 <option value="partner_api">Partneranslutning</option>
 <option value="ediel_partner">Ediel partner</option>
 <option value="file_export">File export</option>
 <option value="email_manual">Email manual</option>
 </select>

 <select aria-label="Nätägare"
 name="grid_owner_id"
 defaultValue=""
 className="h-11 rounded-2xl border border-slate-300 px-4 text-sm "
 >
 <option value="">Gemensam meddelandeväg</option>
 {gridOwners.filter((owner) => owner.is_active).map((owner) => (
 <option key={owner.id} value={owner.id}>
 {owner.name}
 </option>
 ))}
 </select>

 <input aria-label="Mottagande system"
 name="target_system"
 placeholder="Mottagande system"
 className="h-11 rounded-2xl border border-slate-300 px-4 text-sm "
 defaultValue="partner_system"
 />

 <input aria-label="Endpoint eller sökväg"
 name="endpoint"
 placeholder="Endpoint eller sökväg"
 className="h-11 rounded-2xl border border-slate-300 px-4 text-sm "
 />

 <input aria-label="Mottagande e-post"
 name="target_email"
 placeholder="Mottagande e-post"
 className="h-11 rounded-2xl border border-slate-300 px-4 text-sm "
 />

 <input aria-label="Meddelandets version"
 name="supported_payload_version"
 placeholder="Meddelandets version"
 className="h-11 rounded-2xl border border-slate-300 px-4 text-sm "
 />

 <textarea aria-label="Notering"
 name="notes"
 rows={4}
 placeholder="Notering"
 className="rounded-2xl border border-slate-300 px-4 py-3 text-sm "
 />

 <label className="inline-flex items-center gap-2 text-sm text-slate-700 ">
 <input
 type="checkbox"
 name="is_aktiv"
 value="true"
 defaultChecked
 className="h-4 w-4"
 />
 Aktiv meddelandeväg
 </label>
 </div>

 <div className="mt-6">
 <button className="w-full rounded-2xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white ">
 Spara meddelandeväg
 </button>
 </div>
 </form>

 <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm ">
 <div className="border-b border-slate-200 px-6 py-5 ">
 <h2 className="text-lg font-semibold text-slate-950 ">
 Meddelandevägar
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 {routes.length} träffar.
 </p>
 </div>

 <div className="space-y-3 p-6">
 {routes.length === 0 ? (
 <div className="rounded-2xl border border-dashed px-4 py-8 text-center text-sm text-slate-700 ">
 Inga meddelandevägar ännu.
 </div>
 ) : (
 routes.map((route) => (
 <div
 key={route.id}
 className="rounded-2xl border p-4 "
 >
 <div className="flex flex-wrap items-center gap-2">
 <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 ">
 {route.route_scope}
 </span>
 <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 ">
 {route.route_type}
 </span>
 <span className="text-xs text-slate-700 ">
 {route.is_active ? 'aktiv' : 'inaktiv'}
 </span>
 </div>

 <div className="mt-3 grid gap-2 text-sm text-slate-700 ">
 <div>
 Namn:{' '}
 <span className="font-medium">{route.route_name}</span>
 </div>
 <div>
 Mottagande system:{' '}
 <span className="font-medium">{route.target_system}</span>
 </div>
 <div>
 Nätägare:{' '}
 <span className="font-medium">
 {route.grid_owner_id ?? 'global standard'}
 </span>
 </div>
 <div>
 Endpoint:{' '}
 <span className="font-medium">{route.endpoint ?? '—'}</span>
 </div>
 <div>
 Email:{' '}
 <span className="font-medium">
 {route.target_email ?? '—'}
 </span>
 </div>
 </div>
 </div>
 ))
 )}
 </div>
 </div>
 </section>
 </div>
 </div>
 )
}