import CustomerPointPicker, { type PickRequest } from "@/components/admin/CustomerPointPicker"
import { formatSwedishTime } from "@/lib/time/swedishTime"
import AdminDisclosurePanel from "@/components/admin/ui/AdminDisclosurePanel"
import AdminActionsMenu from "@/components/admin/ui/AdminActionsMenu"
// app/admin/metering/_components.tsx
import Link from 'next/link'
import type { GridOwnerDataRequestRow, MeteringValueRow } from '@/lib/cis/types'
import {
 ingestMeteringValueAction,
 updateGridOwnerDataRequestStatusAction,
} from '@/app/admin/cis/actions'
import { prepareUtiltsE73Action } from '@/app/admin/ediel/actions'
import { formatStatusLabel } from '@/lib/ui/format'
import { meteringTimeLabel } from '@/lib/admin/meteringTime'
import { METERING_REQUEST_ROW_LIMIT } from '@/lib/admin/meteringBusinessData'

function formatDateTime(value: string | null | undefined) {
 if (!value) return '—'
 const label = meteringTimeLabel(value)
 if (label === '—') return label
 return <time dateTime={value}>{label}</time>
}

function statusTone(status: string): string {
 if (['received', 'acknowledged', 'validated', 'exported'].includes(status)) {
 return 'bg-emerald-100 text-emerald-700'
 }
 if (['failed', 'cancelled'].includes(status)) {
 return 'bg-red-100 text-red-700'
 }
 if (status === 'sent') return 'bg-emerald-100 text-emerald-700'
 return 'bg-amber-100 text-amber-700'
}

function sourceTone(sourceSystem: string): string {
 const normalized = sourceSystem.toLowerCase()
 if (normalized.includes('ediel') || normalized.includes('utilts')) {
 return 'bg-emerald-100 text-emerald-700'
 }
 if (normalized.includes('manual')) return 'bg-slate-100 text-slate-700'
 return 'bg-emerald-100 text-emerald-700'
}

function shortId(value: string | null | undefined): string {
 if (!value) return '—'
 if (value.length <= 12) return value
 return `${value.slice(0, 8)}…${value.slice(-4)}`
}

function requestKindLabel(scope: string): string {
 if (scope === 'meter_values') return 'Mätvärden'
 if (scope === 'billing_underlay') return 'Billingunderlag'
 if (scope === 'customer_masterdata') return 'Masterdata'
 return scope
}

function isOpenRequest(request: GridOwnerDataRequestRow): boolean {
 return request.status === 'pending' || request.status === 'sent'
}

function isEdielValue(value: MeteringValueRow): boolean {
 const source = value.source_system.toLowerCase()
 return source.includes('ediel') || source.includes('utilts')
}

function isCorrectedValue(value: MeteringValueRow): boolean {
 const quality = String(value.quality_code ?? '').toLowerCase()
 return Boolean((value.revision_number ?? 1) > 1 || value.previous_value_id || quality.includes('correct') || quality.includes('korr') || quality.includes('rätt'))
}

export function MeteringFilterBar({ query }: { query: string }) {
 return (
 <section className="rounded-3xl border border-slate-200 bg-white p-4">
 <form className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
 <input
 name="q" aria-label="Sök mätvärden"
 defaultValue={query}
 placeholder="Sök kund, anläggning, mätpunkt, ärende-id, kvalitet eller källa"
 className="h-11 rounded-2xl border border-slate-300 px-4 text-sm outline-none focus:border-emerald-700"
 />
 <button className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white">
 Filtrera
 </button>
 </form>
 </section>
 )
}

