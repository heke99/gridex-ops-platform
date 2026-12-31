import { OperationFailure } from '@/components/admin/OperationFailure'
import { withEarlyStartEvidence } from '@/lib/customer-legal/earlyStartRequest'
import SwitchWithdrawalWarning from '@/components/admin/customers/SwitchWithdrawalWarning'
import SupplierSwitchBusinessView, { SupplierSwitchRetryFields, supplierSwitchRequestTypeLabel } from '@/components/admin/customers/SupplierSwitchBusinessView'
import { canPresentAdminAction, canPresentAdminLink } from '@/lib/admin/actionPresentation'
import { MASTERDATA_PERMISSIONS } from '@/lib/admin/masterdataPermissions'
import PrepareZ03Form from '@/components/admin/customers/PrepareZ03Form'
import PrepareSwitchOutboundForm from '@/components/admin/customers/PrepareSwitchOutboundForm'
import CustomerName from '@/components/admin/CustomerName'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import AdminHeader from '@/components/admin/AdminHeader'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { SwitchStartConfirmation } from './SwitchStartConfirmation'
import { expiredNormalStart } from '@/lib/operations/retrySwitchStart'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { readResult } from '@/lib/read-models/readResult'
import { readConfirmedMarketStarts } from '@/lib/operations/readyBulkCandidates'
import { readWritableSwitchCompanyIds } from '@/lib/operations/switchCompanyWriteScope'
import { readSwitchActivationCompanyIds } from '@/lib/operations/switchActivationAuthority'
import { canEditManualSwitchStatus, canRetrySwitchOutboundStatus, manualSwitchStatusOptions } from '@/lib/operations/manualSwitchStatus'
import { getVerifiedSupplierSwitchActivationReadiness } from '@/lib/operations/supplierSwitchActivation'
import { listMeteringPointsBySiteIds, listGridOwners } from '@/lib/masterdata/db'
import {
 listPowersOfAttorneyByCustomerId,
 listSupplierSwitchEventsByRequestIds,
} from '@/lib/operations/db'
import { evaluateSwitchRequestReadiness, switchPreparation } from '@/lib/operations/switchRequestReadiness'
import {
 explainWhySwitchIsStuck,
 getSwitchLifecycle,
 summarizeDispatchAttempt,
 summarizeReadinessIssues,
} from '@/lib/operations/controlTower'
import { ManualOutboundDeliveryForm } from '@/components/admin/outbound/ManualOutboundDeliveryForm'
import { listOutboundDispatchEventsByRequestIds } from '@/lib/cis/db'
import {
 updateOutboundRequestStatusAction,
} from '@/app/admin/cis/actions'
import {
 finalizeSupplierSwitchExecutionAction,
 retryOutboundFromSwitchDetailAction,
 updateSupplierSwitchStatusFromAdminAction,
 validateSupplierSwitchBeforeProcessingAction,
} from '@/app/admin/operations/actions'
import {
 sendEdielMessageAction,
} from '@/app/admin/ediel/actions'
import type { OutboundDispatchEventRow, OutboundRequestRow } from '@/lib/cis/types'
import type {
 SupplierSwitchEventListRow,
 SupplierSwitchRequestRow,
} from '@/lib/operations/types'
import type { CustomerSiteRow, MeteringPointRow, GridOwnerRow } from '@/lib/masterdata/types'
import { switchMessageColumns, type TimelineMessage } from '@/lib/ediel/sessionMessageColumns'
import { formatStatusLabel } from '@/lib/ui/format'
import { readFirstZ03ResendState } from '@/lib/ediel/production/firstZ03Consent'
import RejectedSwitchPanel from '@/components/admin/operations/RejectedSwitchPanel'
import { readSwitchRejection } from '@/lib/operations/rejectionReasons'
import { switchRejectedByAck } from '@/lib/operations/types'
import { CHANGED_DETAILS_HREF, canGiveSwitchNotice, canSendChangedDetails, plainDirection, plainMessageName, switchNoticeLabel } from '@/lib/operations/switchNotice'
import SwitchFollowUp from '@/components/admin/operations/SwitchFollowUp'
import { readMoveInWatch } from '@/lib/ediel/operations/moveInWatch'
import SwitchT24Panel, { readSwitchT24Observation } from '@/components/admin/operations/SwitchT24Panel'
import BilateralSwitchPanel from '@/components/admin/operations/BilateralSwitchPanel'
import { readBilateralSwitchChoice } from '@/lib/ediel/production/bilateralAgreements'
import Z03InvoiceePanel, { readZ03InvoiceeForSwitch } from '@/components/admin/operations/Z03InvoiceePanel'
import { readSwitchT24Timeline } from '@/lib/ediel/operations/switchT24Watch'

export const dynamic = 'force-dynamic'

type SwitchMessage = TimelineMessage & { switch_request_id: string | null }

type PageProps = {
 params: Promise<{ id: string }>
}

type ValidationSnapshotView = {
 validatedAt: string | null
 validatedBy: string | null
 isReady: boolean | null
 issueCodes: string[]
 issueCount: number
 matchedMeterPointId: string | null
 latestPowerOfAttorneyStatus: string | null
 siteStatus: string | null
 priceAreaCode: string | null
}

type TimelineEntry = {
 id: string
 occurredAt: string
 source: 'switch_request' | 'switch_event' | 'outbound' | 'utskick_event' | 'ediel_message'
 title: string
 description: string
 status: string
}

