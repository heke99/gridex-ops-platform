// app/admin/operations/page.tsx
import { StaffText } from '@/components/admin/StaffText'
import { formatSwedishTime } from '@/lib/time/swedishTime'
import type { ReactNode } from 'react'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import BillingExportQueueForm from '@/components/admin/outbound/BillingExportQueueForm'
import { canPresentAdminAction, canPresentOperationalAction } from '@/lib/admin/actionPresentation'
import { MASTERDATA_PERMISSIONS } from '@/lib/admin/masterdataPermissions'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { listMeteringPointsBySiteIds } from '@/lib/masterdata/db'
import { getEdielSummary } from '@/lib/ediel/summary'
import {
 listAllOperationTasks,
 listAllSupplierSwitchRequests,
 listPowersOfAttorneyByCustomerIds,
 listSupplierSwitchEventsByRequestIds,
} from '@/lib/operations/db'
import { evaluateSiteSwitchReadiness } from '@/lib/operations/readiness'
import {
 listAllBillingUnderlays,
 listAllGridOwnerDataRequests,
 listAllMeteringValues,
 listAllPartnerExports,
 listPartnerExportsForUnderlays,
 listOutboundRequests,
} from '@/lib/cis/db'
import {
 getBillingExportReadiness,
 getSwitchLifecycle,
 summarizeReadinessIssues,
} from '@/lib/operations/controlTower'
import { buildOperationsAlerts } from '@/lib/operations/controlTowerAlerts'
import { readSwitchActivationPresentation } from '@/lib/operations/switchActivationPresentation'
import {
 bulkQueueReadyBillingExportsAction,
 runOperationsAutomationSweepAction,
} from './control-actions'
import { archiveSupplierSwitchEventFromAdminAction } from './actions'
import type { GridOwnerDataRequestRow } from '@/lib/cis/types'
import type { CustomerSiteRow } from '@/lib/masterdata/types'
import type { SupplierSwitchEventListRow } from '@/lib/operations/types'
import { canOpenAdminHref } from '@/lib/admin/hrefAccess'

export const dynamic = 'force-dynamic'

function KpiCard({
 label,
 value,
 hint,
 tone = 'neutral',
}: {
 label: string
 value: number
 hint: string
 tone?: 'neutral' | 'danger' | 'success' | 'info' | 'warning'
}) {
 const toneClass =
 tone === 'danger'
 ? 'border-red-200 bg-red-50/70 '
 : tone === 'success'
 ? 'border-emerald-200 bg-emerald-50/70 '
 : tone === 'info'
 ? 'border-emerald-200 bg-emerald-50/70 '
 : tone === 'warning'
 ? 'border-amber-200 bg-amber-50/70 '
 : 'border-slate-200 bg-white '

 return (
 <div className={`rounded-3xl border p-6 shadow-sm ${toneClass}`}>
 <p className="text-sm font-medium text-slate-700 ">
 {label}
 </p>
 <p className="mt-3 text-3xl font-semibold tracking-tight text-slate-950 ">
 {value}
 </p>
 <p className="mt-2 text-sm text-slate-700 ">
 {hint}
 </p>
 </div>
 )
}

function statusStyle(status: string): string {
 if (
 [
 'completed',
 'accepted',
 'done',
 'acknowledged',
 'ready_to_execute',
 'ready',
 'received',
 'active',
 ].includes(status)
 ) {
 return 'bg-emerald-100 text-emerald-700 '
 }

 if (
 ['failed', 'rejected', 'blocked', 'cancelled', 'unresolved'].includes(status)
 ) {
 return 'bg-red-100 text-red-700 '
 }

 if (['sent', 'submitted', 'awaiting_response'].includes(status)) {
 return 'bg-emerald-100 text-emerald-700 '
 }

 return 'bg-amber-100 text-amber-700 '
}

function alertTone(severity: 'critical' | 'high' | 'medium' | 'low'): string {
 switch (severity) {
 case 'critical':
 return 'bg-red-100 text-red-700 '
 case 'high':
 return 'bg-orange-100 text-orange-700 '
 case 'medium':
 return 'bg-amber-100 text-amber-700 '
 default:
 return 'bg-slate-100 text-slate-700 '
 }
}