export function MeteringOperationalSummary({
 requests,
 values,
}: {
 requests: GridOwnerDataRequestRow[]
 values: MeteringValueRow[]
}) {
 const openRequests = requests.filter(isOpenRequest)
 const sentRequests = requests.filter((request) => request.status === 'sent')
 const receivedRequests = requests.filter((request) => request.status === 'received')
 const failedRequests = requests.filter((request) => request.status === 'failed')
 const edielValues = values.filter(isEdielValue)
 const valuesWithSourceRequest = values.filter((value) => Boolean(value.source_request_id))
 const correctedValues = values.filter(isCorrectedValue)
 const missingTenantValues = values.filter((value) => !value.company_id)

 return (
 <section className="grid grid-cols-2 gap-2 lg:grid-cols-4 xl:grid-cols-8">
 <div className="rounded-3xl border border-amber-200 bg-amber-50 p-3">
 <div className="text-sm font-medium text-amber-700">Öppna requests</div>
 <div className="mt-1 text-2xl font-semibold text-slate-950">{openRequests.length}</div>
 </div>

 <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-3">
 <div className="text-sm font-medium text-emerald-700">Skickade begäranden</div>
 <div className="mt-1 text-2xl font-semibold text-slate-950">{sentRequests.length}</div>
 </div>

 <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-3">
 <div className="text-sm font-medium text-emerald-700">Mottagna</div>
 <div className="mt-1 text-2xl font-semibold text-slate-950">{receivedRequests.length}</div>
 </div>

 <div className="rounded-3xl border border-red-200 bg-red-50 p-3">
 <div className="text-sm font-medium text-red-700">Felade</div>
 <div className="mt-1 text-2xl font-semibold text-slate-950">{failedRequests.length}</div>
 </div>

 <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-3">
 <div className="text-sm font-medium text-emerald-700">Värden från nätägaren</div>
 <div className="mt-1 text-2xl font-semibold text-slate-950">{edielValues.length}</div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-3">
 <div className="text-sm font-medium text-slate-700">Kopplade värden</div>
 <div className="mt-1 text-2xl font-semibold text-slate-950">
 {valuesWithSourceRequest.length}
 </div>
 </div>

 <div className="rounded-3xl border border-amber-200 bg-amber-50 p-3">
 <div className="text-sm font-medium text-amber-900">Korrigerade värden</div>
 <div className="mt-1 text-2xl font-semibold text-slate-950">{correctedValues.length}</div>
 </div>

 <div className="rounded-3xl border border-red-200 bg-red-50 p-3">
 <div className="text-sm font-medium text-red-900">Bolag saknas</div>
 <div className="mt-1 text-2xl font-semibold text-slate-950">{missingTenantValues.length}</div>
 </div>
 </section>
 )
}

