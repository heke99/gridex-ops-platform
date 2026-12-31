'use client'

import { formatStatusLabel } from '@/lib/ui/format'
import { StaffText } from '@/components/admin/StaffText'
import SwitchWithdrawalWarning from '@/components/admin/customers/SwitchWithdrawalWarning'
import type { WithdrawalBySite } from '@/lib/customer-operations/switchWithdrawalPreview'
import Link from 'next/link'
import { CustomerSwitchCreatePanel } from '@/components/admin/customers/lazyCustomerForms'
import {
 getRecommendationSummary,
 type EdielRecommendationMessageRow,
} from '@/lib/ediel/recommendations'
import { getSwitchLifecycle, explainWhySwitchIsStuck } from '@/lib/operations/controlTower'
import {
 buildSiteLifecycleSummaries,
 buildSwitchRecommendationSummary,
 formatDateTime,
 getLatestOutboundForRequest,
 outboundSortTime,
 readValidationSummary,
 siteLabel,
 statusTone,
} from '@/components/admin/customers/switch-operations/helpers'
import type {
 CustomerSwitchOperationsCardProps,
 SwitchTimelineEntry,
} from '@/components/admin/customers/switch-operations/types'
import SwitchRecommendationPanel from '@/components/admin/customers/switch-operations/SwitchRecommendationPanel'
import SiteLifecycleSection from '@/components/admin/customers/switch-operations/SiteLifecycleSection'
import type { ReactNode } from 'react'

const FINISHED_LABELS: Record<string, string> = {
 completed: 'Slutfört', rejected: 'Nätägaren nekade', cancelled: 'Avbrutet', cancelled_before_start: 'Avbrutet',
 cancellation_requested: 'Avbokning begärd', cancellation_sent: 'Avbokning skickad',
}

function normalizeRecommendationStatus(value: string): EdielRecommendationMessageRow['status'] {
 if (
 value === 'draft' ||
 value === 'prepared' ||
 value === 'queued' ||
 value === 'sent' ||
 value === 'acknowledged' ||
 value === 'failed' ||
 value === 'received' ||
 value === 'parsed' ||
 value === 'validated'
 ) {
 return value
 }

 return 'draft'
}

function normalizeRecommendationFamily(value: string): EdielRecommendationMessageRow['message_family'] {
 if (
 value === 'PRODAT' ||
 value === 'UTILTS' ||
 value === 'CONTRL' ||
 value === 'APERAK' ||
 value === 'UTILTS_ERR' ||
 value === 'AI_LIST'
 ) {
 return value
 }

 if (value === 'XML') {
 return 'NBS_XML'
 }

 return 'OTHER'
}

function normalizeRecommendationAckStatus(
 value: string | null
): EdielRecommendationMessageRow['contrl_status'] {
 if (value === 'pending' || value === 'sent' || value === 'failed' || value === 'not_required') {
 return value
 }

 if (value === 'received' || value === 'acknowledged') {
 return 'received'
 }

 return null
}

function toRecommendationMessages(params: {
 customerId: string
 edielMessages: CustomerSwitchOperationsCardProps['edielMessages']
}): EdielRecommendationMessageRow[] {
 return params.edielMessages.map((row) => ({
 id: row.id,
 direction: row.direction,
 message_family: normalizeRecommendationFamily(row.message_family),
 message_code: row.message_code,
 status: normalizeRecommendationStatus(row.status),
 communication_route_id: row.communication_route_id,
 switch_request_id: row.switch_request_id,
 grid_owner_data_request_id: row.grid_owner_data_request_id,
 outbound_request_id: row.outbound_request_id,
 customer_id: params.customerId,
 site_id: null,
 metering_point_id: null,
 external_reference: row.external_reference,
 transaction_reference: row.transaction_reference,
 receiver_email: row.receiver_email,
 created_at: row.created_at,
 contrl_status: normalizeRecommendationAckStatus(null),
 aperak_status: normalizeRecommendationAckStatus(null),
 }))
}


function SwitchRequestSection({
 title,
 description,
 children,
}: {
 title: string
 description?: string
 children: ReactNode
}) {
 return (
 <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="mb-4">
 <h3 className="text-base font-semibold text-slate-950 ">{title}</h3>
 {description ? (
 <p className="mt-1 text-sm text-slate-700 ">{description}</p>
 ) : null}
 </div>
 {children}
 </section>
 )
}