function lifecycleLabel(status: string): string {
 switch (status) {
 case 'blocked':
 return 'Blockerad'
 case 'queued_for_outbound':
 return 'Klar för utskick'
 case 'awaiting_dispatch':
 return 'Väntar på utskick'
 case 'awaiting_response':
 return 'Väntar på svar'
 case 'ready_to_execute':
 return 'Redo att slutföra'
 case 'completed':
 return 'Slutförd'
 case 'cancellation_requested':
 return 'Annullering begärd'
 case 'cancellation_sent':
 return 'Annullering skickad'
 case 'manual_followup':
 return 'Manuell uppföljning'
 case 'failed':
 case 'rejected':
 return 'Kräver åtgärd'
 case 'draft':
 return 'Utkast'
 case 'sent':
 return 'Skickad'
 case 'pending':
 return 'Väntar'
 case 'received':
 return 'Mottagen'
 default:
 return status
 .replaceAll('_', ' ')
 .replace(/^./, (char) => char.toUpperCase())
 }
}

function eventTypeLabel(value: string): string {
 switch (value) {
 case 'status_changed':
 return 'Status ändrad'
 case 'validation_updated':
 return 'Validering uppdaterad'
 case 'outbound_queued':
 return 'Utskick köat'
 case 'execution_completed':
 return 'Slutförd'
 default:
 return lifecycleLabel(value)
 }
}

function formatDateTime(value: string | null | undefined): string {
 if (!value) return '—'

 return formatSwedishTime(value, { dateStyle: 'medium', timeStyle: 'short' })
}

function formatRequestScope(scope: GridOwnerDataRequestRow['request_scope']): string {
 switch (scope) {
 case 'meter_values':
 return 'Mätvärden'
 case 'billing_underlay':
 return 'Faktureringsunderlag'
 case 'customer_masterdata':
 return 'Kund- och anläggningsdata'
 default:
 return lifecycleLabel(scope)
 }
}

function describeRequestFollowup(params: {
 request: GridOwnerDataRequestRow
 outboundCount: number
 hasReceivedData: boolean
}): string {
 const { request, outboundCount, hasReceivedData } = params

 if (request.status === 'failed') {
 return (
 request.failure_reason?.trim() ||
 'Begäran har stoppats och behöver manuell uppföljning.'
 )
 }

 if (request.status === 'received') {
 return hasReceivedData
 ? 'Svar är mottaget och relaterat underlag finns registrerat.'
 : 'Svar är mottaget och underlaget behöver verifieras.'
 }

 if (request.status === 'sent') {
 return outboundCount > 0
 ? 'Begäran är skickad. Följ upp kvittens eller inkommande svar.'
 : 'Begäran är markerad som skickad men saknar tydlig utskickskedja.'
 }

 return outboundCount > 0
 ? 'Begäran väntar på nästa steg i utskickskedjan.'
 : 'Begäran är skapad och behöver förberedas för utskick.'
}

function QueueCard({
 title,
 count,
 description,
 href,
 cta,
 tone = 'neutral',
}: {
 title: string
 count: number | '—'
 description: string
 href?: string
 cta: string
 tone?: 'neutral' | 'danger' | 'success' | 'info' | 'warning'
}) {
 const toneClass =
 tone === 'danger'
 ? 'border-red-200 bg-red-50/70 '
 : tone === 'success'
 ? 'border-emerald-200 bg-emerald-50/70 '
 : tone === 'info'
 ? 'border-emerald-200 bg-emerald-50/70 '
 : tone === 'warning'
 ? 'border-amber-200 bg-amber-50/70 '
 : 'border-slate-200 bg-white '

 const content = (
 <>
 <div className="flex items-start justify-between gap-4">
 <div>
 <div className="text-sm font-medium text-slate-700 ">
 {title}
 </div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {count}
 </div>
 </div>

 {href ? (
 <span className="rounded-full border border-slate-200 bg-white/70 px-3 py-1 text-xs font-semibold text-slate-700 ">
 {cta}
 </span>
 ) : null}
 </div>

 <p className="mt-3 text-sm leading-6 text-slate-700 ">
 {description}
 </p>
 </>
 )
 // Without access to the queue page the card only shows the count.
 if (!href) return <div className={`block rounded-3xl border p-5 shadow-sm ${toneClass}`}>{content}</div>
 return (
 <Link
 href={href}
 className={`block rounded-3xl border p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${toneClass}`}
 >
 {content}
 </Link>
 )
}

function SectionHeader({
 title,
 subtitle,
 action,
}: {
 title: string
 subtitle: string
 action?: ReactNode
}) {
 return (
 <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 px-6 py-5 ">
 <div>
 <h2 className="text-lg font-semibold text-slate-950 ">
 {title}
 </h2>
 <p className="mt-1 text-sm leading-6 text-slate-700 ">
 {subtitle}
 </p>
 </div>
 {action}
 </div>
 )
}