export function MeteringRequestsSection({
 requests,
 customerCardIds,
}: {
 requests: GridOwnerDataRequestRow[]
 customerCardIds: ReadonlySet<string>
}) {
 return (
 <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
 <div className="border-b border-slate-200 px-6 py-5">
 <div className="flex flex-wrap items-start justify-between gap-3">
 <div>
 <h2 className="text-lg font-semibold text-slate-950">Mätvärdesrequests</h2>
 <p className="mt-1 text-sm text-slate-700">
 {requests.length} träffar. Använd knappen för att begära saknade mätvärden från nätägaren.
 </p>
 </div>

 </div>
 </div>

 <div className="space-y-4 p-6">
 {requests.length === 0 ? (
 <div className="rounded-2xl border border-dashed px-4 py-8 text-center text-sm text-slate-700">
 Inga mätvärdesrequests hittades.
 </div>
 ) : (
 requests.slice(0, METERING_REQUEST_ROW_LIMIT).map((request) => (
 <div key={request.id} className="rounded-2xl border border-slate-200 p-4">
 <div className="flex flex-wrap items-center justify-between gap-3">
 <div className="flex flex-wrap items-center gap-2">
 <span className={`rounded-full px-3 py-1 text-xs font-semibold ${statusTone(request.status)}`}>
 {formatStatusLabel(request.status)}
 </span>
 <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
 {requestKindLabel(request.request_scope)}
 </span>
 {request.response_payload?.edielMessageId ? (
 <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-700">
 Inkommet via Ediel
 </span>
 ) : null}
 </div>

 <div className="flex flex-wrap gap-2">
 <Link
 href={`/admin/operations/grid-owner-requests/${request.id}`}
 className="inline-flex items-center rounded-2xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
 >
 Detailvy
 </Link>
 {customerCardIds.has(request.customer_id) ? (
 <AdminActionsMenu ariaLabel={`Fler länkar för mätvärdesbegäran ${request.id}`}>
 <Link
 href={`/admin/customers/${encodeURIComponent(request.customer_id)}`}
 className="inline-flex items-center rounded-2xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
 >
 Kundkort
 </Link>
 </AdminActionsMenu>
 ) : null}
 </div>
 </div>

 <p className="mt-3 break-words text-sm text-slate-700">Period: {formatDateTime(request.requested_period_start)} → {formatDateTime(request.requested_period_end)} · Mätpunkt: {shortId(request.metering_point_id)}</p>
 <details className="mt-2 text-sm text-slate-700"><summary className="cursor-pointer font-medium">Ärendedetaljer</summary><div className="mt-2 grid min-w-0 grid-cols-1 gap-2 break-words md:grid-cols-2">
 <div>Kund: <span className="font-medium">{shortId(request.customer_id)}</span></div>
 <div>Begäran: <span className="font-medium">{shortId(request.id)}</span></div>
 <div>Site: <span className="font-medium">{shortId(request.site_id)}</span></div>
 <div>Mätpunkt: <span className="font-medium">{shortId(request.metering_point_id)}</span></div>
 <div>Period: <span className="font-medium">{formatDateTime(request.requested_period_start)} → {formatDateTime(request.requested_period_end)}</span></div>
 <div>Extern ref: <span className="font-medium">{request.external_reference ?? '—'}</span></div>
 <div>Skickad: <span className="font-medium">{formatDateTime(request.sent_at)}</span></div>
 <div>Mottagen: <span className="font-medium">{formatDateTime(request.received_at)}</span></div>
 </div>

 </details>
 <div className="mt-3 grid min-w-0 grid-cols-1 items-start gap-2 lg:grid-cols-[auto_minmax(0,1fr)]">
 <form action={prepareUtiltsE73Action}>
 <input type="hidden" name="gridOwnerDataRequestId" value={request.id} />
 <button
 disabled={!isOpenRequest(request)}
 className="w-full rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
 >
 Begär mätvärden
 </button>
 </form>

 <AdminDisclosurePanel id={`metering-status-${request.id}`} title="Uppdatera status" className="min-w-0 rounded-xl border border-slate-200 p-3"> <form
 action={updateGridOwnerDataRequestStatusAction}
 className="mt-2 grid min-w-0 grid-cols-1 gap-2 lg:grid-cols-2 [&_input]:min-w-0 [&_input]:w-full [&_select]:min-w-0 [&_select]:w-full"
 >
 <input type="hidden" name="request_id" value={request.id} />
 <input type="hidden" name="customer_id" value={request.customer_id} />
 <input type="hidden" name="original_status" value={request.status} />
 <input type="hidden" name="original_external_reference" value={request.external_reference ?? ''} />
 <input type="hidden" name="original_response_payload_note" value="" />
 <select
 name="status" aria-label="Status"
 defaultValue={request.status}
 className="h-11 rounded-2xl border border-slate-300 px-3 text-sm"
 >
 <option value="pending">Pending</option>
 <option value="sent">Sent</option>
 <option value="received">Received</option>
 <option value="failed">Misslyckad</option>
 <option value="cancelled">Avbruten</option>
 </select>
 <input
 name="external_reference" aria-label="Extern referens"
 defaultValue={request.external_reference ?? ''}
 placeholder="Extern referens"
 className="h-11 rounded-2xl border border-slate-300 px-3 text-sm"
 />
 <input
 name="response_payload_note" aria-label="Svarsnotering"
 placeholder="Notering"
 className="h-11 rounded-2xl border border-slate-300 px-3 text-sm"
 />
 <button className="rounded-2xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
 Uppdatera
 </button>
 </form></AdminDisclosurePanel>
 </div>
 </div>
 ))
 )}
 </div>
 </div>
 )
}