function readValidationSnapshot(
 snapshot: SupplierSwitchRequestRow['validation_snapshot']
): ValidationSnapshotView {
 const source =
 snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
 ? snapshot
 : {}

 const issueCodesRaw = source.issueCodes
 const issueCodes = Array.isArray(issueCodesRaw)
 ? issueCodesRaw.filter((value): value is string => typeof value === 'string')
 : []

 const issueCountRaw = source.issueCount

 return {
 validatedAt: typeof source.validatedAt === 'string' ? source.validatedAt : null,
 validatedBy: typeof source.validatedBy === 'string' ? source.validatedBy : null,
 isReady: typeof source.isReady === 'boolean' ? source.isReady : null,
 issueCodes,
 issueCount:
 typeof issueCountRaw === 'number'
 ? issueCountRaw
 : issueCodes.length,
 matchedMeterPointId:
 typeof source.matchedMeterPointId === 'string'
 ? source.matchedMeterPointId
 : null,
 latestPowerOfAttorneyStatus:
 typeof source.latestPowerOfAttorneyStatus === 'string'
 ? source.latestPowerOfAttorneyStatus
 : null,
 siteStatus: typeof source.siteStatus === 'string' ? source.siteStatus : null,
 priceAreaCode:
 typeof source.priceAreaCode === 'string' ? source.priceAreaCode : null,
 }
}

function formatDateTime(value: string | null | undefined): string {
 if (!value) return '—'
 return new Intl.DateTimeFormat('sv-SE', {
 dateStyle: 'medium',
 timeStyle: 'short',
 }).format(new Date(value))
}

function tone(status: string): string {
 if (['completed', 'accepted', 'acknowledged', 'validated', 'received'].includes(status)) {
 return 'bg-emerald-100 text-emerald-700 '
 }

 if (['failed', 'rejected', 'cancelled', 'blocked'].includes(status)) {
 return 'bg-red-100 text-red-700 '
 }

 if (['submitted', 'sent'].includes(status)) {
 return 'bg-emerald-100 text-emerald-700 '
 }

 return 'bg-amber-100 text-amber-700 '
}

function siteName(site: CustomerSiteRow | null): string {
 return site?.site_name ?? site?.id ?? '—'
}

function meteringPointName(point: MeteringPointRow | null): string {
 return point?.meter_point_id ?? point?.id ?? '—'
}

function gridOwnerName(owner: GridOwnerRow | null): string {
 return owner?.name ?? owner?.id ?? '—'
}

function edielOccurredAt(message: TimelineMessage): string {
 return (
 message.message_received_at ??
 message.message_sent_at ??
 message.acknowledged_at ??
 message.failed_at ??
 message.created_at
 )
}

function buildTimeline(params: {
 request: SupplierSwitchRequestRow
 switchEvents: SupplierSwitchEventListRow[]
 outboundRequest: OutboundRequestRow | null
 outboundDispatchEvents: OutboundDispatchEventRow[]
 edielMessages: TimelineMessage[]
}): TimelineEntry[] {
 const rows: TimelineEntry[] = []

 rows.push({
 id: `request:${params.request.id}`,
 occurredAt:
 params.request.completed_at ??
 params.request.failed_at ??
 params.request.submitted_at ??
 params.request.created_at,
 source: 'switch_request',
 title: "Begäran om leverantörsbyte",
 description: `${supplierSwitchRequestTypeLabel(params.request.request_type)} · ${formatStatusLabel(params.request.status)}`,
 status: params.request.status,
 })

 for (const event of params.switchEvents) {
 rows.push({
 id: `switch-event:${event.id}`,
 occurredAt: event.created_at,
 source: 'switch_event',
 title: 'Händelse för bytet',
 description: event.message ?? `${event.event_type} · ${event.event_status}`,
 status: event.event_status,
 })
 }

 if (params.outboundRequest) {
 rows.push({
 id: `outbound:${params.outboundRequest.id}`,
 occurredAt:
 params.outboundRequest.acknowledged_at ??
 params.outboundRequest.failed_at ??
 params.outboundRequest.sent_at ??
 params.outboundRequest.prepared_at ??
 params.outboundRequest.queued_at ??
 params.outboundRequest.created_at,
 source: 'outbound',
 title: "Utskick",
 description: `${params.outboundRequest.request_type} · ${params.outboundRequest.channel_type}`,
 status: params.outboundRequest.status,
 })
 }

 for (const message of params.edielMessages) {
 rows.push({
 id: `ediel:${message.id}`,
 occurredAt: edielOccurredAt(message),
 source: 'ediel_message',
 title: plainMessageName(message),
 description: `${plainDirection(message.direction)} · ${formatStatusLabel(message.status)}`,
 status: message.status,
 })
 }

 for (const event of params.outboundDispatchEvents) {
 rows.push({
 id: `utskick-event:${event.id}`,
 occurredAt: event.created_at,
 source: 'utskick_event',
 title: 'Händelse för utskick',
 description: event.message ?? `${event.event_type} · ${event.event_status}`,
 status: event.event_status,
 })
 }

 return rows.sort(
 (a, b) =>
 new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()
 )
}