async function queueReadyBillingExportsFormAction(formData: FormData): Promise<void> {
 'use server'
 await bulkQueueReadyBillingExportsAction(formData)
}

function SwitchEventItem({ event, canArchive, canOpenSwitch, technical }: { technical: boolean; event: SupplierSwitchEventListRow; canArchive: boolean; canOpenSwitch: boolean }) {
 return (
 <details className="group rounded-2xl border border-slate-200 p-4 ">
 <summary className="flex cursor-pointer list-none flex-wrap items-start justify-between gap-3">
 <div className="min-w-0">
 <div className="flex flex-wrap items-center gap-2">
 <span
 className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusStyle(
 event.event_status ?? event.event_type
 )}`}
 >
 {eventTypeLabel(event.event_type)}
 </span>
 <span className="text-xs text-slate-700 ">
 {formatDateTime(event.created_at)}
 </span>
 </div>
 <div className="mt-2 text-sm font-medium text-slate-800 ">
 <StaffText value={event.message} empty="Händelsen saknar beskrivning." technical={technical} />
 </div>
 </div>

 <span className="rounded-full border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700 transition group-open:bg-slate-50 ">
 Visa detaljer
 </span>
 </summary>

 <div className="mt-4 space-y-3 border-t border-slate-100 pt-4 text-sm text-slate-700 ">
 <div className="grid gap-3 sm:grid-cols-2">
 <div className="rounded-2xl bg-slate-50 px-4 py-3 ">
 <div className="text-xs uppercase tracking-[0.14em] text-slate-700 ">
 Status
 </div>
 <div className="mt-1 font-medium text-slate-900 ">
 {lifecycleLabel(event.event_status)}
 </div>
 </div>
 <div className="rounded-2xl bg-slate-50 px-4 py-3 ">
 <div className="text-xs uppercase tracking-[0.14em] text-slate-700 ">
 Leverantörsbyte
 </div>
 <div className="mt-1 font-mono text-xs text-slate-900 ">
 {event.switch_request_id}
 </div>
 </div>
 </div>

 <div className="flex flex-wrap gap-3">
 {canOpenSwitch ? <Link
 href={`/admin/operations/switches/${event.switch_request_id}`}
 className="rounded-full border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 "
 >
 Visa leverantörsbyte
 </Link> : null}

 {canArchive ? <form action={archiveSupplierSwitchEventFromAdminAction}>
 <input type="hidden" name="event_id" value={event.id} />
 <input
 type="hidden"
 name="switch_request_id"
 value={event.switch_request_id}
 />
 <input
 type="hidden"
 name="archive_reason"
 value="Arkiverad från operationsöversikten."
 />
 <button className="rounded-full border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 ">
 Arkivera händelse
 </button>
 </form> : null}
 </div>
 </div>
 </details>
 )
}

export default async function AdminOperationsPage() {
 const context = await requireAdminPageKeyAccess('operations.control_tower')
 const tenantScope = await resolveAdminTenantReadScope(context)
 const companyId = tenantScope.companyId
 const exportCompanyId = tenantScope.isPlatformAdmin ? context.companyId : companyId
 const canQueueBilling = await canPresentOperationalAction(['billing_underlay.write', 'partner_exports.write'], exportCompanyId)
 // Same requirements as archiveSupplierSwitchEventFromAdminAction and runOperationsAutomationSweepAction.
 const linkContext = { permissions: context.permissions, isPlatformAdmin: tenantScope.isPlatformAdmin }
 const canOpenSwitches = canOpenAdminHref(linkContext, '/admin/operations/switches')
 const canOpenGridOwnerRequests = canOpenAdminHref(linkContext, '/admin/operations/grid-owner-requests/')
 const canOpenBilling = canOpenAdminHref(linkContext, '/admin/billing')
 const [canArchiveEvents, canRunSweep] = await Promise.all([
 canPresentAdminAction([MASTERDATA_PERMISSIONS.WRITE]),
 canPresentAdminAction(['switching.write', 'metering.write', 'billing_underlay.write', 'partner_exports.write']),
 ])

 const supabase = await createSupabaseServerClient()
 const {
 data: { user },
 } = await supabase.auth.getUser()

 let sitesQueryBuilder = supabase
 .from('customer_sites')
 .select('id, company_id, customer_id, site_name, facility_id, status, grid_owner_id, grid_area_code, price_area_code, street, postal_code, city, created_at, updated_at, current_supplier_name, current_supplier_unknown, move_in_date')

 if (companyId) {
 sitesQueryBuilder = sitesQueryBuilder.eq('company_id', companyId)
 }

 const sitesQuery = await sitesQueryBuilder.order('created_at', { ascending: false }).limit(200)

 if (sitesQuery.error) throw sitesQuery.error
 const sites = (sitesQuery.data ?? []) as unknown as CustomerSiteRow[]

 const [
 taskPage,
 switchRequests,
 outboundRequests,
 underlays,
 dataRequests,
 meteringValues,
 partnerExports,
 meteringPoints,
 edielSummary,
 failedDataRequests,
 ] = await Promise.all([
 listAllOperationTasks(supabase, { companyId, limit: 200, page: 1 }),
 listAllSupplierSwitchRequests(supabase, { companyId, limit: 200 }),
 listOutboundRequests({
 status: 'all',
 requestType: 'all',
 channelType: 'all',
 query: '',
 companyId,
 limit: 200,
 }),
 listAllBillingUnderlays({ status: 'all', query: '', companyId, limit: 200 }),
 listAllGridOwnerDataRequests({ status: 'all', scope: 'all', query: '', companyId, limit: 200 }),
 listAllMeteringValues({ query: '', companyId, limit: 200 }),
 listAllPartnerExports({ status: 'all', exportKind: 'all', query: '', companyId, limit: 200 }),
 listMeteringPointsBySiteIds(
 supabase,
 sites.map((site) => site.id),
 { companyId }
 ),
 getEdielSummary(supabase, companyId),
 listAllGridOwnerDataRequests({ status: 'failed', scope: 'all', query: '', companyId, limit: 200 }),
 ])

 const scopedEvents = await listSupplierSwitchEventsByRequestIds(
 supabase,
 switchRequests.map((request) => request.id)
 )
 const events = scopedEvents.slice(0, 30)

const powersOfAttorney = await listPowersOfAttorneyByCustomerIds(
supabase,
sites.map((site) => site.customer_id),
{ companyId }
)
const powersOfAttorneyByCustomerId = new Map<string, typeof powersOfAttorney>()
for (const powerOfAttorney of powersOfAttorney) {
const customerId = powerOfAttorney.customer_id
if (!customerId) continue
const rows = powersOfAttorneyByCustomerId.get(customerId) ?? []
rows.push(powerOfAttorney)
powersOfAttorneyByCustomerId.set(customerId, rows)
}

const readinessResults = sites.map((site) =>
evaluateSiteSwitchReadiness({
site,
meteringPoints: meteringPoints.filter((point) => point.site_id === site.id),
powersOfAttorney: powersOfAttorneyByCustomerId.get(site.customer_id) ?? [],
})
)

 const { tasks } = taskPage
 const unresolvedOutbound = outboundRequests.filter(
 (request) => request.channel_type === 'unresolved'
 )
 const waitingResponseOutbound = outboundRequests.filter(
 (request) => request.status === 'sent'
 )
 const failedOutbound = outboundRequests.filter(
 (request) => request.status === 'failed'
 )

 const requestOutboundMap = new Map<string, typeof outboundRequests>()
 for (const request of outboundRequests) {
 if (request.source_type === 'grid_owner_data_request' && request.source_id) {
 const current = requestOutboundMap.get(request.source_id) ?? []
 current.push(request)
 requestOutboundMap.set(request.source_id, current)
 }
 }

 const switchActivation = await readSwitchActivationPresentation(supabase, switchRequests, { companyId })
 const switchLifecycle = switchRequests.map((request) => {
 const readiness = readinessResults.find((row) => row.siteId === request.site_id)
 const outbound = outboundRequests.find(
 (row) =>
 row.source_type === 'supplier_switch_request' &&
 row.source_id === request.id
 )

 return {
 request,
 lifecycle: getSwitchLifecycle({
 request,
 readiness,
 activation: switchActivation.byRequestId[request.id],
 outboundRequest: outbound,
 }),
 readiness,
 outbound,
 }
 })

 const blockedSwitches = switchLifecycle.filter(
 (row) => row.lifecycle.stage === 'blocked'
 )
 const awaitingDispatchSwitches = switchLifecycle.filter(
 (row) => row.lifecycle.stage === 'awaiting_dispatch'
 )
 const awaitingResponseSwitches = switchLifecycle.filter(
 (row) => row.lifecycle.stage === 'awaiting_response'
 )
 const readyToExecuteSwitches = switchLifecycle.filter(
 (row) => row.lifecycle.stage === 'ready_to_execute'
 )
 const failedSwitches = switchLifecycle.filter(
 (row) => row.request.status === 'failed' || row.request.status === 'rejected'
 )
 const draftSwitches = switchLifecycle.filter(
 (row) => row.request.status === 'draft'
 )

 const underlayExports = underlays.length > 0 ? await listPartnerExportsForUnderlays(companyId, underlays.map((row) => row.id)) : []
 const exportMap = new Map(
 underlayExports
 .filter((row) => row.billing_underlay_id)
 .map((row) => [row.billing_underlay_id as string, row])
 )

 const readyBillingExports = underlays.filter((underlay) =>
 getBillingExportReadiness({
 underlay,
 existingExport: exportMap.get(underlay.id) ?? null,
 }).isReady
 )

 const openDataRequests = dataRequests.filter((request) =>
 ['pending', 'sent'].includes(request.status)
 )

 const priorityDataRequests = dataRequests
 .filter((request) =>
 ['failed', 'pending', 'sent', 'received'].includes(request.status)
 )
 .map((request) => {
 const relatedUnderlay =
 underlays.find((row) => row.source_request_id === request.id) ?? null
 const relatedMeterValueCount = meteringValues.filter(
 (row) => row.source_request_id === request.id
 ).length
 const relatedOutbound = requestOutboundMap.get(request.id) ?? []

 return {
 request,
 relatedUnderlay,
 relatedMeterValueCount,
 relatedOutbound,
 followup: describeRequestFollowup({
 request,
 outboundCount: relatedOutbound.length,
 hasReceivedData: Boolean(relatedUnderlay) || relatedMeterValueCount > 0,
 }),
 }
 })
 .sort((a, b) => {
 const rank = (status: GridOwnerDataRequestRow['status']) => {
 if (status === 'failed') return 0
 if (status === 'pending') return 1
 if (status === 'sent') return 2
 if (status === 'received') return 3
 return 4
 }

 return rank(a.request.status) - rank(b.request.status)
 })
 .slice(0, 8)

 const alerts = buildOperationsAlerts({
 tasks,
 switchRequests,
 readinessResults,
 outboundRequests,
 billingUnderlays: underlays,
 partnerExports,
 meteringValues,
 })

 const queuePriority: Array<Parameters<typeof QueueCard>[0] & { id: string }> = [
 {
 id: 'blocked-switches',
 title: 'Blockerade leverantörsbyten',
 count: blockedSwitches.length,
 description:
 "Uppgifter saknas för nästa steg. Börja här om ett leverantörsbyte har stannat.",
 href: '/admin/operations/switches?stage=blocked',
 cta: 'Granska blockerare',
 tone: 'danger' as const,
 },
 {
 id: 'unresolved-outbound',
 title: 'Ej matchade utskick',
 count: unresolvedOutbound.length,
 description:
 'Utskick som saknar tydlig mottagare, kanal eller sändningsväg. Dessa bör hanteras innan automationsflödet fortsätter.',
 href: '/admin/outbound/unresolved',
 cta: 'Lös matchning',
 tone: 'danger' as const,
 },
 {
 id: 'awaiting-dispatch',
 title: 'Väntar på utskick',
 count: awaitingDispatchSwitches.length,
 description:
 'Ärenden som är förberedda internt men ännu inte har fullständig utskickskedja.',
 href: '/admin/operations/switches?stage=awaiting_dispatch',
 cta: 'Öppna kön',
 tone: 'warning' as const,
 },
 {
 id: 'awaiting-response',
 title: 'Väntar på svar',
 count: awaitingResponseSwitches.length,
 description:
 'Skickade ärenden som väntar på kvittens, nätägarsvar eller annan extern återkoppling.',
 href: '/admin/operations/switches?stage=awaiting_response',
 cta: 'Följ upp svar',
 tone: 'info' as const,
 },
 {
 id: 'ready-to-execute',
 title: 'Redo att slutföra',
 count: switchActivation.unavailable ? '—' : readyToExecuteSwitches.length,
 description: switchActivation.unavailable
 ? 'Marknadsstarten kunde inte kontrolleras. Läs om översikten.'
 : 'Leverantörsbyten där nätägarens bekräftade marknadsstart har uppnåtts.',
 href: '/admin/operations/ready-to-execute',
 cta: 'Slutför ärenden',
 tone: 'success' as const,
 },
 {
 id: 'failed-switches',
 title: 'Kräver manuell åtgärd',
 count: failedSwitches.length,
 description:
 'Ärenden som har stoppats, avvisats eller behöver beslut innan de kan fortsätta.',
 href: '/admin/operations/switches?stage=failed',
 cta: 'Granska ärenden',
 tone: 'danger' as const,
 },
 ]

 const recentActionRows = switchLifecycle
 .filter((row) =>
 [
 'blocked',
 'queued_for_outbound',
 'awaiting_dispatch',
 'awaiting_response',
 'ready_to_execute',
 'cancellation_requested',
 'cancellation_sent',
 'manual_followup',
 ].includes(row.lifecycle.stage)
 )
 .slice(0, 12)

 const latestEvents = events.slice(0, 5)
 const archivedBehindAccordion = events.slice(5)

 return (
 <div className="min-h-screen">
 <AdminHeader
 title="Operations"
 subtitle="Daglig kontroll av kundintag, leverantörsbyten, utskick, nätägardata, mätvärden och faktureringsunderlag."
 userEmail={user?.email ?? null}
 />

 <div className="space-y-8 p-8">
 <section className="grid gap-5 md:grid-cols-2 xl:grid-cols-5">
 <KpiCard
 label="Öppna arbetsuppgifter"
 value={taskPage.open}
 hint="Operativa uppgifter som ännu inte är slutförda."
 />
 <KpiCard
 label="Blockerade uppgifter"
 value={taskPage.blocked}
 hint="Uppgifter som kräver beslut eller komplettering."
 tone={taskPage.blocked > 0 ? 'danger' : 'neutral'}
 />
 <KpiCard
 label="Ej matchade utskick"
 value={unresolvedOutbound.length}
 hint="Utskick som saknar fungerande sändningsväg eller mottagare."
 tone={unresolvedOutbound.length > 0 ? 'danger' : 'neutral'}
 />
 <KpiCard
 label="Väntar på svar"
 value={waitingResponseOutbound.length}
 hint="Skickade ärenden utan slutlig återkoppling."
 tone="info"
 />
 <KpiCard
 label="Klara faktureringsunderlag"
 value={readyBillingExports.length}
 hint="Underlag som kan köas vidare för export."
 tone="success"
 />
 <KpiCard
 label="Felade utskick"
 value={failedOutbound.length}
 hint="Utskick som behöver manuell hantering."
 tone={failedOutbound.length > 0 ? 'danger' : 'neutral'}
 />
 <KpiCard
 label="Öppna nätägarbegäran"
 value={openDataRequests.length}
 hint="Begäran som väntar eller är skickade."
 />
 <KpiCard
 label="Felade nätägarbegäran"
 value={failedDataRequests.length}
 hint="Begäran mot nätägare som kräver uppföljning."
 tone={failedDataRequests.length > 0 ? 'danger' : 'neutral'}
 />
 <KpiCard
 label="Utkast till leverantörsbyte"
 value={draftSwitches.length}
 hint="Ärenden som inte är redo för utskick."
 tone="warning"
 />
 <KpiCard
 label="Ediel-meddelanden"
 value={edielSummary.totalMessages}
 hint="Totalt antal registrerade Ediel-meddelanden."
 tone="info"
 />
 </section>

 <section className="rounded-3xl border border-slate-200 bg-white shadow-sm ">
 <SectionHeader
 title="Prioriterade arbetsköer"
 subtitle="Köerna är sorterade efter vad som normalt blockerar driftflödet först."
 action={canRunSweep ? (
 <form action={runOperationsAutomationSweepAction}>
 <button className="rounded-full bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-800 ">
 Kör automatisk genomgång
 </button>
 </form>
 ) : undefined}
 />

 <div className="grid gap-5 p-6 md:grid-cols-2 xl:grid-cols-3">
 {queuePriority.map((item) => (
 <QueueCard key={item.id} {...item} href={item.href && canOpenAdminHref(linkContext, item.href) ? item.href : undefined} />
 ))}
 </div>
 </section>

 <section className="grid gap-8 xl:grid-cols-[1.2fr_0.8fr]">
 <div className="rounded-3xl border border-slate-200 bg-white shadow-sm ">
 <SectionHeader
 title="Aktiva driftvarningar"
 subtitle="Risker och fel som bör få snabb uppmärksamhet innan de påverkar kundflödet."
 />

 <div className="space-y-4 p-6">
 {alerts.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-200 p-5 text-sm text-slate-700 ">
 Inga aktiva driftvarningar hittades just nu.
 </div>
 ) : (
 alerts.map((alert) => (
 <div
 key={alert.id}
 className="rounded-2xl border border-slate-200 p-4 "
 >
 <div className="flex flex-wrap items-center gap-2">
 <span
 className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${alertTone(
 alert.severity
 )}`}
 >
 {lifecycleLabel(alert.severity)}
 </span>
 <span className="text-sm font-semibold text-slate-950 ">
 {alert.title}
 </span>
 </div>

 <p className="mt-2 text-sm leading-6 text-slate-700 ">
 {alert.description}
 </p>

 {canOpenAdminHref(linkContext, alert.href) ? <div className="mt-3">
 <Link
 href={alert.href}
 className="text-sm font-medium text-slate-700 underline-offset-4 hover:underline "
 >
 Öppna arbetsytan
 </Link>
 </div> : null}
 </div>
 ))
 )}
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white shadow-sm ">
 <SectionHeader
 title="Nätägarbegäran att följa upp"
 subtitle="Begäran som är mest angelägna utifrån status, svarsläge och kopplat underlag."
 />

 <div className="overflow-x-auto">
 <table className="min-w-full divide-y divide-slate-200 text-sm ">
 <thead className="bg-slate-50 ">
 <tr>
 <th className="px-6 py-3 text-left font-medium text-slate-700 ">
 Underlag
 </th>
 <th className="px-6 py-3 text-left font-medium text-slate-700 ">
 Status
 </th>
 <th className="px-6 py-3 text-left font-medium text-slate-700 ">
 Uppföljning
 </th>
 <th className="px-6 py-3 text-right font-medium text-slate-700 ">
 Åtgärd
 </th>
 </tr>
 </thead>
 <tbody className="divide-y divide-slate-200 ">
 {priorityDataRequests.length === 0 ? (
 <tr>
 <td
 colSpan={4}
 className="px-6 py-8 text-sm text-slate-700 "
 >
 Inga nätägarbegäran kräver särskild uppföljning just nu.
 </td>
 </tr>
 ) : (
 priorityDataRequests.map((row) => (
 <tr key={row.request.id}>
 <td className="px-6 py-4">
 <div className="font-medium text-slate-950 ">
 {formatRequestScope(row.request.request_scope)}
 </div>
 <div className="mt-1 text-xs text-slate-700 ">
 {row.request.id.slice(0, 8)}
 </div>
 </td>
 <td className="px-6 py-4">
 <span
 className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusStyle(
 row.request.status
 )}`}
 >
 {lifecycleLabel(row.request.status)}
 </span>
 </td>
 <td className="px-6 py-4 text-slate-700 ">
 <div>{row.followup}</div>
 <div className="mt-2 text-xs text-slate-700 ">
 Utskick: {row.relatedOutbound.length} · Underlag:{' '}
 {row.relatedUnderlay ? 'finns' : 'saknas'} · Mätvärden:{' '}
 {row.relatedMeterValueCount}
 </div>
 </td>
 <td className="px-6 py-4 align-top text-right">
 {canOpenGridOwnerRequests ? <Link
 href={`/admin/operations/grid-owner-requests/${row.request.id}`}
 className="rounded-full border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 "
 >
 Öppna ärende
 </Link> : null}
 </td>
 </tr>
 ))
 )}
 </tbody>
 </table>
 </div>
 </div>
 </section>

 <section className="grid gap-8 xl:grid-cols-[1.3fr_0.9fr]">
 <div className="rounded-3xl border border-slate-200 bg-white shadow-sm ">
 <SectionHeader
 title="Leverantörsbyten som kräver åtgärd"
 subtitle="Fokusera här när du vill arbeta igenom leverantörsbyten i rätt ordning."
 />

 <div className="overflow-x-auto">
 <table className="min-w-full divide-y divide-slate-200 text-sm ">
 <thead className="bg-slate-50 ">
 <tr>
 <th className="px-6 py-3 text-left font-medium text-slate-700 ">
 Ärende
 </th>
 <th className="px-6 py-3 text-left font-medium text-slate-700 ">
 Läge
 </th>
 <th className="px-6 py-3 text-left font-medium text-slate-700 ">
 Beredskap
 </th>
 <th className="px-6 py-3 text-right font-medium text-slate-700 ">
 Åtgärd
 </th>
 </tr>
 </thead>
 <tbody className="divide-y divide-slate-200 ">
 {recentActionRows.length === 0 ? (
 <tr>
 <td
 colSpan={4}
 className="px-6 py-8 text-sm text-slate-700 "
 >
 Inga leverantörsbyten kräver åtgärd just nu.
 </td>
 </tr>
 ) : (
 recentActionRows.map((row) => (
 <tr key={row.request.id}>
 <td className="px-6 py-4">
 <div className="font-medium text-slate-950 ">
 {row.request.id.slice(0, 8)}
 </div>
 <div className="mt-1 text-xs text-slate-700 ">
 Anläggning {row.request.site_id?.slice(0, 8) ?? '—'}
 </div>
 </td>
 <td className="px-6 py-4">
 <span
 className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusStyle(
 row.lifecycle.stage
 )}`}
 >
 {lifecycleLabel(row.lifecycle.stage)}
 </span>
 </td>
 <td className="px-6 py-4 text-slate-700 ">
 {row.readiness
 ? summarizeReadinessIssues(row.readiness)
 : "Kontrollstatus saknas"}
 </td>
 <td className="px-6 py-4 text-right">
 {canOpenSwitches ? <Link
 href={`/admin/operations/switches/${row.request.id}`}
 className="rounded-full border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 "
 >
 Öppna ärende
 </Link> : null}
 </td>
 </tr>
 ))
 )}
 </tbody>
 </table>
 </div>
 </div>

 <div className="space-y-8">
 <div className="rounded-3xl border border-slate-200 bg-white shadow-sm ">
 <SectionHeader
 title="Faktureringsunderlag redo för export"
 subtitle="Underlag som kan köas vidare till exportpartnern nu."
 action={canQueueBilling ? <BillingExportQueueForm action={queueReadyBillingExportsFormAction} label="Köa redo underlag" /> : null}
 />

 <div className="space-y-3 p-6">
 {readyBillingExports.slice(0, 8).map((underlay) => (
 <div
 key={underlay.id}
 className="rounded-2xl border border-slate-200 p-4 "
 >
 <div className="flex items-start justify-between gap-4">
 <div>
 <div className="font-medium text-slate-950 ">
 {underlay.id.slice(0, 8)}
 </div>
 <div className="mt-1 text-xs text-slate-700 ">
 Period {underlay.underlay_year ?? '—'}-
 {String(underlay.underlay_month ?? '').padStart(2, '0')}
 </div>
 </div>

 {(underlay.source_request_id ? canOpenGridOwnerRequests : canOpenBilling) ? <Link
 href={
 underlay.source_request_id
 ? `/admin/operations/grid-owner-requests/${underlay.source_request_id}`
 : '/admin/billing'
 }
 className="rounded-full border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 "
 >
 {underlay.source_request_id
 ? 'Öppna nätägarbegäran'
 : 'Öppna fakturaunderlag'}
 </Link> : null}
 </div>
 </div>
 ))}

 {readyBillingExports.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-200 p-5 text-sm text-slate-700 ">
 Inga faktureringsunderlag är redo för export just nu.
 </div>
 ) : null}
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white shadow-sm ">
 <SectionHeader
 title="Senaste händelser i leverantörsbyten"
 subtitle="De fem senaste händelserna visas direkt. Äldre händelser ligger samlade under en utfällbar historik."
 />

 <div className="space-y-3 p-6">
 {events.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-200 p-5 text-sm text-slate-700 ">
 Inga händelser hittades.
 </div>
 ) : (
 <>
 {latestEvents.map((event) => (
 <SwitchEventItem key={event.id} event={event} canArchive={canArchiveEvents} canOpenSwitch={canOpenSwitches} technical={tenantScope.isPlatformAdmin} />
 ))}

 {archivedBehindAccordion.length > 0 ? (
 <details className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 ">
 <summary className="cursor-pointer text-sm font-semibold text-slate-700 ">
 Visa äldre händelser ({archivedBehindAccordion.length})
 </summary>
 <div className="mt-4 space-y-3">
 {archivedBehindAccordion.map((event) => (
 <SwitchEventItem key={event.id} event={event} canArchive={canArchiveEvents} canOpenSwitch={canOpenSwitches} technical={tenantScope.isPlatformAdmin} />
 ))}
 </div>
 </details>
 ) : null}
 </>
 )}
 </div>
 </div>
 </div>
 </section>
 </div>
 </div>
 )
}