function requestOption(request: GridOwnerDataRequestRow): PickRequest {
 const day = (value: string | null) => value ? formatSwedishTime(value, { dateStyle: 'short' }) : null
 const period = [day(request.requested_period_start), day(request.requested_period_end)].filter(Boolean).join(' till ')
 return {
 id: request.id, customerId: request.customer_id, siteId: request.site_id, meteringPointId: request.metering_point_id,
 label: [`Begärd ${day(request.requested_at)}`, period && `period ${period}`, formatStatusLabel(request.status)].filter(Boolean).join(' · '),
 }
}

export function MeteringIngestForm({ requests }: { requests: GridOwnerDataRequestRow[] }) {
 return (
 <form
 action={ingestMeteringValueAction}
 className="rounded-3xl border border-slate-200 bg-white p-4"
 >
 <h2 className="text-lg font-semibold text-slate-950">Registrera inkommet mätvärde</h2>
 <p className="mt-1 text-sm text-slate-700">
 Används bara när ett mätvärde inte har kommit in automatiskt från nätägaren.
 </p>

 <div className="mt-4 grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 [&_input]:min-w-0 [&_input]:w-full [&_select]:min-w-0 [&_select]:w-full">
 <div className="md:col-span-2"><CustomerPointPicker mode="point" fields={{ customerId: 'customer_id', siteId: 'site_id', meteringPointId: 'metering_point_id', gridOwnerId: 'grid_owner_id' }} requests={{ name: 'source_request_id', label: 'Hör till begäran (valfritt)', options: requests.map(requestOption) }} /></div>

 <select name="reading_type" aria-label="Mätvärdestyp" defaultValue="consumption" className="h-11 rounded-2xl border border-slate-300 px-4 text-sm">
 <option value="consumption">Förbrukning</option>
 <option value="production">Produktion</option>
 <option value="estimated">Uppskattat</option>
 <option value="adjustment">Rättelse</option>
 </select>

 <input name="value_kwh" aria-label="Energi, kWh" placeholder="kWh" className="h-11 rounded-2xl border border-slate-300 px-4 text-sm" required />
 <input name="quality_code" aria-label="Kvalitetskod" placeholder="Kvalitetskod" className="h-11 rounded-2xl border border-slate-300 px-4 text-sm" />
 <input name="read_at" aria-label="Avläst tid" type="datetime-local" className="h-11 rounded-2xl border border-slate-300 px-4 text-sm" />
 <input name="period_start" aria-label="Periodstart" type="datetime-local" className="h-11 rounded-2xl border border-slate-300 px-4 text-sm" />
 <input name="period_end" aria-label="Periodslut" type="datetime-local" className="h-11 rounded-2xl border border-slate-300 px-4 text-sm" />
 <input name="source_system" aria-label="Källsystem" defaultValue="manual_admin" className="h-11 rounded-2xl border border-slate-300 px-4 text-sm" />
 <input name="raw_payload_note" aria-label="Rådatareferens eller notering" placeholder="Notering / rådatareferens" className="h-11 rounded-2xl border border-slate-300 px-4 text-sm" />
 </div>

 <div className="mt-6">
 <button className="w-full rounded-2xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white">
 Registrera mätvärde
 </button>
 </div>
 </form>
 )
}

