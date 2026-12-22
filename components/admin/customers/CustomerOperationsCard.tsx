'use client'

import { SUPPLY_START_TYPES, SUPPLY_START_TYPE_LABELS, resolveSupplyStartType, siteRequestedStartDate } from '@/lib/operations/supplyStartType'
import { WITHDRAWAL_FOLLOWUP_TASK_TYPE, withdrawalDecisionHref } from '@/lib/customer-contracts/withdrawalDecision'
import { useFormStatus } from 'react-dom'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import type {
 CustomerOperationTaskRow,
 PowerOfAttorneyRow,
 SupplierSwitchEventRow,
 SupplierSwitchRequestRow,
 SwitchReadinessResult,
} from '@/lib/operations/types'
import {
 createPowerOfAttorneyAction,
 createSupplierSwitchRequestAction,
 runSwitchReadinessAction,
 updateOperationTaskStatusAction,
} from '@/app/admin/customers/[id]/actions'

type CustomerOperationsCardProps = {
 customerId: string
 sites: CustomerSiteRow[]
 meteringPoints: MeteringPointRow[]
 powersOfAttorney: PowerOfAttorneyRow[]
 tasks: CustomerOperationTaskRow[]
 switchRequests: SupplierSwitchRequestRow[]
 switchEvents: SupplierSwitchEventRow[]
 readinessResults: SwitchReadinessResult[]
}

function SubmitButton({
 idleLabel,
 pendingLabel,
}: {
 idleLabel: string
 pendingLabel: string
}) {
 const { pending } = useFormStatus()

 return (
 <button
 type="submit"
 disabled={pending}
 className="inline-flex items-center justify-center rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 "
 >
 {pending ? pendingLabel : idleLabel}
 </button>
 )
}

function formatDateTime(value: string | null): string {
 if (!value) return '—'
 return new Date(value).toLocaleString('sv-SE')
}

function getLatestPowerOfAttorneyForSite(
 siteId: string,
 powersOfAttorney: PowerOfAttorneyRow[]
): PowerOfAttorneyRow | null {
 const siteScoped = powersOfAttorney.filter((poa) => poa.site_id === siteId)
 const globalScoped = powersOfAttorney.filter((poa) => poa.site_id === null)

 return [...siteScoped, ...globalScoped].sort((a, b) =>
 b.created_at.localeCompare(a.created_at)
 )[0] ?? null
}

function getTasksForSite(
 siteId: string,
 tasks: CustomerOperationTaskRow[]
): CustomerOperationTaskRow[] {
 return tasks.filter((task) => task.site_id === siteId)
}

function getSwitchRequestsForSite(
 siteId: string,
 switchRequests: SupplierSwitchRequestRow[]
): SupplierSwitchRequestRow[] {
 return switchRequests.filter((request) => request.site_id === siteId)
}

function getEventsForRequest(
 requestId: string,
 events: SupplierSwitchEventRow[]
): SupplierSwitchEventRow[] {
 return events.filter((event) => event.switch_request_id === requestId)
}

function getMeteringPointLabel(
 meteringPointId: string | null,
 meteringPoints: MeteringPointRow[]
): string {
 if (!meteringPointId) return '—'
 return (
 meteringPoints.find((point) => point.id === meteringPointId)?.meter_point_id ??
 '—'
 )
}

