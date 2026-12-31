import { operationTypeLabel } from '@/lib/operations/actionableStatus'
import CustomerName from '@/components/admin/CustomerName'
import Link from 'next/link'
import { updateOutboundRequestStatusAction } from '@/app/admin/cis/actions'
import {
 assignRouteToUnresolvedOutboundAction,
 rerunUnresolvedRouteResolutionAction,
} from './actions'
import type {
 CommunicationRouteRow,
 GridOwnerDataRequestRow,
 OutboundRequestRow,
} from '@/lib/cis/types'
import type {
 CustomerSiteRow,
 MeteringPointRow,
} from '@/lib/masterdata/types'
import type { SupplierSwitchRequestRow } from '@/lib/operations/types'
import {
 buildResolutionSummary,
 formatDateTime,
 getPrimaryLink,
 meteringPointLabel,
 siteLabel,
 tone,
} from './helpers'
import { formatStatusLabel } from '@/lib/ui/format'

export default function UnresolvedRequestsList({
 requests,
 routes,
 switchRequests,
 dataRequests,
 sites,
 meteringPoints,
 showTechnicalDetails = false,
}: {
 showTechnicalDetails?: boolean
 requests: OutboundRequestRow[]
 routes: CommunicationRouteRow[]
 switchRequests: SupplierSwitchRequestRow[]
 dataRequests: GridOwnerDataRequestRow[]
 sites: CustomerSiteRow[]
 meteringPoints: MeteringPointRow[]
}) {
 if (!showTechnicalDetails) {
   return <section className="space-y-3" aria-label="Utskick som behöver åtgärdas">
     {requests.length === 0 ? <p className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600">Inga utskick behöver åtgärdas.</p> : null}
     {requests.map((request) => {
       const site = sites.find((item) => item.id === request.site_id)
       const primaryLink = getPrimaryLink({ request, switchRequests, dataRequests })
       return <article key={request.id} className="rounded-2xl border border-slate-200 bg-white p-4">
         <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-semibold text-slate-950">{operationTypeLabel(request.request_type, 'Utskick')}</h2><span className="text-sm font-medium text-amber-900">Behöver åtgärdas</span></div>
         <p className="mt-2 text-sm text-slate-700"><CustomerName id={request.customer_id} /></p>
         <p className="mt-1 text-sm text-slate-600">{site?.site_name ?? site?.facility_id ?? 'Anläggningsuppgifter saknas'} · {formatDateTime(request.created_at)}</p>
         <p className="mt-2 text-sm text-slate-700">{!request.grid_owner_id ? 'Kontrollera att rätt nätägare är vald på kundkortet.' : 'Utskicket saknar en aktiv anslutning. Kontakta support för att få anslutningen kontrollerad.'}</p>
         <a href={primaryLink.href} className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-emerald-800 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">{primaryLink.href.includes('/operations/') ? 'Öppna ärende' : 'Öppna kundkort'}</a>
       </article>
     })}
   </section>
 }
 return (
 <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm ">
 <div className="border-b border-slate-200 px-6 py-5 ">
 <h2 className="text-lg font-semibold text-slate-950 ">
 Utskick som har fastnat
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 Här ser du varför utskicket har fastnat och vad du ska göra.
 </p>
 </div>

 <div className="space-y-4 p-6">
 {requests.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-10 text-center text-sm text-slate-700 ">
 Inga utskick har fastnat.
 </div>
 ) : (
 requests.map((request) => {
 const summary = buildResolutionSummary({ request, routes })
 const primaryLink = getPrimaryLink({
 request,
 switchRequests,
 dataRequests,
 })
 const relatedDataRequest =
 request.source_type === 'grid_owner_data_request' && request.source_id
 ? dataRequests.find((row) => row.id === request.source_id) ?? null
 : null
 const relatedSwitchRequest =
 request.source_type === 'supplier_switch_request' && request.source_id
 ? switchRequests.find((row) => row.id === request.source_id) ?? null
 : null

 return (
 <article
 key={request.id}
 className="rounded-3xl border border-slate-200 p-5 "
 >
 <div className="flex flex-wrap items-center gap-2">
 <span className={`rounded-full px-3 py-1 text-xs font-semibold ${tone('unresolved')}`}>
 Har fastnat
 </span>
 <span className={`rounded-full px-3 py-1 text-xs font-semibold ${tone(request.status)}`}>
 {formatStatusLabel(request.status)}
 </span>
 <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 ">
 {request.request_type}
 </span>
 <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 ">
 {request.source_type ?? 'manual'}
 </span>
 </div>

 <div className="mt-4 grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
 <div className="space-y-4">
 <div>
 <h3 className="text-base font-semibold text-slate-950 ">
 Utskick {request.id}
 </h3>
 <p className="mt-1 text-sm text-slate-700 ">
 Skapad {formatDateTime(request.created_at)} · Senast uppdaterad {formatDateTime(request.updated_at)}
 </p>
 </div>

 <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Kund</div>
 <div className="mt-1 font-medium text-slate-900 ">
 <CustomerName id={request.customer_id} />
 </div>
 </div>
 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Anläggning</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {siteLabel(request.site_id, sites)}
 </div>
 </div>
 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Mätpunkt</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {meteringPointLabel(request.metering_point_id, meteringPoints)}
 </div>
 </div>
 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Nätägare</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {request.grid_owner_id ?? 'saknas'}
 </div>
 </div>
 </div>

 <div className="grid gap-3 md:grid-cols-2">
 <div className="rounded-2xl border border-slate-200 p-4 ">
 <div className="text-sm font-semibold text-slate-900 ">
 Varför fastnar den?
 </div>
 <div className="mt-2 text-sm font-medium text-slate-900 ">
 {summary.reasonTitle}
 </div>
 <p className="mt-2 text-sm text-slate-700 ">
 {summary.reasonText}
 </p>
 <p className="mt-2 text-sm text-slate-700 ">
 {summary.recommendation}
 </p>
 </div>

 <div className="rounded-2xl border border-slate-200 p-4 ">
 <div className="text-sm font-semibold text-slate-900 ">
 Kopplingar
 </div>
 <div className="mt-2 space-y-1 text-sm text-slate-700 ">
 <div>
 Egen koppling:{' '}
 <span className="font-medium">
 {summary.scopedActiveRoute?.route_name ?? 'ingen'}
 </span>
 </div>
 <div>
 Gemensam koppling:{' '}
 <span className="font-medium">
 {summary.globalActiveRoute?.route_name ?? 'ingen'}
 </span>
 </div>
 <div>
 Avstängda kopplingar:{' '}
 <span className="font-medium">
 {summary.inactiveRouteMatches.length}
 </span>
 </div>
 <div>
 Kopplingar totalt:{' '}
 <span className="font-medium">{summary.routeMatches.length}</span>
 </div>
 <div>
 Kopplingar att välja:{' '}
 <span className="font-medium">
 {summary.assignableRoutes.length}
 </span>
 </div>
 </div>
 </div>
 </div>

 <div className="rounded-2xl border border-slate-200 p-4 ">
 <div className="text-sm font-semibold text-slate-900 ">
 Källa
 </div>
 <div className="mt-2 space-y-2 text-sm text-slate-700 ">
 <div>
 Källa:{' '}
 <span className="font-medium">
 {request.source_type ?? 'manual'}
 </span>
 </div>
 <div>
 Källans id:{' '}
 <span className="font-medium">
 {request.source_id ?? '—'}
 </span>
 </div>
 <div>
 Period:{' '}
 <span className="font-medium">
 {request.period_start ?? '—'} → {request.period_end ?? '—'}
 </span>
 </div>
 <div>
 Körningsnyckel:{' '}
 <span className="font-medium">
 {request.dispatch_batch_key ?? '—'}
 </span>
 </div>
 {relatedSwitchRequest ? (
 <div>
 Bytets status:{' '}
 <span className="font-medium">
 {formatStatusLabel(relatedSwitchRequest.status)}
 </span>
 </div>
 ) : null}
 {relatedDataRequest ? (
 <div>
 Begärans status:{' '}
 <span className="font-medium">
 {formatStatusLabel(relatedDataRequest.status)}
 </span>
 </div>
 ) : null}
 </div>
 </div>

 <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 ">
 <div className="text-sm font-semibold text-slate-900 ">
 Välj koppling
 </div>
 <p className="mt-2 text-sm text-slate-700 ">
 Vet du vilken koppling som ska användas kan du välja den här.
 </p>

 {summary.assignableRoutes.length === 0 ? (
 <div className="mt-3 rounded-2xl border border-dashed border-slate-300 px-4 py-4 text-sm text-slate-700 ">
 Det finns ingen koppling att välja ännu.
 </div>
 ) : (
 <form
 action={assignRouteToUnresolvedOutboundAction}
 className="mt-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]"
 >
 <input type="hidden" name="outbound_request_id" value={request.id} />
 <input type="hidden" name="customer_id" value={request.customer_id} />

 <select aria-label="Mottagare"
 name="communication_route_id"
 required
 defaultValue=""
 className="h-11 rounded-2xl border border-slate-300 bg-white px-3 text-sm text-slate-900 "
 >
 <option value="" disabled>
 Välj koppling
 </option>
 {summary.assignableRoutes.map((route) => (
 <option key={route.id} value={route.id}>
 {route.route_name} • {route.route_type} •{' '}
 {route.grid_owner_id ?? 'gemensam'}
 </option>
 ))}
 </select>

 <button className="rounded-2xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 ">
 Använd kopplingen
 </button>
 </form>
 )}
 </div>

 <div className="flex flex-wrap gap-3">
 <form action={rerunUnresolvedRouteResolutionAction}>
 <input type="hidden" name="outbound_request_id" value={request.id} />
 <input type="hidden" name="customer_id" value={request.customer_id} />
 <button className="rounded-2xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 ">
 Kontrollera kopplingen igen
 </button>
 </form>

 <Link
 href={primaryLink.href}
 className="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 "
 >
 {primaryLink.label}
 </Link>


 <form action={updateOutboundRequestStatusAction}>
 <input type="hidden" name="outbound_request_id" value={request.id} />
 <input type="hidden" name="customer_id" value={request.customer_id} />
 <input type="hidden" name="original_status" value={request.status} />
 <input type="hidden" name="status" value="cancelled" />
 <input
 type="hidden"
 name="response_payload_note"
 value="Manuellt avbruten från unresolved-sidan."
 />
 <button className="rounded-2xl border border-red-300 px-4 py-2 text-sm font-semibold text-red-700 ">
 Avbryt utskicket
 </button>
 </form>
 </div>
 </div>

 <div className="space-y-4">
 <div className="rounded-2xl border border-slate-200 p-4 ">
 <div className="text-sm font-semibold text-slate-900 ">
 Vilken sida ska du öppna?
 </div>
 <div className="mt-3 space-y-3 text-sm text-slate-700 ">
 <div>
 <div className="font-medium text-slate-900 ">
 1. {primaryLink.label}
 </div>
 <p className="mt-1">
 Öppna den sida som bäst representerar ärendet som utskicket hör till.
 </p>
 </div>
 <div>
 <div className="font-medium text-slate-900 ">
 2. Kopplingar
 </div>
 <p className="mt-1">
 Gå hit om kopplingen saknas eller är avstängd.
 </p>
 </div>
 <div>
 <div className="font-medium text-slate-900 ">
 3. Utskickskön
 </div>
 <p className="mt-1">
 När kopplingen är vald följer du utskicket här.
 </p>
 </div>
 </div>
 </div>

 <div className="rounded-2xl border border-slate-200 p-4 ">
 <div className="text-sm font-semibold text-slate-900 ">
 Kopplingar som passar
 </div>
 <div className="mt-3 space-y-3">
 {summary.routeMatches.length === 0 ? (
 <div className="rounded-2xl bg-red-50 px-3 py-3 text-sm text-red-700 ">
 Det finns ingen koppling för den här sortens utskick.
 </div>
 ) : (
 summary.routeMatches.slice(0, 8).map((route) => {
 const isDirectMatch =
 route.is_active &&
 (route.grid_owner_id === request.grid_owner_id ||
 route.grid_owner_id === null)

 return (
 <div
 key={route.id}
 className="rounded-2xl border border-slate-200 p-3 text-sm "
 >
 <div className="flex flex-wrap items-center gap-2">
 <span
 className={`rounded-full px-3 py-1 text-xs font-semibold ${tone(
 route.is_active ? 'active' : 'inactive'
 )}`}
 >
 {route.is_active ? 'påslagen' : 'avstängd'}
 </span>
 <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 ">
 {route.route_type}
 </span>
 {isDirectMatch ? (
 <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-700 ">
 valbar nu
 </span>
 ) : null}
 </div>
 <div className="mt-2 font-medium text-slate-900 ">
 {route.route_name}
 </div>
 <div className="mt-1 text-slate-700 ">
 Grid owner: {route.grid_owner_id ?? 'gemensam'} · Target:{' '}
 {route.target_system}
 </div>
 </div>
 )
 })
 )}
 </div>
 </div>
 </div>
 </div>
 </article>
 )
 })
 )}
 </div>
 </section>
 )
}