export function MeteringValuesTable({ values }: { values: MeteringValueRow[] }) {
 return (
 <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
 <div className="border-b border-slate-200 px-6 py-5">
 <h2 className="text-lg font-semibold text-slate-950">Senaste mätvärden</h2>
 <p className="mt-1 text-sm text-slate-700">
 {values.length} rader. Koppla värdena till den ursprungliga begäran när den finns.
 </p>
 <a href="/admin/metering/export" className="mt-2 inline-block text-sm font-semibold text-slate-900 underline">Exportera mätvärden med rapporttid (CSV)</a>
 </div>

 <div className="min-w-0">
 <table className="w-full table-fixed text-sm [&_td]:min-w-0 [&_td]:break-words max-xl:[&_tbody_tr]:grid max-xl:[&_tbody_tr]:grid-cols-2 max-xl:[&_td]:px-4 max-xl:[&_td]:py-2 max-xl:[&_tbody_tr]:p-2">
 <thead className="sr-only bg-slate-50 xl:not-sr-only xl:table-header-group">
 <tr className="border-b border-slate-200 text-left">
 <th className="px-6 py-4 font-semibold text-slate-700">Tid</th>
 <th className="px-6 py-4 font-semibold text-slate-700">Kund</th>
 <th className="px-6 py-4 font-semibold text-slate-700">Mätpunkt</th>
 <th className="px-6 py-4 font-semibold text-slate-700">Typ/source</th>
 <th className="px-6 py-4 font-semibold text-slate-700">kWh</th>
 <th className="px-6 py-4 font-semibold text-slate-700">Period</th>
 <th className="px-6 py-4 font-semibold text-slate-700">Rapporttid</th>
 <th className="px-6 py-4 font-semibold text-slate-700">Revision</th>
 <th className="px-6 py-4 text-right font-semibold text-slate-700">Öppna</th>
 </tr>
 </thead>
 <tbody>
 {values.length === 0 ? (
 <tr>
 <td colSpan={9} className="px-6 py-10 text-center text-sm text-slate-700">
 Inga mätvärden ännu.
 </td>
 </tr>
 ) : (
 values.slice(0, 80).map((value) => (
 <tr key={value.id} className="border-b border-slate-100">
 <td className="px-6 py-4 text-slate-700">{formatDateTime(value.read_at)}</td>
 <td className="px-6 py-4 text-slate-700">{shortId(value.customer_id)}</td>
 <td className="px-6 py-4 text-slate-700">{shortId(value.metering_point_id)}</td>
 <td className="px-6 py-4">
 <div className="flex flex-wrap gap-1">
 <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
 {value.reading_type}
 </span>
 <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${sourceTone(value.source_system)}`}>
 {value.source_system}
 </span>
 </div>
 </td>
 <td className="px-6 py-4 font-medium text-slate-900"><span className="mb-1 block text-xs text-slate-600 xl:hidden">Energi, kWh</span>{value.value_kwh}</td>
 <td className="px-6 py-4 text-slate-700">
 {formatDateTime(value.period_start)} → {formatDateTime(value.period_end)}
 </td>
 <td className="px-6 py-4 text-slate-700">
 <span className="mb-1 block text-xs text-slate-600 xl:hidden">Rapporttid</span>
 {value.report_time ? (
 <>
 {formatDateTime(value.report_time.reported_at)}
 <span className="block text-xs text-slate-600">{value.report_time.source}</span>
 </>
 ) : 'Rapporttid saknas'}
 </td>
 <td className="px-6 py-4">
 <div className="flex flex-wrap gap-1">
 <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${isCorrectedValue(value) ? 'bg-amber-100 text-amber-950' : 'bg-slate-100 text-slate-800'}`}>
 v{value.revision_number ?? 1}
 </span>
 {value.is_current === false ? (
 <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-800">Ersatt</span>
 ) : null}
 </div>
 </td>
 <td className="px-6 py-4 text-right">
 {value.grid_owner_request_link_id ? (
 <Link
 href={`/admin/operations/grid-owner-requests/${value.grid_owner_request_link_id}`}
 className="inline-flex items-center rounded-2xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
 >
 Ursprunglig begäran
 </Link>
 ) : (
 <span className="text-xs text-slate-700">—</span>
 )}
 </td>
 </tr>
 ))
 )}
 </tbody>
 </table>
 </div>
 </section>
 )
}