export default function CustomerSwitchOperationsCard({
 withdrawalBySite,
 customerId,
 sites,
 meteringPoints,
 switchRequests,
 activationByRequestId,
 switchEvents,
 outboundRequests,
 edielMessages,
 edielRecommendationRoutes,
 isPlatformAdmin = false,
 allowTenantStartSwitch = false,
}: CustomerSwitchOperationsCardProps & { withdrawalBySite?: WithdrawalBySite }) {
 const switchOutboundRequests = outboundRequests.filter(
 (request) => request.request_type === 'supplier_switch'
 )

 const openSwitches = switchRequests.filter((request) =>
 ['queued', 'submitted', 'accepted', 'failed', 'draft'].includes(request.status)
 )

 if (!isPlatformAdmin) {
 const latestSwitch = [...switchRequests].sort(
 (a, b) => new Date(b.updated_at ?? b.created_at).getTime() - new Date(a.updated_at ?? a.created_at).getTime()
 )[0] ?? null
 const latestEvent = [...switchEvents].sort(
 (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
 )[0] ?? null
 const statusLabel = latestSwitch
 ? latestSwitch.status === 'accepted'
 ? 'Bekräftat'
 : latestSwitch.status === 'failed'
 ? 'Kräver åtgärd'
 : ['queued', 'submitted', 'draft'].includes(latestSwitch.status)
 ? 'Pågår'
 : FINISHED_LABELS[latestSwitch.status] ?? formatStatusLabel(latestSwitch.status, 'Status saknas', 'Behöver granskning')
 : 'Inte startat'
 return (
 <section id="switch-operations" className="space-y-6">
 <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
 <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Leverantörsbyte</p>
 <h2 className="mt-2 text-xl font-semibold text-slate-950">{statusLabel}</h2>
 <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-700">
 Här ser du om leverantörsbytet är startat, väntar på svar eller kräver åtgärd. Tekniska utskick och kvittenser hanteras av plattformen.
 </p>
 <div className="mt-5 grid gap-3 md:grid-cols-3">
 <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
 <div className="text-xs uppercase tracking-[0.14em] text-slate-600">Status</div>
 <div className="mt-2 text-lg font-semibold text-slate-950">{statusLabel}</div>
 </div>
 <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
 <div className="text-xs uppercase tracking-[0.14em] text-slate-600">Startdatum</div>
 <div className="mt-2 text-lg font-semibold text-slate-950">{latestSwitch?.requested_start_date ?? 'Ej valt'}</div>
 </div>
 <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
 <div className="text-xs uppercase tracking-[0.14em] text-slate-600">Senaste händelse</div>
 <div className="mt-2 text-sm font-semibold text-slate-950"><StaffText value={latestEvent?.message} empty="Ingen händelse ännu" /></div>
 </div>
 </div>
 </section>
 {latestSwitch ? <SwitchWithdrawalWarning request={latestSwitch} /> : null}
 {allowTenantStartSwitch ? (
 <SwitchRequestSection
 title="Starta leverantörsbyte"
 description="Kontrollera avtalets startdatum och starta bytet när kundens uppgifter är klara."
 >
 <CustomerSwitchCreatePanel withdrawalBySite={withdrawalBySite} customerId={customerId} sites={sites} />
 </SwitchRequestSection>
 ) : (
 <section className="rounded-3xl border border-slate-200 bg-slate-50 p-6 shadow-sm">
 <h3 className="text-base font-semibold text-slate-950">Nästa steg</h3>
 <p className="mt-2 text-sm leading-6 text-slate-700">
 Leverantörsbyte kan startas när uppgifter från nätägare, avtal och fullmakt är klara. Startknappen visas på översikten när det är rätt steg.
 </p>
 </section>
 )}
 </section>
 )
 }

 const missingOutbound = openSwitches.filter(
 (request) =>
 !switchOutboundRequests.some(
 (outbound) =>
 outbound.source_type === 'supplier_switch_request' &&
 outbound.source_id === request.id &&
 ['queued', 'prepared', 'sent', 'acknowledged'].includes(outbound.status)
 )
 )

 const blockedByValidation = switchRequests.filter((request) => {
 const validation = readValidationSummary(request.validation_snapshot)
 return validation.isReady === false
 })

 const lifecycles = switchRequests.map(request => getSwitchLifecycle({
 request,
 activation: activationByRequestId?.[request.id],
 readiness: null,
 outboundRequest: getLatestOutboundForRequest(request.id, switchOutboundRequests),
 }))
 const readyToExecute = lifecycles.filter(lifecycle => lifecycle.stage === 'ready_to_execute').length
 const awaitingDispatch = lifecycles.filter(lifecycle => lifecycle.stage === 'awaiting_dispatch')
 const awaitingResponse = lifecycles.filter(lifecycle => lifecycle.stage === 'awaiting_response')
 const marketStartUnavailable = Object.values(activationByRequestId ?? {}).some(activation => activation?.code === 'market_start_unavailable')

 const autoQueuedOutbound = switchOutboundRequests.filter(
 (request) =>
 request.source_type === 'supplier_switch_request' &&
 request.channel_type !== 'unresolved' &&
 ['queued', 'prepared'].includes(request.status)
 )

 const unresolvedOutbound = switchOutboundRequests.filter(
 (request) =>
 request.source_type === 'supplier_switch_request' &&
 request.channel_type === 'unresolved'
 )

 const stuckSwitches = openSwitches.filter((request) => {
 const outbound = getLatestOutboundForRequest(request.id, switchOutboundRequests)

 return (
 !outbound ||
 outbound.channel_type === 'unresolved' ||
 ['failed', 'cancelled', 'queued', 'prepared'].includes(outbound.status)
 )
 })

 const latestDispatch = [...switchOutboundRequests].sort(
 (a, b) => outboundSortTime(b) - outboundSortTime(a)
 )[0]

 const siteLifecycleSummaries = buildSiteLifecycleSummaries({
 sites,
 switchRequests,
 activationByRequestId,
 switchEvents,
 switchOutboundRequests,
 })

 const recommendation = buildSwitchRecommendationSummary({
 switchRequests,
 activationByRequestId,
 switchEvents,
 switchOutboundRequests,
 })

 const recommendationMessages = toRecommendationMessages({
 customerId,
 edielMessages,
 })

 const edielRecommendation = getRecommendationSummary({
 switchRequests,
 outboundRequests: switchOutboundRequests,
 messages: recommendationMessages,
 routes: edielRecommendationRoutes,
 preferredFamily: 'PRODAT',
 })

 const switchTimeline: SwitchTimelineEntry[] = [
 ...switchRequests.map((request) => ({
 id: `switch:${request.id}`,
 occurredAt:
 request.completed_at ??
 request.failed_at ??
 request.submitted_at ??
 request.created_at,
 title: 'Leverantörsbyte',
 description: `${request.request_type} · ${request.status} · ${siteLabel(
 request.site_id,
 sites
 )}`,
 tone: request.status,
 })),
 ...switchEvents.map((event) => ({
 id: `switch-event:${event.id}`,
 occurredAt: event.created_at,
 title: 'Händelse i bytet',
 description: event.message ?? `${event.event_type} · ${event.event_status}`,
 tone: event.event_status,
 })),
 ...switchOutboundRequests.map((outbound) => ({
 id: `switch-outbound:${outbound.id}`,
 occurredAt:
 outbound.acknowledged_at ??
 outbound.failed_at ??
 outbound.sent_at ??
 outbound.prepared_at ??
 outbound.queued_at ??
 outbound.created_at,
 title: 'Utskick',
 description: `${outbound.status} · ${outbound.channel_type}`,
 tone: outbound.channel_type === 'unresolved' ? 'missing_route' : outbound.status,
 })),
 ].sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())

 return (
 <section id="switch-operations" className="space-y-6">
 <SwitchRecommendationPanel
 customerId={customerId}
 recommendation={recommendation}
 edielRecommendation={edielRecommendation}
 edielMessageCount={edielMessages.length}
 />

 <div className="grid gap-4 xl:grid-cols-8">
 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Aktiva leverantörsbyten</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {openSwitches.length}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 Förberedda, köade, inskickade, accepterade eller avvikande ärenden som fortfarande kräver uppföljning.
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Saknar utskick</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {missingOutbound.length}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 Leverantörsbyten där externt utskick ännu inte finns.
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">
 Blockerade av validering
 </div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {blockedByValidation.length}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 Leverantörsbyten där uppgifter behöver kompletteras.
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Väntar utskick</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {awaitingDispatch.length}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 Utskicket finns men har ännu inte gått hela vägen vidare.
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Väntar kvittens</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {awaitingResponse.length}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 Skickade leverantörsbyten som väntar på extern återkoppling.
 </div>
 </div>

 <div className="rounded-3xl border border-emerald-200 bg-emerald-50/60 p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Redo att slutföra</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {marketStartUnavailable ? '—' : readyToExecute}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 {marketStartUnavailable ? 'Marknadsstarten kunde inte kontrolleras. Läs om kundkortet.' : 'Leverantörsbyten där nätägarens bekräftade marknadsstart har uppnåtts.'}
 </div>
 </div>

 <div className="rounded-3xl border border-emerald-200 bg-emerald-50/60 p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Automatiskt köade utskick</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {autoQueuedOutbound.length}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 Leverantörsbyten som redan fått externt utskick automatiskt efter skapande.
 </div>
 </div>

 <div className="rounded-3xl border border-red-200 bg-red-50/60 p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Ej matchade utskick</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {unresolvedOutbound.length}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 Utskick för leverantörsbyten där sändningsväg fortfarande saknas.
 </div>
 </div>

 <div className="rounded-3xl border border-amber-200 bg-amber-50/60 p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Fastnade leverantörsbyten</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950 ">
 {stuckSwitches.length}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 Ärenden som saknar väg framåt eller fortfarande står kvar i manuell uppföljning.
 </div>
 </div>
 </div>

 <SwitchRequestSection
 title="Starta leverantörsbyte"
 description="Starta nytt leverantörsbyte eller bytesspår direkt från kundkortet."
 >
 <CustomerSwitchCreatePanel withdrawalBySite={withdrawalBySite} customerId={customerId} sites={sites} />
 </SwitchRequestSection>

 <SiteLifecycleSection
 customerId={customerId}
 siteLifecycleSummaries={siteLifecycleSummaries}
 meteringPoints={meteringPoints}
 />

 <SwitchRequestSection
 title="Senaste utskick"
 description="Snabb överblick av senaste utskick för leverantörsbyten."
 >
 <div className="rounded-3xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700 ">
 {latestDispatch ? (
 <div className="flex flex-wrap items-center justify-between gap-3">
 <div>
 <div className="font-medium">
 {latestDispatch.status} · {latestDispatch.channel_type}
 </div>
 <div className="text-slate-700 ">
 {formatDateTime(
 latestDispatch.sent_at ??
 latestDispatch.prepared_at ??
 latestDispatch.queued_at ??
 latestDispatch.created_at
 )}
 </div>
 </div>
 <Link
 href={`/admin/outbound/${latestDispatch.id}`}
 className="rounded-2xl border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 "
 >
 Öppna utskick
 </Link>
 </div>
 ) : (
 'Inget externt utskick finns ännu för leverantörsbyten på kunden.'
 )}
 </div>
 </SwitchRequestSection>

 <SwitchRequestSection
 title="Vad gör att leverantörsbyten fastnar?"
 description="Kort förklaring per aktivt ärende så ansvarig snabbt ser nästa arbetsyta."
 >
 <div className="space-y-3">
 {openSwitches.length === 0 ? (
 <div className="rounded-3xl border border-dashed border-slate-300 px-4 py-6 text-sm text-slate-700 ">
 Inga aktiva leverantörsbyten för kunden just nu.
 </div>
 ) : (
 openSwitches.map((request) => {
 const outbound = getLatestOutboundForRequest(request.id, switchOutboundRequests)
 const reason = explainWhySwitchIsStuck({
 request,
 activation: activationByRequestId?.[request.id],
 readiness: null,
 outboundRequest: outbound ?? null,
 })

 return (
 <div
 key={request.id}
 className="rounded-3xl border border-slate-200 bg-white px-4 py-4 shadow-sm "
 >
 <div className="flex flex-wrap items-start justify-between gap-3">
 <div>
 <div className="text-sm font-semibold text-slate-900 ">
 {request.request_type} · {siteLabel(request.site_id, sites)}
 </div>
 <div className="mt-1 text-sm text-slate-700 ">
 {reason}
 <SwitchWithdrawalWarning request={request} />
 </div>
 </div>
 <span
 className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${statusTone(
 request.status
 )}`}
 >
 {request.status}
 </span>
 </div>
 </div>
 )
 })
 )}
 </div>
 </SwitchRequestSection>

 <SwitchRequestSection
 title="Tidslinje"
 description="Senaste händelser och utskick för leverantörsbytet."
 >
 <div className="space-y-3">
 {switchTimeline.length === 0 ? (
 <div className="rounded-3xl border border-dashed border-slate-300 px-4 py-6 text-sm text-slate-700 ">
 Ingen historik ännu.
 </div>
 ) : (
 switchTimeline.slice(0, 12).map((entry) => (
 <div
 key={entry.id}
 className="rounded-3xl border border-slate-200 bg-white px-4 py-4 shadow-sm "
 >
 <div className="flex flex-wrap items-start justify-between gap-3">
 <div>
 <div className="text-sm font-semibold text-slate-900 ">
 <StaffText value={entry.title} technical={isPlatformAdmin} />
 </div>
 <div className="mt-1 text-sm text-slate-700 ">
 <StaffText value={entry.description} technical={isPlatformAdmin} />
 </div>
 </div>
 <div className="text-sm text-slate-700 ">
 {formatDateTime(entry.occurredAt)}
 </div>
 </div>
 </div>
 ))
 )}
 </div>
 </SwitchRequestSection>
 </section>
 )
}