export default async function LeverantörsbyteDetailPage({ params }: PageProps) {
 const access = await requireAdminPageKeyAccess('operations.switches')
 const tenantScope = await resolveAdminTenantReadScope(access)

 const { id } = await params
 const supabase = await createSupabaseServerClient()

 const {
 data: { user },
 } = await supabase.auth.getUser()

 let requestRead = supabase.from('supplier_switch_requests').select('*').eq('id', id)
 if (!tenantScope.isPlatformAdmin) {
  if (!tenantScope.companyId) notFound()
  requestRead = requestRead.eq('company_id', tenantScope.companyId)
 }
 const requestQuery = await requestRead.maybeSingle()

 if (requestQuery.error) throw requestQuery.error
 const request = (requestQuery.data as SupplierSwitchRequestRow | null) ?? null

 if (!request || request.id !== id.toLowerCase()) {
 notFound()
 }

 const requestCompanyId = typeof request.company_id === 'string' ? request.company_id : null
 if (!tenantScope.isPlatformAdmin && (!requestCompanyId || requestCompanyId !== tenantScope.companyId)) {
 notFound()
 }

 const [
 siteQuery,
 gridOwners,
 outboundQuery,
 switchEvents,
 powersOfAttorney,
 edielMessagesQuery,
 ] = await Promise.all([
 supabase
 .from('customer_sites')
 .select('*')
 .eq('id', request.site_id)
 .maybeSingle(),
 listGridOwners(supabase, { companyId: requestCompanyId }),
 requestCompanyId ? supabase
 .from('outbound_requests')
 .select('*')
 .eq('company_id', requestCompanyId)
 .eq('customer_id', request.customer_id)
 .eq('site_id', request.site_id)
 .eq('request_type', 'supplier_switch')
 .eq('source_type', 'supplier_switch_request')
 .eq('source_id', request.id)
 .order('created_at', { ascending: false })
 .order('id', { ascending: false })
 .limit(1)
 .maybeSingle() : null,
 tenantScope.isPlatformAdmin ? listSupplierSwitchEventsByRequestIds(supabase, [request.id]) : [],
 listPowersOfAttorneyByCustomerId(supabase, request.customer_id, { companyId: requestCompanyId }),
 tenantScope.isPlatformAdmin && requestCompanyId ? supabase
 .from('ediel_messages')
 .select(switchMessageColumns)
 .eq('company_id', requestCompanyId)
 .eq('switch_request_id', request.id)
 .order('created_at', { ascending: false }) : null,
 ])

 if (siteQuery.error) throw siteQuery.error
 if (outboundQuery?.error) throw outboundQuery.error

 const siteRow = siteQuery.data as CustomerSiteRow | null
 const site = siteRow?.company_id === requestCompanyId && siteRow?.customer_id === request.customer_id ? siteRow : null
 const customerHref = site
   && canPresentAdminLink(access, { anyOf: ['customers.read', 'masterdata.read'] })
   && canPresentAdminLink(access, { anyOf: ['customers.read', 'contracts.read', 'contracts.write'] })
   ? `/admin/customers/${request.customer_id}`
   : null

 const meteringPoints = await listMeteringPointsBySiteIds(
 supabase,
 site ? [site.id] : []
 )

 const meteringPoint =
 meteringPoints.find((point) => point.id === request.metering_point_id) ?? null

 const gridOwner =
 gridOwners.find((owner) => owner.id === request.grid_owner_id) ?? null

 const now = new Date()
 const result = site ? await evaluateSwitchRequestReadiness(supabase, {
   request, site, meteringPoints, powersOfAttorney, now,
 }) : null
 const readiness = result?.readiness ?? null
 const outboundRequest = (outboundQuery?.data as OutboundRequestRow | null) ?? null
 if (edielMessagesQuery?.error) throw edielMessagesQuery.error
 const edielMessages = ((edielMessagesQuery?.data as SwitchMessage[] | null) ?? [])
   .filter(message => message.company_id === requestCompanyId && message.switch_request_id === request.id)
 const preparation = switchPreparation(request, outboundRequest,
   edielMessages.some(message => message.direction === 'outbound' && message.message_code === 'Z03'))
 const canQueue = access.permissions.includes('switching.write') && Boolean(requestCompanyId)
   && (await readWritableSwitchCompanyIds(supabase, [requestCompanyId])).has(requestCompanyId ?? '')
 const canPrepareInitial = canQueue && preparation.initial && readiness?.isReady
 const marketStarts = request.status === 'accepted' ? await readResult(
 () => readConfirmedMarketStarts(supabase, [request]),
 { definitionVersion: 'supplier_switch_confirmed_market_start_v1', errorCode: 'SWITCH_MARKET_START_UNAVAILABLE' },
 ) : null
 const activation = marketStarts ? getVerifiedSupplierSwitchActivationReadiness(
 request, marketStarts.kind === 'unavailable' ? undefined : marketStarts.data.get(request.id.toLowerCase()) ?? null, now,
 ) : null
 const lifecycle = getSwitchLifecycle({
 activation,
 request,
 readiness,
 outboundRequest: preparation.queuedOnly ? null : outboundRequest,
 })

 const canActivate = Boolean(requestCompanyId && site && activation?.ready
   && lifecycle.stage === 'ready_to_execute'
   && await canPresentAdminAction([MASTERDATA_PERMISSIONS.WRITE])
   && (await readSwitchActivationCompanyIds(supabase, access.userId, [requestCompanyId])).has(requestCompanyId))

 const canUpdateManualStatus = requestCompanyId !== null
   && canEditManualSwitchStatus(request.status)
   && (tenantScope.isPlatformAdmin || access.permissions.includes(MASTERDATA_PERMISSIONS.WRITE))
   && await canPresentAdminAction([MASTERDATA_PERMISSIONS.WRITE])
   && (await readWritableSwitchCompanyIds(supabase, [requestCompanyId])).has(requestCompanyId)

 const retrySelection = canUpdateManualStatus
   && requestCompanyId && !request.lifecycle_blocked && !request.paused_at && request.updated_at
   && !request.inbound_z04_message_id && !request.outbound_z03_message_id
   && outboundRequest && outboundRequest.updated_at && canRetrySwitchOutboundStatus(outboundRequest.status)
   && !outboundRequest.sent_at && !outboundRequest.acknowledged_at && outboundRequest.attempts_count === 0
   && !outboundRequest.response_payload?.edielMessageId
   && !edielMessages.some(message => message.direction === 'outbound'
      && (message.outbound_request_id === outboundRequest.id
        || (message.message_family === 'PRODAT' && message.message_code === 'Z03')))
   ? {
      companyId: requestCompanyId, customerId: request.customer_id,
      switchId: request.id, switchStatus: request.status, switchUpdatedAt: request.updated_at,
      outboundId: outboundRequest.id, outboundStatus: outboundRequest.status, outboundUpdatedAt: outboundRequest.updated_at,
     }
   : null

 // J01: T24-stegen för bolagets eget byte, med registrering för switching.write.
 const hasOwnZ03 = Boolean(request.outbound_z03_message_id)
 const watch = await readMoveInWatch(request)
 const t24Panel = <>
   {watch && <section className="space-y-2 rounded-lg border border-sky-300 bg-sky-50 p-4 text-sm text-slate-950">
     <h2 className="font-semibold">Inflyttningen bevakas</h2>
     <p>Nätägaren har tagit emot anmälan. Invänta nätägarens besked och läs mejl från nätägaren om bevakning eller avslag.</p>
     {watch.from && watch.until && <p>Ordinarie startintervall är {watch.from} till och med {watch.until}. Vid nyanslutning kan bevakningen pågå i upp till 14 månader från begärd start.</p>}
     <p>{watch.status === 'cancel' ? 'Avtalet gäller inte längre. Återta anmälan hos nätägaren.'
       : watch.status === 'review' ? 'Kontrollera avtalet manuellt. Om det inte längre gäller ska du återta anmälan hos nätägaren.'
       : 'Avtalet är signerat eller aktivt. Följ upp att det fortsätter gälla under bevakningen.'}</p>
   </section>}
   <SwitchFollowUp originalId={request.outbound_z03_message_id ?? null} companyId={requestCompanyId} requestId={request.id} canRecord={access.permissions.includes('switching.write')} />
   <SwitchT24Panel companyId={requestCompanyId} switchRequestId={request.id} originalMessageId={request.outbound_z03_message_id ?? null}
   canRecord={access.permissions.includes('switching.write')} observed={await readSwitchT24Observation(requestCompanyId, request.id, hasOwnZ03)}
   timeline={hasOwnZ03 ? await readSwitchT24Timeline(requestCompanyId, request.id) : null} />
 </>

 const rejectedPanel = requestCompanyId && switchRejectedByAck(request) ? <RejectedSwitchPanel switchRequestId={request.id}
   reasons={await readSwitchRejection(requestCompanyId, request.id, request.outbound_z03_message_id ?? null)}
   customerHref={customerHref} startDate={request.requested_start_date}
   canResend={access.permissions.includes(MASTERDATA_PERMISSIONS.WRITE) && !request.paused_at && !request.lifecycle_blocked
     && (await readWritableSwitchCompanyIds(supabase, [requestCompanyId])).has(requestCompanyId)}
   superadmin={tenantScope.isPlatformAdmin}
   firstCustomer={await readFirstZ03ResendState(requestCompanyId, request.id).catch(() => null) === 'confirm'} /> : null

 const [warningRequest] = await withEarlyStartEvidence([request])
 const invoiceePanel = <Z03InvoiceePanel request={request} saved={await readZ03InvoiceeForSwitch(requestCompanyId, request)} canSave={access.permissions.includes('switching.write')} />

 // AV05: H kan bara väljas av den som får ändra bytet och har läst avtalen.
 const bilateralChoice = ['switching.write', 'communication.write', 'contracts.read', 'metering.write'].every(permission => access.permissions.includes(permission))
   ? await readBilateralSwitchChoice(requestCompanyId, request) : null
 const first = expiredNormalStart(request)
 const startPanel = first && request.requested_start_date && !preparation.hasMessage
   && ['contracts.write','switching.write'].every(key => access.permissions.includes(key))
   && result?.plan?.review && request.requested_start_date === result.plan.date
   ? <SwitchStartConfirmation id={request.id} first={first} previous={request.requested_start_date} /> : null
 const bilateralPanel = bilateralChoice ? <BilateralSwitchPanel key={String(bilateralChoice.chosen)} switchRequestId={request.id} chosen={bilateralChoice.chosen} /> : null

 if (!tenantScope.isPlatformAdmin) {
   return <><SwitchWithdrawalWarning request={warningRequest} /><SupplierSwitchBusinessView
     request={{
       id: request.id,
       customer_id: request.customer_id,
       request_type: request.request_type,
       status: request.status,
       current_supplier_name: request.current_supplier_name,
       incoming_supplier_name: request.incoming_supplier_name,
       requested_start_date: request.requested_start_date,
       confirmed_start_date: request.confirmed_start_date,
       power_of_attorney_id: request.power_of_attorney_id,
       authorization_document_id: request.authorization_document_id,
       completed_at: request.completed_at,
       paused_at: request.paused_at,
       lifecycle_blocked: request.lifecycle_blocked,
     }}
     site={site}
     customerHref={customerHref}
     gridOwner={gridOwner}
     readiness={readiness}
     outboundRequest={outboundRequest ? { id: outboundRequest.id, status: outboundRequest.status, sent_at: outboundRequest.sent_at } : null}
     retrySelection={retrySelection}
     stage={lifecycle.stage}
     activation={activation}
     canActivate={canActivate}
     canManage={access.permissions.includes(MASTERDATA_PERMISSIONS.WRITE)}
     canQueue={canQueue}
     preparation={preparation}
     recalculatedDate={preparation.initial && result?.plan?.change && result.plan.date !== request.requested_start_date ? result.plan.date : null}
   /><div className="px-8 pb-8">{rejectedPanel}{startPanel}{bilateralPanel}{invoiceePanel}{t24Panel}</div></>
 }

 const outboundDispatchEvents = outboundRequest ? await listOutboundDispatchEventsByRequestIds([outboundRequest.id]) : []

 const stuckReason = explainWhySwitchIsStuck({
 activation,
 request,
 readiness,
 outboundRequest,
 })

 const tidslinje = buildTimeline({
 request,
 switchEvents,
 outboundRequest,
 outboundDispatchEvents,
 edielMessages,
 })

 const validationSummary = readValidationSnapshot(request.validation_snapshot)

 const noticeLabel = switchNoticeLabel(request.request_type)
 const canGiveNotice = canGiveSwitchNotice(request, edielMessages)
 const hasNotice = edielMessages.some((row) => row.direction === 'outbound' && row.message_code === 'Z03' && row.status !== 'cancelled')
 const canSendChanges = canSendChangedDetails(request)

 return (
 <div className="min-h-screen">
 <AdminHeader
 title={supplierSwitchRequestTypeLabel(request.request_type)}
 subtitle="Tidslinje, utskick, validering och slutföring för ärendet."
 userEmail={user?.email ?? null}
 />

 <div className="space-y-6 p-8">
 <SwitchWithdrawalWarning request={warningRequest} />
  {rejectedPanel}{startPanel}{bilateralPanel}
 {invoiceePanel}
 {t24Panel}
 <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="flex flex-wrap items-start justify-between gap-4">
 <div>
 <div className="flex flex-wrap items-center gap-2">
 <span className={`rounded-full px-3 py-1 text-xs font-semibold ${tone(request.status)}`}>
 {formatStatusLabel(request.status)}
 </span>
 <span className={`rounded-full px-3 py-1 text-xs font-semibold ${tone(lifecycle.stage)}`}>
 {lifecycle.label}
 </span>
 <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 ">
 {supplierSwitchRequestTypeLabel(request.request_type)}
 </span>
 </div>

 <h1 className="mt-3 text-2xl font-semibold text-slate-950 ">
 Leverantörsbyteärende {request.id}
 </h1>

 <p className="mt-2 text-sm text-slate-700 ">
 Kund <CustomerName id={request.customer_id} /> · Anläggning {siteName(site)} · Mätpunkt{' '}
 {meteringPointName(meteringPoint)}
 </p>
 </div>

 <div className="flex flex-wrap gap-3">
 <Link
 href="/admin/operations/switches"
 className="rounded-2xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 "
 >
 Tillbaka till leverantörsbyten
 </Link>
 {customerHref ? <Link
 href={customerHref}
 className="rounded-2xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 "
 >
 Öppna kundkort
 </Link> : null}
 </div>
 </div>
 </section>

 <section className="grid gap-4 xl:grid-cols-5">
 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Flödesstatus</div>
 <div className="mt-2 text-lg font-semibold text-slate-950 ">
 {lifecycle.label}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 {lifecycle.reason}
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Varför sitter den fast</div>
 <div className="mt-2 text-sm font-semibold text-slate-950 ">
 {stuckReason}
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Senaste utskickförsök</div>
 <div className="mt-2 text-sm font-semibold text-slate-950 ">
 {summarizeDispatchAttempt(outboundRequest)}
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Beredskap</div>
 <div className="mt-2 text-sm font-semibold text-slate-950 ">
 {readiness ? (readiness.isReady ? 'Redo för byte' : 'Ej redo') : 'Kunde inte beräkna'}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 {readiness
 ? readiness.isReady
 ? 'Inget hindrar bytet.'
 : summarizeReadinessIssues(readiness)
 : 'Anläggning saknas eller kunde inte läsas.'}
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm text-slate-700 ">Senaste validering</div>
 <div className="mt-2 text-sm font-semibold text-slate-950 ">
 {validationSummary.isReady === null
 ? 'Inte körd ännu'
 : validationSummary.isReady
 ? 'Redo för hantering'
 : 'Kräver granskning'}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 {validationSummary.validatedAt
 ? `${formatDateTime(validationSummary.validatedAt)} · ${validationSummary.issueCount} avvikelser`
 : 'Ingen kontroll har gjorts ännu.'}
 </div>
 </div>
 </section>

 <section className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
 <div className="space-y-6">
 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <h2 className="text-lg font-semibold text-slate-950 ">
 Ärendedetaljer
 </h2>

 <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Nuvarande leverantör</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {request.current_supplier_name ?? '—'}
 </div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Inkommande leverantör</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {request.incoming_supplier_name}
 </div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Nätägare</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {gridOwnerName(gridOwner)}
 </div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Startdatum</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {request.requested_start_date ?? '—'}
 </div>
 </div>
 </div>

 <div className="mt-5 grid gap-3 md:grid-cols-2">
 <div className="rounded-2xl border border-slate-200 p-4 ">
 <div className="text-sm font-semibold text-slate-900 ">
 Tidsstämplar
 </div>
 <div className="mt-3 space-y-2 text-sm text-slate-700 ">
 <div>Skapad: <span className="font-medium">{formatDateTime(request.created_at)}</span></div>
 <div>Inskickad: <span className="font-medium">{formatDateTime(request.submitted_at)}</span></div>
 <div>Slutförd: <span className="font-medium">{formatDateTime(request.completed_at)}</span></div>
 <div>Misslyckad: <span className="font-medium">{formatDateTime(request.failed_at)}</span></div>
 </div>
 </div>

 <div className="rounded-2xl border border-slate-200 p-4 ">
 <div className="text-sm font-semibold text-slate-900 ">
 Identifierare
 </div>
 <div className="mt-3 space-y-2 text-sm text-slate-700 ">
 <div>Kund: <span className="font-medium"><CustomerName id={request.customer_id} /></span></div>
 <div>Anläggningens id: <span className="font-medium">{request.site_id}</span></div>
 <div>Mätpunktens id: <span className="font-medium">{request.metering_point_id}</span></div>
 <div>Extern referens: <span className="font-medium">{request.external_reference ?? '—'}</span></div>
 </div>
 </div>
 </div>

 {request.failure_reason ? (
 <div className="mt-5 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700 ">
 <OperationFailure reason={request.failure_reason} kind="switch" />
 </div>
 ) : null}
 {request.pause_reason ? (
 <div className="mt-5 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
 <OperationFailure reason={request.pause_reason} kind="pause" />
 </div>
 ) : null}
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="flex flex-wrap items-start justify-between gap-4">
 <div>
 <h2 className="text-lg font-semibold text-slate-950 ">
 Kontroll före utskick
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 Kontrollerar uppgifterna i ärendet och sparar resultatet innan ärendet går vidare.
 </p>
 </div>

 <form action={validateSupplierSwitchBeforeProcessingAction}>
 <input type="hidden" name="request_id" value={request.id} />
 <button className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white ">
 {request.status === 'draft'
 ? 'Kontrollera och markera redo'
 : 'Kontrollera igen'}
 </button>
 </form>
 </div>

 <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Resultat</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {validationSummary.isReady === null
 ? 'Inte körd ännu'
 : validationSummary.isReady
 ? 'Redo för hantering'
 : 'Kräver granskning'}
 </div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Validerad</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {validationSummary.validatedAt
 ? formatDateTime(validationSummary.validatedAt)
 : '—'}
 </div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Antal avvikelser</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {validationSummary.issueCount}
 </div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Kontrollerad mätpunkt</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {validationSummary.matchedMeterPointId ?? '—'}
 </div>
 </div>
 </div>

 <div className="mt-5 grid gap-3 md:grid-cols-2">
 <div className="rounded-2xl border border-slate-200 p-4 ">
 <div className="text-sm font-semibold text-slate-900 ">
 Kontrollerade uppgifter
 </div>
 <div className="mt-3 space-y-2 text-sm text-slate-700 ">
 <div>Anläggningsstatus: <span className="font-medium">{validationSummary.siteStatus ?? '—'}</span></div>
 <div>Prisområde: <span className="font-medium">{validationSummary.priceAreaCode ?? '—'}</span></div>
 <div>Fullmakt: <span className="font-medium">{validationSummary.latestPowerOfAttorneyStatus ?? '—'}</span></div>
 <div>Just nu: <span className="font-medium">{readiness ? (readiness.isReady ? 'Redo för hantering' : 'Kräver granskning') : '—'}</span></div>
 </div>
 </div>

 <div className="rounded-2xl border border-slate-200 p-4 ">
 <div className="text-sm font-semibold text-slate-900 ">
 Valideringsresultat
 </div>
 <div className="mt-3 text-sm text-slate-700 ">
 {!readiness ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-amber-900">Anläggningen saknas eller kunde inte läsas. Uppgifterna behöver kontrolleras.</p> : !readiness.isReady ? (
 <div className="space-y-2">
 {readiness.issues.map((issue) => (
 <div key={issue.code} className="rounded-2xl bg-red-50 px-3 py-2 text-red-700 ">
 <div className="font-medium">{issue.title}</div>
 <div className="mt-1 text-xs">{issue.description}</div>
 </div>
 ))}
 </div>
 ) : (
 <div className="rounded-2xl bg-emerald-50 px-3 py-2 text-emerald-700 ">
 Inget hindrar ärendet. Det kan gå vidare.
 </div>
 )}
 </div>
 </div>
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="flex flex-wrap items-start justify-between gap-4">
 <div>
 <h2 className="text-lg font-semibold text-slate-950 ">
 Slutför leverantörsbyte
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 Slutför leverantörsbytet internt. Anläggningen får ny aktuell leverantör, mätpunkten synkas och ärendet markeras som klart.
 </p>
 </div>

 {canActivate ? (
 <form action={finalizeSupplierSwitchExecutionAction}>
 <input type="hidden" name="request_id" value={request.id} />
 <button className="rounded-2xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700">
 Slutför byte nu
 </button>
 </form>
 ) : (
 <span className="rounded-2xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 ">
 {activation?.code === 'lifecycle_held'
   ? activation.reason
   : lifecycle.stage === 'ready_to_execute'
   ? 'Aktivering är inte tillgänglig för ditt konto i detta bolag.'
   : 'Väntar på kvalificerad bekräftelse och uppnådd leveransstart'}
 </span>
 )}
 </div>

 <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Aktuell flödesstatus</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {lifecycle.label}
 </div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Ärendestatus</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {formatStatusLabel(request.status)}
 </div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Utskicksstatus</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {outboundRequest?.status ?? "Inget utskick"}
 </div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Ny leverantör på anläggningen</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {request.incoming_supplier_name}
 </div>
 </div>
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="flex items-center justify-between gap-4">
 <h2 className="text-lg font-semibold text-slate-950 ">
 Utskick
 </h2>

 <Link
 href="/admin/outbound"
 className="text-sm font-medium text-slate-700 underline-offset-4 hover:underline "
 >
 Öppna utskick
 </Link>
 </div>

 {!outboundRequest ? (
 <div className="mt-5 rounded-2xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-700 ">
 Inget utskick finns ännu för det här leverantörsbytet.
 <div className="mt-4">
 {canPrepareInitial || (!preparation.normal && !preparation.hasMessage) ? (
 <PrepareSwitchOutboundForm requestId={request.id} initial={preparation.initial} label="Förbered utskick nu" className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white" />
 ) : null}
 </div>
 </div>
 ) : (
 <div className="mt-5 space-y-5">
 <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Status</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {formatStatusLabel(outboundRequest.status)}
 </div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Kanal</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {outboundRequest.channel_type}
 </div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Sändningsväg</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {outboundRequest.communication_route_id ? 'Vald' : 'Saknas'}
 </div>
 </div>

 <div className="rounded-2xl bg-slate-50 px-4 py-3 text-sm ">
 <div className="text-slate-700 ">Försök</div>
 <div className="mt-1 font-medium text-slate-900 ">
 {outboundRequest.attempts_count}
 </div>
 </div>
 </div>

 <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
 {canPrepareInitial ? (
 <PrepareSwitchOutboundForm requestId={request.id} initial label="Förbered utskick" className="w-full rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white" />
 ) : outboundRequest.status === 'queued' && !preparation.queuedOnly ? (
 <form action={updateOutboundRequestStatusAction}>
 <input type="hidden" name="outbound_request_id" value={outboundRequest.id} />
 <input type="hidden" name="customer_id" value={request.customer_id} />
 <input type="hidden" name="original_status" value={outboundRequest.status} />
 <input type="hidden" name="status" value="prepared" />
 <input type="hidden" name="dispatch_step" value="prepare" />
 <button className="w-full rounded-2xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 ">
 Förbered
 </button>
 </form>
 ) : null}

 <ManualOutboundDeliveryForm
   request={outboundRequest}
   action={updateOutboundRequestStatusAction}
   linkedOriginal={edielMessages.some(message => message.direction === 'outbound'
     && (message.outbound_request_id === outboundRequest.id
       || (message.message_family === 'PRODAT' && message.message_code === 'Z03')))}
 />

 {retrySelection ? (
 <form action={retryOutboundFromSwitchDetailAction}>
 <SupplierSwitchRetryFields selection={retrySelection} />
 <button className="w-full rounded-2xl border border-red-300 px-4 py-2.5 text-sm font-semibold text-red-700 ">
 Försök skicka igen
 </button>
 </form>
 ) : null}
 </div>

 {outboundRequest.failure_reason ? (
 <div className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700 ">
 <OperationFailure reason={outboundRequest.failure_reason} kind="message" />
 </div>
 ) : null}
 </div>
 )}
 </div>

 {canGiveNotice || canSendChanges ? (
 <section aria-label="Skicka till nätägaren" className="rounded-3xl border border-emerald-200 bg-emerald-50/70 p-6 shadow-sm ">
 <h2 className="text-lg font-semibold text-slate-950 ">
 Skicka till nätägaren
 </h2>
 {canGiveNotice ? (
 <PrepareZ03Form className="mt-4">
 <input type="hidden" name="switchRequestId" value={request.id} />
 <input type="hidden" name="forceRegenerate" value="true" />
 <p className="text-sm text-slate-700 ">
 {hasNotice
 ? 'Anmälan är skapad men inte skickad. Har uppgifterna ändrats kan du göra om den.'
 : 'Kontrollera uppgifterna i ärendet innan du gör anmälan.'}
 </p>
 <button className="mt-4 rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white ">
 {noticeLabel}
 </button>
 </PrepareZ03Form>
 ) : null}
 {canSendChanges ? (
 <div className="mt-4">
 <p className="text-sm text-slate-700 ">
 Har kundens uppgifter ändrats? Nätägaren behöver få veta det.
 </p>
 <Link href={CHANGED_DETAILS_HREF} className="mt-4 inline-block rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 ">
 Skicka ändrade uppgifter
 </Link>
 </div>
 ) : null}
 </section>
 ) : null}

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="flex items-center justify-between gap-4">
 <h2 className="text-lg font-semibold text-slate-950 ">
 Kopplade meddelanden
 </h2>

 </div>

 <div className="mt-5 space-y-4">
 {edielMessages.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-700 ">
 Inga meddelanden ännu.
 </div>
 ) : (
 edielMessages.map((message) => (
 <div
 key={message.id}
 className="rounded-2xl border border-slate-200 p-4 "
 >
 <div className="flex flex-wrap items-center justify-between gap-3">
 <div>
 <div className="flex flex-wrap items-center gap-2">
 <span className={`rounded-full px-3 py-1 text-xs font-semibold ${tone(message.status)}`}>
 {formatStatusLabel(message.status)}
 </span>
 <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 ">
 {plainDirection(message.direction)}
 </span>
 </div>
 <div className="mt-3 text-sm font-semibold text-slate-900 ">
 {plainMessageName(message)}
 </div>
 <div className="mt-1 text-sm text-slate-700 ">
 Ref: {message.external_reference ?? '—'} · Version {message.message_version ?? '—'}
 </div>
 </div>

 <div className="text-right text-xs text-slate-700 ">
 <div>{formatDateTime(edielOccurredAt(message))}</div>
 <div className="mt-1 break-all">{message.id}</div>
 </div>
 </div>

 <div className="mt-4 grid gap-2 text-sm text-slate-700 md:grid-cols-2">
 <div>Avsändare: <span className="font-medium">{message.sender_ediel_id ?? '—'}</span></div>
 <div>Mottagare: <span className="font-medium">{message.receiver_ediel_id ?? '—'}</span></div>
 <div>Meddelandereferens: <span className="font-medium">{message.interchange_reference ?? '—'}</span></div>
 <div>Transaktionsreferens: <span className="font-medium">{message.transaction_reference ?? '—'}</span></div>
 </div>

 <div className="mt-4 flex flex-wrap gap-2">
 <Link
 href={`/admin/messages/${message.id}`}
 className="rounded-2xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 "
 >
 Öppna meddelande
 </Link>

 {['draft', 'prepared', 'queued'].includes(message.status) ? (
 <form action={sendEdielMessageAction}>
 <input type="hidden" name="edielMessageId" value={message.id} />
 <button className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white ">
 Skicka nu
 </button>
 </form>
 ) : null}
 </div>
 </div>
 ))
 )}
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <h2 className="text-lg font-semibold text-slate-950 ">
 Tidslinje
 </h2>

 <div className="mt-5 space-y-3">
 {tidslinje.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-700 ">
 Ingen tidslinje ännu.
 </div>
 ) : (
 tidslinje.map((entry) => (
 <div
 key={entry.id}
 className="rounded-2xl border border-slate-200 p-4 "
 >
 <div className="flex flex-wrap items-center justify-between gap-3">
 <div>
 <div className="text-sm font-semibold text-slate-900 ">
 {entry.title}
 </div>
 <div className="mt-1 text-sm text-slate-700 ">
 {entry.description}
 </div>
 </div>

 <div className="text-right">
 <span className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${tone(entry.status)}`}>
 {formatStatusLabel(entry.status)}
 </span>
 <div className="mt-2 text-xs text-slate-700 ">
 {formatDateTime(entry.occurredAt)}
 </div>
 </div>
 </div>
 </div>
 ))
 )}
 </div>
 </div>
 </div>

 <div className="space-y-6">
 {canUpdateManualStatus ? (
 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <h2 className="text-lg font-semibold text-slate-950 ">
 Uppdatera bytets status
 </h2>

 <form
 action={updateSupplierSwitchStatusFromAdminAction}
 className="mt-5 space-y-3"
 >
 <input type="hidden" name="request_id" value={request.id} />
 <input type="hidden" name="expected_status" value={request.status} />
 <input type="hidden" name="expected_updated_at" value={request.updated_at} />

 <select
 name="status"
 aria-label="Status"
 defaultValue={request.status}
 className="h-11 w-full rounded-2xl border border-slate-300 px-4 text-sm "
 >
 {manualSwitchStatusOptions.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
 </select>

 <input aria-label="Extern referens"
 name="external_reference"
 defaultValue={request.external_reference ?? ''}
 placeholder="Extern referens"
 className="h-11 w-full rounded-2xl border border-slate-300 px-4 text-sm "
 />

 <textarea aria-label="Felorsak"
 name="failure_reason"
 defaultValue={request.failure_reason ?? ''}
 placeholder="Felorsak"
 rows={4}
 className="w-full rounded-2xl border border-slate-300 px-4 py-3 text-sm "
 />

 <button className="w-full rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white ">
 Spara bytets status
 </button>
 </form>
 </div>
 ) : null}

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <h2 className="text-lg font-semibold text-slate-950 ">
 Senaste händelser för bytet
 </h2>

 <div className="mt-5 space-y-3">
 {switchEvents.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-700 ">
 Inga händelser för bytet ännu.
 </div>
 ) : (
 switchEvents.slice(0, 8).map((event) => (
 <div
 key={event.id}
 className="rounded-2xl border border-slate-200 p-4 "
 >
 <div className="flex flex-wrap items-center justify-between gap-3">
 <span className={`rounded-full px-3 py-1 text-xs font-semibold ${tone(event.event_status)}`}>
 {event.event_status}
 </span>
 <span className="text-xs text-slate-700 ">
 {formatDateTime(event.created_at)}
 </span>
 </div>

 <div className="mt-3 text-sm font-medium text-slate-900 ">
 {event.event_type}
 </div>

 <div className="mt-1 text-sm text-slate-700 ">
 {event.message ?? '—'}
 </div>
 </div>
 ))
 )}
 </div>
 </div>

 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <h2 className="text-lg font-semibold text-slate-950 ">
 Händelser för utskick
 </h2>

 <div className="mt-5 space-y-3">
 {outboundDispatchEvents.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-700 ">
 Inga händelser för utskick ännu.
 </div>
 ) : (
 outboundDispatchEvents.map((event) => (
 <div
 key={event.id}
 className="rounded-2xl border border-slate-200 p-4 "
 >
 <div className="flex flex-wrap items-center justify-between gap-3">
 <span className={`rounded-full px-3 py-1 text-xs font-semibold ${tone(event.event_status)}`}>
 {event.event_status}
 </span>
 <span className="text-xs text-slate-700 ">
 {formatDateTime(event.created_at)}
 </span>
 </div>

 <div className="mt-3 text-sm font-medium text-slate-900 ">
 {event.event_type}
 </div>

 <div className="mt-1 text-sm text-slate-700 ">
 {event.message ?? '—'}
 </div>
 </div>
 ))
 )}
 </div>
 </div>
 </div>
 </section>
 </div>
 </div>
 )
}