function StatusBadge({
 value,
 variant = 'default',
}: {
 value: string
 variant?: 'default' | 'success' | 'warning' | 'danger'
}) {
 const styles = {
 default: 'bg-slate-100 text-slate-700 ',
 success:
 'bg-emerald-100 text-emerald-700 ',
 warning:
 'bg-amber-100 text-amber-700 ',
 danger:
 'bg-red-100 text-red-700 ',
 }

 return (
 <span
 className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ${styles[variant]}`}
 >
 {value}
 </span>
 )
}

export default function CustomerOperationsCard({
 customerId,
 sites,
 meteringPoints,
 powersOfAttorney,
 tasks,
 switchRequests,
 switchEvents,
 readinessResults,
}: CustomerOperationsCardProps) {
 return (
 <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm ">
 <div className="mb-6">
 <h2 className="text-lg font-semibold text-slate-900 ">
 Leverantörsbyte
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 Fullmakter, uppgifter att komplettera och leverantörsbyten per anläggning.
 </p>
 </div>

 <div className="space-y-6">
 {sites.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-700 ">
 Lägg först upp minst en anläggning för att aktivera operationsflödet.
 </div>
 ) : (
 sites.map((site) => {
 const readiness = readinessResults.find(
 (result) => result.siteId === site.id
 )
 const latestPowerOfAttorney = getLatestPowerOfAttorneyForSite(
 site.id,
 powersOfAttorney
 )
 const siteTasks = getTasksForSite(site.id, tasks)
 const siteRequests = getSwitchRequestsForSite(site.id, switchRequests)

 return (
 <article
 key={site.id}
 className="rounded-3xl border border-slate-200 p-5 "
 >
 <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
 <div>
 <h3 className="text-base font-semibold text-slate-900 ">
 {site.site_name}
 </h3>
 <div className="mt-2 flex flex-wrap gap-2 text-xs">
 <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700 ">
 {site.facility_id ?? 'Inget anläggnings-ID'}
 </span>
 <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700 ">
 {site.price_area_code ?? 'Elområde saknas'}
 </span>
 {readiness?.isReady ? (
 <StatusBadge value="Redo för byte" variant="success" />
 ) : (
 <StatusBadge value="Ej redo" variant="warning" />
 )}
 </div>
 </div>

 <div className="grid grid-cols-3 gap-3 text-sm">
 <div className="rounded-2xl bg-slate-50 px-4 py-3 ">
 <div className="text-slate-700 ">Tasks</div>
 <div className="mt-1 text-lg font-semibold text-slate-950 ">
 {
 siteTasks.filter((task) =>
 ['open', 'in_progress', 'blocked'].includes(task.status)
 ).length
 }
 </div>
 </div>
 <div className="rounded-2xl bg-slate-50 px-4 py-3 ">
 <div className="text-slate-700 ">Leverantörsbyten</div>
 <div className="mt-1 text-lg font-semibold text-slate-950 ">
 {siteRequests.length}
 </div>
 </div>
 <div className="rounded-2xl bg-slate-50 px-4 py-3 ">
 <div className="text-slate-700 ">Mätpunkt</div>
 <div className="mt-1 text-lg font-semibold text-slate-950 ">
 {getMeteringPointLabel(
 readiness?.candidateMeteringPointId ?? null,
 meteringPoints
 )}
 </div>
 </div>
 </div>
 </div>

 <div className="mt-6 grid gap-6 xl:grid-cols-[360px_minmax(0,1fr)]">
 <div className="space-y-4">
 <div className="rounded-2xl border border-slate-200 p-4 ">
 <h4 className="text-sm font-semibold text-slate-900 ">
 Fullmakt
 </h4>

 <div className="mt-3 space-y-2 text-sm text-slate-700 ">
 <div>
 Senaste status:{' '}
 <span className="font-medium">
 {latestPowerOfAttorney?.status ?? 'saknas'}
 </span>
 </div>
 <div>
 Giltig från:{' '}
 <span className="font-medium">
 {latestPowerOfAttorney?.valid_from ?? '—'}
 </span>
 </div>
 <div>
 Giltig till:{' '}
 <span className="font-medium">
 {latestPowerOfAttorney?.valid_to ?? '—'}
 </span>
 </div>
 <div>
 Referens:{' '}
 <span className="font-medium">
 {latestPowerOfAttorney?.reference ?? '—'}
 </span>
 </div>
 </div>

 <form
 action={createPowerOfAttorneyAction}
 className="mt-4 space-y-3"
 >
 <input type="hidden" name="customer_id" value={customerId} />
 <input type="hidden" name="site_id" value={site.id} />
 <input
 type="hidden"
 name="id"
 value={latestPowerOfAttorney?.id ?? ''}
 />
 <input
 type="hidden"
 name="scope"
 value="supplier_switch"
 />

 <label className="grid gap-2">
 <span className="text-sm font-medium text-slate-700 ">
 Status
 </span>
 <select
 name="status"
 defaultValue={latestPowerOfAttorney?.status ?? 'draft'}
 className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 "
 >
 {String(latestPowerOfAttorney?.status) === 'pending_verification' ? (
 <option value="pending_verification">Väntar på verifiering</option>
 ) : null}
 <option value="draft" disabled={String(latestPowerOfAttorney?.status) === 'pending_verification'}>Förbereds</option>
 <option value="sent" disabled={String(latestPowerOfAttorney?.status) === 'pending_verification'}>Skickad</option>
 <option value="signed" disabled={String(latestPowerOfAttorney?.status) === 'pending_verification'}>Signerad</option>
 <option value="expired">Expired</option>
 <option value="revoked">Revoked</option>
 </select>
 {String(latestPowerOfAttorney?.status) === 'pending_verification' ? (
 <span className="text-xs text-amber-800">
 Fullmakten väntar på verifiering. Signera den med Verifiera på fullmaktsdokumentet, där skälen visas och ett motiverat beslut kan krävas.
 </span>
 ) : null}
 </label>

 <label className="grid gap-2">
 <span className="text-sm font-medium text-slate-700 ">
 Giltig från
 </span>
 <input
 name="valid_from"
 type="date"
 defaultValue={
 latestPowerOfAttorney?.valid_from?.slice(0, 10) ?? ''
 }
 className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 "
 />
 </label>

 <label className="grid gap-2">
 <span className="text-sm font-medium text-slate-700 ">
 Giltig till
 </span>
 <input
 name="valid_to"
 type="date"
 defaultValue={
 latestPowerOfAttorney?.valid_to?.slice(0, 10) ?? ''
 }
 className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 "
 />
 </label>

 <label className="grid gap-2">
 <span className="text-sm font-medium text-slate-700 ">
 Referens
 </span>
 <input
 name="reference"
 defaultValue={latestPowerOfAttorney?.reference ?? ''}
 className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 "
 />
 </label>

 <label className="grid gap-2">
 <span className="text-sm font-medium text-slate-700 ">
 Notering
 </span>
 <textarea
 name="notes"
 rows={3}
 defaultValue={latestPowerOfAttorney?.notes ?? ''}
 className="rounded-xl border border-slate-200 bg-white px-3 py-3 text-sm text-slate-900 "
 />
 </label>

 <SubmitButton
 idleLabel="Spara fullmakt"
 pendingLabel="Sparar fullmakt..."
 />
 </form>
 </div>

 <div className="rounded-2xl border border-slate-200 p-4 ">
 <h4 className="text-sm font-semibold text-slate-900 ">
 Kontroll och leverantörsbyte
 </h4>

 <div className="mt-3 space-y-3">
 <form action={runSwitchReadinessAction}>
 <input type="hidden" name="customer_id" value={customerId} />
 <input type="hidden" name="site_id" value={site.id} />
 <SubmitButton
 idleLabel="Kontrollera uppgifter"
 pendingLabel="Kontrollerar uppgifter..."
 />
 </form>

 <form
 action={createSupplierSwitchRequestAction}
 className="space-y-3"
 >
 <input type="hidden" name="customer_id" value={customerId} />
 <input type="hidden" name="site_id" value={site.id} />

 <label className="grid gap-2">
 <span className="text-sm font-medium text-slate-700 ">
 Ärendetyp
 </span>
 <select
 name="request_type"
 required
 defaultValue={resolveSupplyStartType(site).type ?? ''}
 className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 "
 >
 <option value="">Välj</option>
 {SUPPLY_START_TYPES.map((type) => (
 <option key={type} value={type}>{SUPPLY_START_TYPE_LABELS[type]}</option>
 ))}
 </select>
 </label>

 <label className="grid gap-2">
 <span className="text-sm font-medium text-slate-700 ">
 Önskat startdatum
 </span>
 <input
 name="requested_start_date"
 type="date"
 defaultValue={siteRequestedStartDate(site) ?? ''}
 className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 "
 />
 </label>

 <SubmitButton
 idleLabel="Starta leverantörsbyte"
 pendingLabel="Startar leverantörsbyte..."
 />
 </form>
 </div>
 </div>
 </div>

 <div className="space-y-4">
 <div className="rounded-2xl border border-slate-200 p-4 ">
 <h4 className="text-sm font-semibold text-slate-900 ">
 Readinessresultat
 </h4>

 <div className="mt-3">
 {readiness?.isReady ? (
 <div className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700 ">
 Anläggningen är redo för byte.
 </div>
 ) : (
 <div className="space-y-3">
 {(readiness?.issues ?? []).map((issue) => (
 <div
 key={issue.code}
 className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm "
 >
 <div className="font-semibold text-amber-800 ">
 {issue.title}
 </div>
 <div className="mt-1 text-amber-700 ">
 {issue.description}
 </div>
 </div>
 ))}

 {!readiness || readiness.issues.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-6 text-sm text-slate-700 ">
 Uppgifterna har inte kontrollerats ännu.
 </div>
 ) : null}
 </div>
 )}
 </div>
 </div>

 <details open={siteTasks.some((task) => task.status === 'blocked')} className="self-start rounded-2xl border border-slate-200 p-4">
 <summary className="cursor-pointer text-sm font-semibold text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">Uppgifter ({siteTasks.length})</summary>

 <div className="mt-3 max-h-80 space-y-2 overflow-auto">
 {siteTasks.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-6 text-sm text-slate-700 ">
 Inga uppgifter för denna anläggning.
 </div>
 ) : (
 siteTasks.map((task) => (
 <div
 key={task.id}
 className="rounded-2xl border border-slate-200 p-4 "
 >
 <div className="flex flex-wrap items-center gap-2">
 <StatusBadge
 value={task.status}
 variant={
 task.status === 'done'
 ? 'success'
 : task.status === 'blocked'
 ? 'danger'
 : 'warning'
 }
 />
 <span className="text-xs text-slate-700 ">
 {task.priority}
 </span>
 </div>

 <div className="mt-2 text-sm font-semibold text-slate-900 ">
 {task.title}
 </div>
 <div className="mt-1 text-sm text-slate-700 ">
 {task.description ?? '—'}
 </div>

 <div className="mt-3 flex flex-wrap gap-2">
 {task.task_type === WITHDRAWAL_FOLLOWUP_TASK_TYPE && !['done', 'cancelled'].includes(task.status) ? (
 <a href={withdrawalDecisionHref(customerId)} className="text-sm font-semibold text-slate-900 underline">Besluta om ångern på avtalet</a>
 ) : task.status !== 'done' ? (
 <form action={updateOperationTaskStatusAction}>
 <input type="hidden" name="customer_id" value={customerId} />
 <input type="hidden" name="task_id" value={task.id} />
 <input type="hidden" name="status" value="done" />
 <SubmitButton
 idleLabel="Markera klar"
 pendingLabel="Uppdaterar..."
 />
 </form>
 ) : null}

 {task.status !== 'blocked' ? (
 <form action={updateOperationTaskStatusAction}>
 <input type="hidden" name="customer_id" value={customerId} />
 <input type="hidden" name="task_id" value={task.id} />
 <input type="hidden" name="status" value="blocked" />
 <SubmitButton
 idleLabel="Blockera"
 pendingLabel="Uppdaterar..."
 />
 </form>
 ) : null}

 {task.status !== 'open' ? (
 <form action={updateOperationTaskStatusAction}>
 <input type="hidden" name="customer_id" value={customerId} />
 <input type="hidden" name="task_id" value={task.id} />
 <input type="hidden" name="status" value="open" />
 <SubmitButton
 idleLabel="Öppna igen"
 pendingLabel="Uppdaterar..."
 />
 </form>
 ) : null}
 </div>
 </div>
 ))
 )}
 </div>
 </details>

 <div className="rounded-2xl border border-slate-200 p-4 ">
 <h4 className="text-sm font-semibold text-slate-900 ">
 Leverantörsbyten
 </h4>

 <div className="mt-3 space-y-4">
 {siteRequests.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-6 text-sm text-slate-700 ">
 Inga leverantörsbyten för denna anläggning ännu.
 </div>
 ) : (
 siteRequests.map((request) => {
 const requestEvents = getEventsForRequest(
 request.id,
 switchEvents
 )

 return (
 <div
 key={request.id}
 className="rounded-2xl border border-slate-200 p-4 "
 >
 <div className="flex flex-wrap items-center gap-2">
 <StatusBadge
 value={request.status}
 variant={
 request.status === 'completed' ||
 request.status === 'accepted'
 ? 'success'
 : request.status === 'failed' ||
 request.status === 'rejected'
 ? 'danger'
 : 'warning'
 }
 />
 <span className="text-xs text-slate-700 ">
 {request.request_type}
 </span>
 <span className="text-xs text-slate-700 ">
 Start: {request.requested_start_date ?? '—'}
 </span>
 </div>

 <div className="mt-2 text-sm text-slate-700 ">
 Mätpunkt:{' '}
 <span className="font-medium">
 {getMeteringPointLabel(
 request.metering_point_id,
 meteringPoints
 )}
 </span>
 </div>

 <div className="mt-3 space-y-2">
 {requestEvents.length === 0 ? (
 <div className="text-sm text-slate-700 ">
 Inga events ännu.
 </div>
 ) : (
 requestEvents.slice(0, 5).map((event) => (
 <div
 key={event.id}
 className="rounded-xl bg-slate-50 px-3 py-2 text-sm "
 >
 <div className="font-medium text-slate-900 ">
 {event.event_type} — {event.event_status}
 </div>
 <div className="mt-1 text-slate-700 ">
 {event.message ?? '—'}
 </div>
 <div className="mt-1 text-xs text-slate-700 ">
 {formatDateTime(event.created_at)}
 </div>
 </div>
 ))
 )}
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