import PrepareSwitchOutboundForm from '@/components/admin/customers/PrepareSwitchOutboundForm'
import CustomerName from '@/components/admin/CustomerName'
import AdminHeader from '@/components/admin/AdminHeader'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { canPresentAdminAction } from '@/lib/admin/actionPresentation'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import {
 bulkQueueReadySupplierSwitchesAction,
} from '@/app/admin/cis/actions'
import { listAllSupplierSwitchRequests } from '@/lib/operations/db'
import type { CustomerSiteRow } from '@/lib/masterdata/types'
import { listMeteringPointsBySiteIds } from '@/lib/masterdata/db'
import { evaluateSwitchList, listSwitchOutboundRequests } from '@/lib/operations/switchRequestList'
import { readWritableSwitchCompanyIds } from '@/lib/operations/switchCompanyWriteScope'
import { switchNoticeLabel } from "@/lib/operations/switchNotice"
import { InvalidReadModelResponseError } from '@/lib/read-models/readResult'
import { formatStatusLabel } from '@/lib/ui/format'

export const dynamic = 'force-dynamic'

async function bulkQueueReadySupplierSwitchesFormAction(
 _: FormData
): Promise<void> {
 'use server'
 await bulkQueueReadySupplierSwitchesAction()
}

export default async function ReadySwitchesPage() {
 const context = await requireAdminPageKeyAccess('outbound.ready_switches')
 // Both queue actions require switching.write; read-only roles only see the preview.
 const canQueue = await canPresentAdminAction(['switching.write'])
 const tenantScope = await resolveAdminTenantReadScope(context)
 const companyId = tenantScope.companyId

 const supabase = await createSupabaseServerClient()
 const requests = await listAllSupplierSwitchRequests(supabase, {
   status: 'all', requestType: 'all', query: '', companyId,
 })
 const readyRequests = requests.filter(row => ['queued', 'submitted', 'accepted'].includes(row.status))
 const siteIds = [...new Set(readyRequests.map(request => request.site_id))]
 const [sites, meteringPoints, outboundRequests, writable] = await Promise.all([
   (async (): Promise<CustomerSiteRow[]> => {
     if (!siteIds.length) return []
     let query = supabase.from('customer_sites')
       .select('id,company_id,customer_id,site_name,grid_owner_id,grid_area_code,price_area_code,current_supplier_name,current_supplier_unknown,move_in_date', { count: 'exact' })
       .in('id', siteIds).limit(siteIds.length)
     if (companyId) query = query.eq('company_id', companyId)
     const { data, error, count } = await query
     if (error) throw error
     if (!Array.isArray(data) || count !== data.length) throw new InvalidReadModelResponseError()
     return data as CustomerSiteRow[]
   })(),
   listMeteringPointsBySiteIds(supabase, siteIds, { companyId }),
   listSwitchOutboundRequests(supabase, companyId, readyRequests),
   canQueue ? readWritableSwitchCompanyIds(supabase, readyRequests.map(request => request.company_id)) : new Set<string>(),
 ])
 const rows = await evaluateSwitchList(supabase, {
   companyId, requests: readyRequests, sites, meteringPoints, outboundRequests, now: new Date(),
 })
 const messageCount = rows.filter(row => row.preparation.hasMessage).length
 const queueCount = rows.filter(row => row.preparation.queuedOnly).length

 return (
 <div className="min-h-screen">
 <AdminHeader
 title="Byten som är redo att skickas"
 subtitle="Lägg flera leverantörsbyten i kö på en gång när de är klara att skickas. Du kan också lägga ett i taget."
 userEmail={context.email}
 />

 <div className="space-y-6 p-8">
 <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="grid gap-4 md:grid-cols-3">
 <div className="rounded-2xl bg-slate-50 px-4 py-4 ">
 <div className="text-sm text-slate-700 ">
 Pågående leverantörsbyten
 </div>
 <div className="mt-2 text-2xl font-semibold text-slate-950 ">
 {readyRequests.length}
 </div>
 </div>

 <div className="rounded-2xl bg-emerald-50 px-4 py-4 ">
 <div className="text-sm text-emerald-700 ">
 Meddelande skapat
 </div>
 <div className="mt-2 text-2xl font-semibold text-emerald-900 ">
 {messageCount}
 </div>
 </div>

 <div className="rounded-2xl bg-amber-50 px-4 py-4 ">
 <div className="text-sm text-amber-700 ">
 Köad begäran utan meddelande
 </div>
 <div className="mt-2 text-2xl font-semibold text-amber-900 ">
 {queueCount}
 </div>
 </div>
 </div>

 {canQueue ? (
 <form action={bulkQueueReadySupplierSwitchesFormAction} className="mt-6">
 <button className="rounded-2xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white ">
 Köa alla klara leverantörsbyten
 </button>
 </form>
 ) : null}
 </section>

 <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm ">
 <div className="border-b border-slate-200 px-6 py-5 ">
 <h2 className="text-lg font-semibold text-slate-950 ">
 Förhandsvisning
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 Leverantörsbyten som kan skickas vidare.
 </p>
 </div>

 <div className="overflow-x-auto">
 <table className="min-w-full text-sm">
 <thead className="bg-slate-50 ">
 <tr className="border-b border-slate-200 text-left ">
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Status
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Kund
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Site
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Mätpunkt
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Startdatum
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Utskick
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Manuell
 </th>
 </tr>
 </thead>
 <tbody>
 {readyRequests.length === 0 ? (
 <tr>
 <td
 colSpan={7}
 className="px-6 py-10 text-center text-sm text-slate-700 "
 >
 Inga redo-för-byte just nu.
 </td>
 </tr>
 ) : (
 rows.map(({ request, readiness, outbound, preparation, recalculatedDate }) => {
 const canPrepare = canQueue && writable.has(request.company_id ?? '') && readiness?.isReady && preparation.initial

 return (
 <tr
 key={request.id}
 className="border-b border-slate-100 "
 >
 <td className="px-6 py-4 text-slate-700 ">
 {formatStatusLabel(request.status)}
 </td>
 <td className="px-6 py-4 text-slate-700 ">
 <CustomerName id={request.customer_id} />
 </td>
 <td className="px-6 py-4 text-slate-700 ">
 {request.site_id}
 </td>
 <td className="px-6 py-4 text-slate-700 ">
 {request.metering_point_id}
 </td>
 <td className="px-6 py-4 text-slate-700 ">
 {request.requested_start_date ?? '—'}
 {recalculatedDate ? <p>Tidigaste start i dag {recalculatedDate}</p> : null}
 </td>
 <td className="px-6 py-4 text-slate-700 ">
 {preparation.hasMessage ? 'Meddelande skapat'
   : preparation.queuedOnly ? 'Begäran köad, meddelande saknas'
   : outbound ? formatStatusLabel(outbound.status) : 'Saknas'}
 </td>
 <td className="px-6 py-4 text-slate-700 ">
 {canPrepare ? (
 <PrepareSwitchOutboundForm requestId={request.id} initial label={switchNoticeLabel(request.request_type)} className="rounded-2xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50" />
 ) : preparation.hasMessage ? (
 <span className="text-xs text-emerald-700">Förberett</span>
 ) : preparation.normal ? (
 <span className="text-xs text-slate-600">{request.paused_at || request.lifecycle_blocked
   ? 'Pausat' : readiness && !readiness.isReady && request.status === 'queued'
   ? readiness.issues.map(issue => issue.title).join(', ') : 'Se leveransärendet'}</span>
 ) : outbound ? (
 <span className="text-xs text-slate-600">{formatStatusLabel(outbound.status)}</span>
 ) : !canQueue ? (
 <span className="text-xs text-slate-600">Inte köad</span>
 ) : (
 <PrepareSwitchOutboundForm requestId={request.id} label="Köa manuellt" className="rounded-2xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50" />
 )}
 </td>
 </tr>
 )
 })
 )}
 </tbody>
 </table>
 </div>
 </section>
 </div>
 </div>
 )
}