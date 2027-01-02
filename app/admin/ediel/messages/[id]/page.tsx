import { edielMessageTypeLabel } from '@/lib/ediel/businessLabels'
import { formatSwedishTime } from '@/lib/time/swedishTime'
import { DiagnosticDetails, operatorLabel, operatorNotice, sendBlockerText } from '@/components/admin/ediel/OperatorFeedback'
import { missingS02DateWarning, s02SwitchWarning } from '@/lib/ediel/operations/s02SwitchWarning'
import { readBusinessAckStatusForDisplay, businessAckStatusPresentation } from '@/lib/ediel/inbound/businessAckReadModel'
// app/admin/ediel/messages/[id]/page.tsx

import { tenantReadCompanyId } from '@/lib/tenant/adminScope'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import ReceivedStructureReview from '@/components/admin/ediel/ReceivedStructureReview'
import EdielTransportCopiesPanel from '@/components/admin/ediel/EdielTransportCopiesPanel'
import EdielDeliveryReportsPanel from '@/components/admin/ediel/EdielDeliveryReportsPanel'
import { readAnswerTaskId } from '@/lib/ediel/answers/gridOwnerAnswer'
import EdielInboundCasesPanel from '@/components/admin/ediel/EdielInboundCasesPanel'
import ReceivedSeriesPanel from '@/components/admin/ediel/ReceivedSeriesPanel'
import { getEdielInboundCaseForMessage } from '@/lib/ediel/inboundCases'
import { isPlatformAdminContext, requirePlatformAdminAccess } from '@/lib/admin/guards'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import { getTenantLiveAccessForAdmin } from '@/lib/tenant/liveAccess'
import {
 getEdielMessageById,
 isAckEnqueueBlockedEvent,
 listEdielMessageEvents,
} from '@/lib/ediel/db'
import {
 getEdielRouteRuntimeByCommunicationRouteId,
 type ResolvedVersionWindow,
} from '@/lib/ediel/config'
import { messageVersionWindow } from '@/lib/ediel/adminMessageVersion'
import { CancelMessageForm } from './CancelMessageForm'
import {
 createAckDraftAction,
 createNegativeUtiltsResponseAction,
 processEdielOperationalMessageAction,
 recalculateInboundAckAction,
 sendEdielMessageAction,
} from '@/app/admin/ediel/actions'
import type { EdielMessageEventRow, EdielMessageRow } from '@/lib/ediel/types'
import { evaluateProdatPortalReadiness } from '@/lib/ediel/prodatPortalReadiness'
import { validateEdielSendContext } from '@/lib/ediel/sendContextConsistency'
import { EdielSendButton } from '@/components/admin/ediel/EdielSendButton'

export const dynamic = 'force-dynamic'

function tone(kind: 'emerald' | 'amber' | 'red' | 'slate'): string {
 if (kind === 'emerald') return 'bg-emerald-100 text-emerald-700'
 if (kind === 'amber') return 'bg-amber-100 text-amber-700'
 if (kind === 'red') return 'bg-red-100 text-red-700'
 return 'bg-slate-100 text-slate-700'
}

function badgeTone(
 status: string | null | undefined
): 'emerald' | 'amber' | 'red' | 'slate' {
 if (!status) return 'slate'
 if (
 [
 'acknowledged',
 'received',
 'aperak_received',
 'aperak_received_positive',
 'contrl_completed',
 'contrl_received',
 'utilts_err_received',
 'no_ack_required',
 'success',
 'info',
 ].includes(status)
 ) {
 return 'emerald'
 }
 if (
 [
 'queued',
 'prepared',
 'pending',
 'awaiting_contrl',
 'awaiting_aperak',
 'in_progress',
 'warning',
 ].includes(status)
 ) {
 return 'amber'
 }
 if (
 [
 'failed',
 'contrl_failed',
 'ack_overdue',
 'aperak_received_negative',
 'error',
 ].includes(status)
 ) {
 return 'red'
 }
 if (['sent', 'validated', 'parsed'].includes(status)) {
 return 'emerald'
 }
 return 'slate'
}

function Pill({ text, translate = false }: { text: string; translate?: boolean }) {
 return (
 <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${tone(badgeTone(text))}`}>
 {translate ? operatorLabel(text) : text}
 </span>
 )
}

function formatDate(value: string | null | undefined) {
 if (!value) return '—'
 const date = new Date(value)
 if (Number.isNaN(date.getTime())) return value
 return formatSwedishTime(date)
}

function JsonBlock({ value }: { value: unknown }) {
 return (
 <pre className="overflow-x-auto rounded-2xl bg-emerald-700 p-4 text-xs text-slate-100">
 {JSON.stringify(value ?? {}, null, 2)}
 </pre>
 )
}

function asStringArray(value: unknown): string[] {
 if (!Array.isArray(value)) return []
 return value.filter(
 (item): item is string => typeof item === 'string' && item.trim().length > 0
 )
}

function asRecord(value: unknown): Record<string, unknown> {
 if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
 return value as Record<string, unknown>
}

function stringOrNull(value: unknown): string | null {
 return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function getTenantResolutionDiagnostics(message: EdielMessageRow) {
 const parsedPayload = asRecord(message.parsed_payload)
 const validationReport = asRecord(message.validation_report)
 const tenantResolution = asRecord(parsedPayload.tenantResolution ?? validationReport.tenantResolution)
 const reasons = asStringArray(tenantResolution.reasons)
 const warnings = asStringArray(tenantResolution.warnings)

 return {
 status: stringOrNull(tenantResolution.status) ?? stringOrNull(message.tenant_resolution_status) ?? '—',
 companyId: stringOrNull(tenantResolution.companyId) ?? message.company_id ?? '—',
 transportEdielId: stringOrNull(tenantResolution.transportEdielId) ?? message.receiver_ediel_id ?? '—',
 marketActorEdielId: stringOrNull(tenantResolution.marketActorEdielId) ?? '—',
 receiverEdielId: stringOrNull(tenantResolution.receiverEdielId) ?? message.receiver_ediel_id ?? '—',
 receiverSubaddress: stringOrNull(tenantResolution.receiverSubaddress) ?? message.receiver_sub_address ?? '—',
 source: stringOrNull(tenantResolution.source) ?? '—',
 confidence: tenantResolution.confidence ?? '—',
 runtimeSource: stringOrNull(validationReport.runtimeTenantResolutionSource) ?? '—',
 reasons,
 warnings,
 raw: tenantResolution,
 }
}

function getDuplicateBlockEvents(events: EdielMessageEventRow[]): EdielMessageEventRow[] {
 return events.filter((event) => event.payload?.duplicateBlocked === true)
}

function getAckConflictEvents(events: EdielMessageEventRow[]): EdielMessageEventRow[] {
 return events.filter((event) => event.payload?.ackConflict === true)
}

function getIssueEvents(message: EdielMessageRow, events: EdielMessageEventRow[]): EdielMessageEventRow[] {
 return events.filter(
 (event) =>
 event.payload?.duplicateBlocked === true ||
 event.payload?.ackConflict === true ||
 s02SwitchWarning(message, event) !== null ||
 event.payload?.reason === 'UTILTS_E66_SG11_TIMESTAMP_QUANTITY_NOT_ALLOWED' ||
 isAckEnqueueBlockedEvent(event) ||
 event.event_status === 'error'
 )
}

function isUtiltsErrAckMessage(message: EdielMessageRow): boolean {
 return (
 String(message.message_family) === 'UTILTS_ERR' ||
 (String(message.message_family) === 'UTILTS' &&
 String(message.message_code ?? '').toUpperCase() === 'ERR')
 )
}

function getVersionDiagnostics(validationReport: Record<string, unknown>) {
 const acceptedInboundVersions = asStringArray(validationReport.acceptedInboundVersions)
 const inboundVersionAccepted = validationReport.inboundVersionAccepted === true
 const inboundVersionRejected = validationReport.inboundVersionAccepted === false
 const inboundVersionCheckDate =
 typeof validationReport.inboundVersionCheckDate === 'string'
 ? validationReport.inboundVersionCheckDate
 : null
 const versionErrors = asStringArray(validationReport.versionErrors)

 return {
 acceptedInboundVersions,
 inboundVersionAccepted,
 inboundVersionRejected,
 inboundVersionCheckDate,
 versionErrors,
 }
}

function getCodeListDiagnostics(validationReport: Record<string, unknown>) {
 const codeListErrors = asStringArray(validationReport.codeListErrors)
 const codeValidationErrors = asStringArray(validationReport.codeValidationErrors)
 const invalidCodes = asStringArray(validationReport.invalidCodes)

 return {
 codeListErrors,
 codeValidationErrors,
 invalidCodes,
 hasIssues:
 codeListErrors.length > 0 ||
 codeValidationErrors.length > 0 ||
 invalidCodes.length > 0 ||
 validationReport.invalidCodeListUsage === true ||
 validationReport.invalidCodeUsage === true,
 }
}

function summarizeRouteRuntime(routeRuntime: Record<string, unknown> | null) {
 if (!routeRuntime) return []

 const routeName =
 typeof routeRuntime.routeName === 'string'
 ? routeRuntime.routeName
 : typeof routeRuntime.route_name === 'string'
 ? routeRuntime.route_name
 : null

 const receiverEdielId =
 typeof routeRuntime.receiverEdielId === 'string'
 ? routeRuntime.receiverEdielId
 : typeof routeRuntime.receiver_ediel_id === 'string'
 ? routeRuntime.receiver_ediel_id
 : null

 const applicationReference =
 typeof routeRuntime.applicationReference === 'string'
 ? routeRuntime.applicationReference
 : typeof routeRuntime.application_reference === 'string'
 ? routeRuntime.application_reference
 : null

 const transportType =
 typeof routeRuntime.transportType === 'string'
 ? routeRuntime.transportType
 : typeof routeRuntime.transport_type === 'string'
 ? routeRuntime.transport_type
 : null

 const encryptionMode =
 typeof routeRuntime.encryptionMode === 'string'
 ? routeRuntime.encryptionMode
 : typeof routeRuntime.encryption_mode === 'string'
 ? routeRuntime.encryption_mode
 : null

 const defaultMessageVersion =
 typeof routeRuntime.defaultMessageVersion === 'string'
 ? routeRuntime.defaultMessageVersion
 : typeof routeRuntime.default_message_version === 'string'
 ? routeRuntime.default_message_version
 : null

 return [
 routeName ? `Sändningsväg: ${routeName}` : null,
 receiverEdielId ? `Mottagare: ${receiverEdielId}` : null,
 applicationReference ? `Applikationsreferens: ${applicationReference}` : null,
 transportType ? `Transport: ${transportType}` : null,
 encryptionMode ? `Kryptering: ${encryptionMode}` : null,
 defaultMessageVersion ? `Sändningsvägens standardversion: ${defaultMessageVersion}` : null,
 ].filter((value): value is string => Boolean(value))
}

function renderVersionWindow(window: ResolvedVersionWindow | null) {
 if (!window) {
 return (
 <div className="text-sm text-slate-700">
 Versionen kan inte fastställas
 </div>
 )
 }

 return (
 <div className="grid gap-4 md:grid-cols-2">
 <div className="rounded-2xl border border-slate-200 p-4">
 <div className="text-xs uppercase tracking-wide text-slate-700">Vald version</div>
 <div className="mt-2 text-sm text-slate-900">{window.selectedVersion ?? '—'}</div>
 </div>
 <div className="rounded-2xl border border-slate-200 p-4">
 <div className="text-xs uppercase tracking-wide text-slate-700">Nuvarande och föregående version</div>
 <div className="mt-2 space-y-1 text-sm text-slate-700">
 <div>Nuvarande: {window.currentVersion ?? '—'}</div>
 <div>Föregående giltiga: {window.previousVersion ?? '—'}</div>
 </div>
 </div>
 <div className="rounded-2xl border border-slate-200 p-4 md:col-span-2">
 <div className="text-xs uppercase tracking-wide text-slate-700">Godkända versioner</div>
 <div className="mt-2 flex flex-wrap gap-2">
 {window.acceptedVersions.length > 0 ? (
 window.acceptedVersions.map((version) => <Pill key={version} text={version} />)
 ) : (
 <span className="text-sm text-slate-700">Inga godkända versioner rapporterades.</span>
 )}
 </div>
 </div>
 </div>
 )
}

export default async function AdminEdielMessageDetailPage({
 params,
 searchParams,
}: {
 params: Promise<{ id: string }>
 searchParams?: Promise<{ cancellation?: string }>
}) {
 const { id } = await params
 const context = await requirePlatformAdminAccess()
 const isPlatformAdmin = isPlatformAdminContext(context)
 const companyScope = await getOperationalCompanyScope(context.userId)
 const liveAccess = await getTenantLiveAccessForAdmin(context)

 if (!isPlatformAdmin && !liveAccess.canUseLiveEdiel) {
 return (
 <div className="min-h-screen bg-slate-50">
 <AdminHeader
 title="Ediel message"
 subtitle="Här ser du hur meddelandet hanterades, vilken väg det tog och vilka svar som har kommit."
 userEmail={context.email}
 workspaceName={companyScope.companyName}
 workspaceMode="tenant"
 />
 <div className="p-8">
 <section className="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-amber-950">
 <h1 className="text-xl font-bold text-slate-950">Live Ediel är inte aktiverat.</h1>
 <p className="mt-2 text-sm font-semibold leading-6">{liveAccess.message}</p>
<Link href="/admin" className="mt-5 inline-flex rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800">Öppna översikt</Link>
 </section>
 </div>
 </div>
 )
 }

 const companyId = tenantReadCompanyId(isPlatformAdmin, companyScope.companyId)

 const [message, events] = await Promise.all([
 getEdielMessageById(id, { companyId }),
 listEdielMessageEvents(id, companyId),
 ])

 if (!message) {
 return (
 <div className="min-h-screen bg-slate-50">
 <AdminHeader
 title="Ediel message"
 subtitle="Meddelandet hittades inte."
 userEmail={context.email}
 workspaceName={isPlatformAdmin ? 'Gridex Platform' : companyScope.companyName}
 workspaceMode={isPlatformAdmin ? 'platform' : 'tenant'}
 />
 <div className="p-8">
 <div className="rounded-3xl border border-slate-200 bg-white p-6 text-sm text-slate-700">
 Ingen rad hittades för detta meddelande.
 </div>
 </div>
 </div>
 )
 }

 const mailChecks = message.company_id && message.direction === 'inbound' && message.message_family === 'UTILTS'
   ? await (await import('@/lib/ediel/utilts/mailChecks')).mailChecksSummary(message.company_id, message.id)
   : null
 const [relatedAckStatus, linked, routeRuntime, inboundReview, answerTaskId] = await Promise.all([
 readBusinessAckStatusForDisplay({ actorUserId: context.userId, sourceMessageId: message.id, companyId, environment: message.environment }),
 message.related_message_id && message.company_id
 ? getEdielMessageById(message.related_message_id, { companyId: message.company_id })
 : Promise.resolve(null),
 message.communication_route_id
 ? getEdielRouteRuntimeByCommunicationRouteId(message.communication_route_id, { companyId })
 : Promise.resolve(null),
 message.direction === 'inbound' && message.message_family === 'PRODAT' && message.company_id
 ? getEdielInboundCaseForMessage(message.company_id, message.id)
 : Promise.resolve(null),
 message.direction === 'inbound' && message.message_family === 'PRODAT' && message.company_id
 ? readAnswerTaskId(message.company_id, message.id)
 : null,
 ])

 const linkedMessage = linked && linked.company_id === message.company_id && linked.environment === message.environment &&
 linked.id === message.related_message_id ? linked : null
 const versionWindow = await messageVersionWindow(message, linkedMessage)
 const canProcess = !!versionWindow?.selectedVersion && !('holdReason' in relatedAckStatus) && !relatedAckStatus.heldOriginalIds.length
 // Keep the read-only diagnostics when another check has already blocked sending.
 const transportCheck =
 message.direction === 'outbound'
 ? await validateEdielSendContext({ message }).catch((error) => ({
 ok: false,
 blockingIssues: [{ code: 'send_readiness_error', message: operatorNotice(error instanceof Error ? error.message : null, 'Sändningsvillkoren kunde inte kontrolleras. Läs in sidan på nytt innan du går vidare.'), severity: 'blocking' as const }],
 warnings: [],
 selectedEncryptionMode: null,
 resolvedEncryptionMode: 'none' as const,
 resolvedSmtpMimeMode: 'ediel-singlepart-base64' as const,
 sendButtonLabel: 'Skick blockerat',
 linkedTestRun: null,
 linkedTestRunIds: [],
 routeProfile: null,
 routeProfileId: null,
 communicationRouteId: null,
 }))
 : null

 // A successful transport check cannot clear a version or acknowledgement hold.
 const sendReadiness = !canProcess && transportCheck?.ok ? null : transportCheck
 const qualifiedAckPresentation = businessAckStatusPresentation(relatedAckStatus)
 const canonicalAckState = qualifiedAckPresentation.state
 const duplicateBlockEvents = getDuplicateBlockEvents(events)
 const ackConflictEvents = getAckConflictEvents(events)
 const issueEvents = getIssueEvents(message, events)
 const missingDateWarning = missingS02DateWarning(message, issueEvents)
 const versionDiagnostics = getVersionDiagnostics(message.validation_report ?? {})
 const codeListDiagnostics = getCodeListDiagnostics(message.validation_report ?? {})
 const routeSummary = summarizeRouteRuntime(
 routeRuntime && typeof routeRuntime === 'object'
 ? (routeRuntime as Record<string, unknown>)
 : null
 )
 const prodatPortalReadiness = evaluateProdatPortalReadiness(message)
 const tenantDiagnostics = getTenantResolutionDiagnostics(message)
 const relatedAckMessages = relatedAckStatus.messages
 const hasContrlDraft = relatedAckMessages.some((ack) => ack.message_family === 'CONTRL')
 const hasAperakDraft = relatedAckMessages.some((ack) => ack.message_family === 'APERAK')
 const hasUtiltsErrDraft = relatedAckMessages.some(isUtiltsErrAckMessage)
 const hasUtiltsApplicationResponse = hasAperakDraft || hasUtiltsErrDraft

 return (
 <div className="min-h-screen bg-slate-50">
 <AdminHeader
 title={`Ediel ${edielMessageTypeLabel(message.message_family, message.message_code)}`}
 subtitle="Se vilken meddelandeversion och sändningsväg som valdes, följ kvittenser och kontrollera dubbletter."
 userEmail={context.email}
 workspaceName={isPlatformAdmin ? 'Gridex Platform' : companyScope.companyName}
 workspaceMode={isPlatformAdmin ? 'platform' : 'tenant'}
 />

 <div className="space-y-8 p-8">
 {message.direction === 'outbound' && message.company_id ? <EdielTransportCopiesPanel key={message.id} messageId={message.id} /> : null}
 {message.direction === 'outbound' && message.company_id ? <EdielDeliveryReportsPanel key={`delivery-${message.id}`} messageId={message.id} /> : null}
 {inboundReview ? <EdielInboundCasesPanel cases={[inboundReview]} technical={isPlatformAdmin} /> : null}
 {message.company_id && message.direction === 'inbound' && message.message_family === 'UTILTS' && message.raw_payload ? <ReceivedSeriesPanel message={{ ...message, company_id: message.company_id }} /> : null}
 {mailChecks ? <p className="text-sm"><strong>Mejlkontroller</strong> {mailChecks}</p> : null}
 {message.company_id && message.direction === 'inbound' && message.message_family === 'UTILTS' ? <p className="text-sm"><Link href={`/admin/metering?rapporttider=${message.id}`} className="font-semibold text-slate-900 underline">Rapporttider för mottagna kvartar</Link></p> : null}
{message.company_id && message.direction === 'inbound' && message.message_standard === 'edifact' && message.message_family === 'PRODAT' && ['Z04','Z05','Z06','Z10'].includes(message.message_code ?? '') ? <ReceivedStructureReview closure={message.message_code === 'Z05'} companyId={message.company_id} sourceMessageId={message.id} environment={message.environment}/> : null}
 <section className="rounded-3xl border border-slate-200 bg-white p-6">
 <div className="flex flex-wrap items-start justify-between gap-4">
 <div>
 <div className="flex flex-wrap gap-2">
 <Pill translate text={message.status === 'acknowledged' ? String(canonicalAckState) : message.status} />
 <Pill translate text={message.direction} />
 <Pill translate text={message.environment} />
 <Pill translate text={message.message_standard} />
 <Pill translate text={String(canonicalAckState)} />
 </div>

 <h1 className="mt-4 text-2xl font-semibold text-slate-900">
 {edielMessageTypeLabel(message.message_family, message.message_code)}
 </h1>

 <div className="mt-2 space-y-1 text-sm text-slate-700">
 <div>Version: {message.message_version ?? '—'}</div>
 <div>Extern referens: {message.external_reference ?? '—'}</div>
 <div>Transaktion: {message.transaction_reference ?? '—'}</div>
 <div>Överföring: {message.interchange_reference ?? '—'}</div>
 <div>Applikationsreferens: {message.application_reference ?? '—'}</div>
 </div>
 </div>

 <div className="flex flex-wrap gap-2">
 {(message.status === 'draft' || message.status === 'queued' || message.status === 'prepared') &&
 message.direction === 'outbound' ? (
 <form action={sendEdielMessageAction} className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
 <input type="hidden" name="edielMessageId" value={message.id} />
{sendReadiness?.ok ? (
<div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
Konfigurerat transportläge: {sendReadiness.resolvedEncryptionMode === 'smime' ? 'krypterat S/MIME' : 'okrypterat EDIFACT'}<DiagnosticDetails allowed={isPlatformAdmin}>{sendReadiness.resolvedSmtpMimeMode}</DiagnosticDetails>
</div>
) : (
<div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
{sendReadiness?.blockingIssues.map(sendBlockerText).join(' ') || 'Utskicket är spärrat. Kontrollera sändningsvillkoren.'}
<DiagnosticDetails allowed={isPlatformAdmin}>{sendReadiness?.blockingIssues.map(issue => issue.message).join(' ')}</DiagnosticDetails>
</div>
)}
 <div className="mt-2">
 <EdielSendButton
 disabled={!sendReadiness?.ok}
 label={sendReadiness?.sendButtonLabel ?? 'Skick blockerat'}
 pendingLabel="Skickar till Ediel…"
 />
 </div>
 </form>
 ) : null}

 {message.direction === 'inbound' && message.message_family === 'UTILTS' ? (
 hasUtiltsApplicationResponse ? (
 <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
 Ett svar finns redan. Kontrollera det nedan för att undvika dubbla svar.
 </div>
 ) : (
 <div className="space-y-2">
 {hasContrlDraft ? (
 <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
 Mottagningskvittot finns redan. Du kan skapa det svar som saknas utan att skicka kvittot igen.
 </div>
 ) : null}
 <form action={processEdielOperationalMessageAction}>
 <input type="hidden" name="edielMessageId" value={message.id} />
 <button disabled={!canProcess}
 type="submit"
 className="rounded-2xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
 >
 Skapa testsvar för mätvärden
 </button>
 </form>
 </div>
 )
 ) : null}

 {message.direction === 'inbound' && String(message.message_family) === 'PRODAT' ? (
 // E-A903-KODER: ett hållet energiproduktfel (506) avgörs av operatören och kvitteras
 // med negativ APERAK ur regelns vidFel.
 <form action={createAckDraftAction} className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
 <input type="hidden" name="sourceMessageId" value={message.id} />
 <input type="hidden" name="ackType" value="APERAK" />
 <input type="hidden" name="outcome" value="negative" />
 <input type="hidden" name="operatorEnergyProductDecision" value="true" />
 <button disabled={!canProcess} type="submit" className="text-sm font-semibold text-amber-900 hover:text-amber-950">
 Bedöm felet i energiprodukten och skapa ett avvisande svar
 </button>
 <div className="mt-1 text-xs text-amber-800">
 Använd när svaret väntar på granskning av energiprodukten. Felkod och fält hämtas ur regelregistret.
 <DiagnosticDetails allowed={isPlatformAdmin}>PRODAT_ENERGY_PRODUCT_ACK_REVIEW_REQUIRED</DiagnosticDetails>
 </div>
 </form>
 ) : null}

 {answerTaskId ? (
 <Link href={`/admin/operations/tasks?taskId=${answerTaskId}#svara`} className="block rounded-2xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800">
 Svara nätägaren
 </Link>
 ) : null}

 {String(message.message_standard) === 'email' ? (
 <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
 Raden är ett mejl som mottagningen inte kunde läsa in, inte ett Ediel-meddelande. Det finns ingen kvittens att räkna om.
 {message.inbound_email_message_id ? (
 <Link href={`/admin/inbound-mail/${message.inbound_email_message_id}`} className="mt-1 block text-sm font-semibold underline">
 Öppna mejlet för att processa om det eller avsluta granskningen
 </Link>
 ) : null}
 </div>
 ) : message.direction === 'inbound' ? (
 <form action={recalculateInboundAckAction} className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
 <input type="hidden" name="edielMessageId" value={message.id} />
 <button disabled={!canProcess}
 type="submit"
 className="text-sm font-semibold text-emerald-800 hover:text-emerald-950"
 >
 Räkna om kvittens
 </button>
 <div className="mt-1 text-xs text-emerald-700">
 Kör om bedömningen och visa aktuell kvittensstatus. När E66 hanteras av den ordinarie arbetskön läses dess status om.
 </div>
 </form>
 ) : null}

 {message.status !== 'cancelled' && String(message.message_standard) !== 'email' ? (
 <>
 {message.direction === 'outbound' && message.message_family === 'PRODAT' && (await searchParams)?.cancellation === 'transport' ? (
 <p role="alert" className="mb-2 max-w-md text-sm text-amber-900">
 Meddelandet kan redan ha skickats och går därför inte att annullera. Kontrollera transportjournalen innan du går vidare.
 </p>
 ) : null}
 <CancelMessageForm messageId={message.id} />
 </>
 ) : null}



 {message.direction === 'inbound' && message.message_family === 'UTILTS' ? (
 <form action={createNegativeUtiltsResponseAction} className="flex flex-col gap-2">
 <input type="hidden" name="edielMessageId" value={message.id} />
 <input aria-label="Orsak till fel i mätvärden"
 type="text"
 name="messageText"
 placeholder="Orsak till fel i mätvärden"
 className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
 />
 <button disabled={!canProcess}
 type="submit"
 className="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
 >
 Skapa felbesked för mätvärden
 </button>
 </form>
 ) : null}
 </div>
 </div>
 </section>

 {prodatPortalReadiness.checked ? (
 <section className="rounded-3xl border border-slate-200 bg-white p-6">
 <div className="flex flex-wrap items-start justify-between gap-4">
 <div>
 <h2 className="text-lg font-semibold text-slate-900">Kontroll av avtalsärenden inför portaltest</h2>
 <p className="mt-1 text-sm text-slate-700">
 Intern kontroll innan du testar filen i Edielportalen. Portalen är fortfarande facit, men denna panel fångar vanliga fel innan uppladdning.
 </p>
 </div>
 <div className="flex flex-wrap gap-2">
 <Pill text={prodatPortalReadiness.readyForInternalFileTest ? 'intern test OK' : 'blockerad internt'} />
 <Pill text={prodatPortalReadiness.readyForPortalTrial ? 'redo för portaltest' : 'behöver granskning'} />
 <Pill text={`${prodatPortalReadiness.segmentCount} segment`} />
 </div>
 </div>

 <div className="mt-4 grid gap-4 xl:grid-cols-2">
 <div className="space-y-3">
 {prodatPortalReadiness.issues.length === 0 ? (
 <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
 Den interna kontrollen hittade inga hinder eller varningar.
 </div>
 ) : (
 prodatPortalReadiness.issues.map((issue) => (
 <div
 key={issue.code}
 className={`rounded-2xl border p-4 text-sm ${
 issue.severity === 'error'
 ? 'border-red-200 bg-red-50 text-red-800'
 : issue.severity === 'warning'
 ? 'border-amber-200 bg-amber-50 text-amber-800'
 : 'border-emerald-200 bg-emerald-50 text-emerald-800'
 }`}
 >
 <div className="font-semibold">{issue.title}</div>
 <div className="mt-1 text-xs">{issue.description}</div>
 </div>
 ))
 )}
 </div>

 <div>
 <DiagnosticDetails allowed={isPlatformAdmin} title="Visa EDIFACT för export">
 <pre className="mt-2 max-h-[360px] overflow-auto rounded-2xl bg-emerald-700 p-4 text-xs text-slate-100">
 {prodatPortalReadiness.formattedPayload ?? 'Originalet saknas'}
 </pre>
 </DiagnosticDetails>
 </div>
 </div>
 </section>
 ) : null}

 <section className="grid gap-6 xl:grid-cols-3">
 <article className="rounded-3xl border border-slate-200 bg-white p-6 xl:col-span-2">
 <h2 className="text-lg font-semibold text-slate-900">Kvittensöversikt</h2>
 <div className="mt-4 grid gap-4 md:grid-cols-2">
 <div className="rounded-2xl border border-slate-200 p-4">
 <div className="text-xs uppercase tracking-wide text-slate-700">
 Samlad kvittensstatus
 </div>
 <div className="mt-2">
 <Pill translate text={String(canonicalAckState)} />
 </div>
 </div>
 <div className="rounded-2xl border border-slate-200 p-4">
 <div className="text-xs uppercase tracking-wide text-slate-700">Sista tid för kvittens</div>
 <div className="mt-2 text-sm text-slate-700">{formatDate(message.ack_due_at)}</div>
 </div>
 <div className="rounded-2xl border border-slate-200 p-4">
 <div className="text-xs uppercase tracking-wide text-slate-700">Mottagningskvitto</div>
 <div className="mt-2">
 <Pill translate text={qualifiedAckPresentation.contrl} />
 </div>
 </div>
 <div className="rounded-2xl border border-slate-200 p-4">
 <div className="text-xs uppercase tracking-wide text-slate-700">Svar på meddelandet</div>
 <div className="mt-2">
 <Pill translate text={qualifiedAckPresentation.aperak} />
 </div>
 </div>
 <div className="rounded-2xl border border-slate-200 p-4">
 <div className="text-xs uppercase tracking-wide text-slate-700">Fel i mätvärden</div>
 <div className="mt-2">
 <Pill translate text={qualifiedAckPresentation.utiltsErr} />
 </div>
 </div>
 <div className="rounded-2xl border border-slate-200 p-4">
 <div className="text-xs uppercase tracking-wide text-slate-700">Checks</div>
 <div className="mt-2 space-y-1 text-sm text-slate-700">
 <div>Syntax: {operatorLabel(message.syntax_check_status)}</div>
 <div>Innehållskontroll: {operatorLabel(message.functional_check_status)}</div>
 <div>Kräver mottagningskvitto: {message.requires_contrl ? 'Ja' : 'Nej'}</div>
 <div>Kräver svar på meddelandet: {message.requires_aperak ? 'Ja' : 'Nej'}</div>
 </div>
 </div>
 <div className="rounded-2xl border border-slate-200 p-4 md:col-span-2">
 <div className="flex flex-wrap items-center justify-between gap-2">
 <div className="text-xs uppercase tracking-wide text-slate-700">Koppling till bolag</div>
 <Pill translate text={String(tenantDiagnostics.status)} />
 </div>
 <div className="mt-3 grid gap-2 text-sm text-slate-700 md:grid-cols-2">
 <div>Bolag: {String(tenantDiagnostics.companyId)}</div>

 <div>Transportörens Ediel-ID: {String(tenantDiagnostics.transportEdielId)}</div>
 <div>Marknadsaktörens Ediel-ID: {String(tenantDiagnostics.marketActorEdielId)}</div>
 <div>Mottagarens Ediel-ID: {String(tenantDiagnostics.receiverEdielId)}</div>
 <div>Mottagarens subadress: {String(tenantDiagnostics.receiverSubaddress)}</div>
 <div>Bedömningssäkerhet: {String(tenantDiagnostics.confidence)}</div>
 <DiagnosticDetails allowed={isPlatformAdmin}>
 <div>Källa: {String(tenantDiagnostics.source)} · Använd källa: {String(tenantDiagnostics.runtimeSource)}</div>
 <div>{String(tenantDiagnostics.status)}</div>
 {tenantDiagnostics.reasons.map((reason) => <div key={reason}>Orsak: {reason}</div>)}
 {tenantDiagnostics.warnings.map((warning) => <div key={warning}>Varning: {warning}</div>)}
 </DiagnosticDetails>
 </div>
 {tenantDiagnostics.status !== 'resolved' && tenantDiagnostics.status !== 'tenant_resolved' ? (
 <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
 Kontrollera mottagande bolag. Meddelandet kunde inte kopplas säkert till ett bolag. Det här felet ska inte automatiskt ge en negativ CONTRL.
 </div>
 ) : null}
 {tenantDiagnostics.reasons.length > 0 || tenantDiagnostics.warnings.length > 0 ? (
 <div className="mt-3 space-y-1 text-xs text-slate-600">
 {tenantDiagnostics.reasons.map((reason) => <div key={reason}>{operatorNotice(reason, 'Kontrollera bolagets koppling till meddelandet.')}</div>)}
 {tenantDiagnostics.warnings.map((warning) => <div key={warning}>{operatorNotice(warning, 'Kontrollera bolagets uppgifter innan du fortsätter.')}</div>)}
 </div>
 ) : null}
 </div>
 </div>
 </article>

 <article className="rounded-3xl border border-slate-200 bg-white p-6">
 <h2 className="text-lg font-semibold text-slate-900">Länkar / relationer</h2>
 <div className="mt-4 space-y-3 text-sm text-slate-700">
 <div>Sändningsväg: {message.communication_route_id ?? '—'}</div>
 <div>Relaterat meddelande: {message.related_message_id ?? '—'}</div>
 <div>Utgående begäran: {message.outbound_request_id ?? '—'}</div>
 <div>Begäran om byte: {message.switch_request_id ?? '—'}</div>
 <div>Begäran om nätägaruppgifter: {message.grid_owner_data_request_id ?? '—'}</div>
 {linkedMessage ? (
 <Link
 href={`/admin/ediel/messages/${linkedMessage.id}`}
 className="block underline-offset-2 hover:underline"
 >
 Öppna relaterat meddelande
 </Link>
 ) : null}
 </div>
 </article>
 </section>

 <section className="grid gap-6 xl:grid-cols-2">
 <article className="rounded-3xl border border-slate-200 bg-white p-6">
 <h2 className="text-lg font-semibold text-slate-900">Versionskontroll</h2>
 <div className="mt-4">{renderVersionWindow(versionWindow)}</div>

 {(versionDiagnostics.acceptedInboundVersions.length > 0 ||
 versionDiagnostics.versionErrors.length > 0 ||
 versionDiagnostics.inboundVersionRejected) ? (
 <div className="mt-4 rounded-2xl border border-slate-200 p-4 text-sm text-slate-700">
 {versionDiagnostics.acceptedInboundVersions.length > 0 ? (
 <>
 <div>Godkända versioner enligt kontrollen:</div>
 <div className="mt-2 flex flex-wrap gap-2">
 {versionDiagnostics.acceptedInboundVersions.map((version) => (
 <Pill key={version} text={version} />
 ))}
 </div>
 <div className="mt-2">
 Godkänd: {versionDiagnostics.inboundVersionAccepted ? 'Ja' : 'Nej'}
 </div>
 <div>
 Kontrolldatum: {versionDiagnostics.inboundVersionCheckDate ?? '—'}
 </div>
 </>
 ) : null}

 {versionDiagnostics.versionErrors.length > 0 ? (
 <div className="mt-3 rounded-xl bg-red-50 p-3 text-red-700">
 <div className="font-medium">Versionsfel. Kontrollera meddelandedatum och version.</div>
 <ul className="mt-2 list-disc space-y-1 pl-5">
 {versionDiagnostics.versionErrors.map((error) => (
 <li key={error}>{operatorNotice(error, 'Granska kontrollrapporten.')}<DiagnosticDetails allowed={isPlatformAdmin}>{error}</DiagnosticDetails></li>
 ))}
 </ul>
 </div>
 ) : null}
 </div>
 ) : null}
 </article>

 <article className="rounded-3xl border border-slate-200 bg-white p-6">
 <h2 className="text-lg font-semibold text-slate-900">Sändningsväg</h2>
 {routeSummary.length > 0 ? (
 <ul className="mt-4 space-y-2 text-sm text-slate-700">
 {routeSummary.map((line) => (
 <li key={line}>{line}</li>
 ))}
 </ul>
 ) : (
 <div className="mt-4 text-sm text-slate-700">Ingen sändningsväg hittades.</div>
 )}
 {routeRuntime ? (
 <div className="mt-4">
 <DiagnosticDetails allowed={isPlatformAdmin}><JsonBlock value={routeRuntime} /></DiagnosticDetails>
 </div>
 ) : null}
 </article>
 </section>

 <section className="grid gap-6 xl:grid-cols-2">
 <article className="rounded-3xl border border-slate-200 bg-white p-6">
 <h2 className="text-lg font-semibold text-slate-900">Tillhörande kvittenser</h2>
 {'holdReason' in relatedAckStatus ? <p className="mb-3 text-sm text-amber-800">Kvittensstatus behöver granskas. Kontrollera valt bolag och din läsbehörighet.</p> : relatedAckStatus.heldOriginalIds.length > 0 ? <p className="mb-3 text-sm text-amber-800">{relatedAckStatus.heldOriginalIds.length} kvittensoriginal saknar kvalificerat källstöd. Affärsstatus hålls för granskning.</p> : null}
 {relatedAckMessages.length === 0 ? (
 <div className="mt-4 text-sm text-slate-700">
 Inga relaterade kvittenser hittades.
 </div>
 ) : (
 <ul className="mt-4 space-y-3">
 {relatedAckMessages.map((ack) => (
 <li key={ack.id} className="rounded-2xl border border-slate-200 p-4">
 <div className="flex flex-wrap items-center gap-2">
 <Pill text={edielMessageTypeLabel(ack.message_family)} />
 <Pill translate text={ack.status} />
 </div>
 <div className="mt-2 space-y-1 text-sm text-slate-700">
 <div>ID: {ack.id}</div>
 <div>Utfall: {operatorLabel(ack.ack_outcome ?? ack.parsed_payload?.ackOutcome)}</div>
 <div>Syntax: {operatorLabel(ack.syntax_check_status)}</div>
 <div>Innehållskontroll: {operatorLabel(ack.functional_check_status)}</div>
 <div>Skapad: {formatDate(ack.created_at)}</div>
 </div>
 <div className="mt-3 flex flex-wrap gap-2">
 <Link
 href={`/admin/ediel/messages/${ack.id}`}
 className="inline-block text-sm text-slate-700 underline-offset-2 hover:underline"
 >
 Öppna kvittensen
 </Link>
 {ack.direction === 'outbound' && ['draft', 'queued', 'prepared'].includes(String(ack.status)) ? (
 <form action={sendEdielMessageAction}>
 <input type="hidden" name="edielMessageId" value={ack.id} />
 <EdielSendButton
 disabled={!canProcess}
 label={canProcess ? "Skicka till Edielportalen" : "Skick blockerat"}
 pendingLabel="Skickar…"
 className="rounded-xl bg-white border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400"
 />
 </form>
 ) : null}
 </div>
 </li>
 ))}
 </ul>
 )}
 </article>

 <article className="rounded-3xl border border-slate-200 bg-white p-6">
 <h2 className="text-lg font-semibold text-slate-900">Kontroll av koder</h2>
 {!codeListDiagnostics.hasIssues ? (
 <div className="mt-4 text-sm text-slate-700">
 Kontrollen rapporterade inga kodlistefel.
 </div>
 ) : (
 <div className="mt-4 space-y-4">
 {codeListDiagnostics.codeListErrors.length > 0 ? (
 <div className="rounded-2xl border border-red-200 bg-red-50 p-4">
 <div className="text-sm font-medium text-red-700">Fel i kodlistan. Kontrollera fälten i originalet.</div>
 <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-red-700">
 {codeListDiagnostics.codeListErrors.map((error) => (
 <li key={error}>{operatorNotice(error, 'Granska kontrollrapporten.')}<DiagnosticDetails allowed={isPlatformAdmin}>{error}</DiagnosticDetails></li>
 ))}
 </ul>
 </div>
 ) : null}

 {codeListDiagnostics.codeValidationErrors.length > 0 ? (
 <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
 <div className="text-sm font-medium text-amber-700">
 Kontrollera koderna mot aktuell kodlista.
 </div>
 <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-700">
 {codeListDiagnostics.codeValidationErrors.map((error) => (
 <li key={error}>{operatorNotice(error, 'Granska kontrollrapporten.')}<DiagnosticDetails allowed={isPlatformAdmin}>{error}</DiagnosticDetails></li>
 ))}
 </ul>
 </div>
 ) : null}

 {codeListDiagnostics.invalidCodes.length > 0 ? (
 <div className="rounded-2xl border border-slate-200 p-4">
 <div className="text-sm font-medium text-slate-700">Ogiltiga koder</div>
 <div className="mt-2 flex flex-wrap gap-2">
 {codeListDiagnostics.invalidCodes.map((code) => (
 <Pill key={code} text={code} />
 ))}
 </div>
 </div>
 ) : null}
 </div>
 )}
 </article>
 </section>

 <section className="rounded-3xl border border-slate-200 bg-white p-6">
 <h2 className="text-lg font-semibold text-slate-900">Avvikelser och dubbletter</h2>

 {missingDateWarning && <p className="mt-4 rounded-2xl bg-amber-50 p-4 text-sm text-amber-950">{missingDateWarning}</p>}
 {issueEvents.length === 0 && !missingDateWarning ? (
 <div className="mt-4 text-sm text-slate-700">
 Inga avvikelser hittades för meddelandet.
 </div>
 ) : (
 <ul className="mt-4 space-y-3">
 {issueEvents.map((event) => {
 const dateWarning = s02SwitchWarning(message, event)
 return (
 <li key={event.id} className="rounded-2xl border border-slate-200 p-4">
 <div className="flex flex-wrap items-center gap-2">
 <Pill translate text={event.event_status} />
 {typeof event.payload?.dedupeLayer === 'string' ? (
 <DiagnosticDetails allowed={isPlatformAdmin}>{event.payload.dedupeLayer}</DiagnosticDetails>
 ) : null}
 {event.payload?.ackConflict === true ? <Pill translate text="ack_conflict" /> : null}
 </div>
 <div className="mt-2 space-y-1 text-sm text-slate-700">
 <div>{dateWarning ?? operatorNotice(event.message, 'En avvikelse registrerades. Kontrollera meddelandet och kvittenserna.')}</div>
 {dateWarning && event.message && dateWarning !== event.message && <div>{operatorNotice(event.message, 'Granska även meddelandets avvikelse.')}</div>}
 <div>Skapad: {formatDate(event.created_at)}</div>
 </div>
 <div className="mt-3">
 <DiagnosticDetails allowed={isPlatformAdmin}><JsonBlock value={event.payload} /></DiagnosticDetails>
 </div>
 </li>
 )})}
 </ul>
 )}

 {(duplicateBlockEvents.length > 0 || ackConflictEvents.length > 0) && (
 <div className="mt-6 grid gap-4 md:grid-cols-2">
 <div className="rounded-2xl border border-slate-200 p-4">
 <div className="text-xs uppercase tracking-wide text-slate-700">
 Stoppade dubbletter
 </div>
 <div className="mt-2 text-2xl font-semibold text-slate-900">
 {duplicateBlockEvents.length}
 </div>
 </div>
 <div className="rounded-2xl border border-slate-200 p-4">
 <div className="text-xs uppercase tracking-wide text-slate-700">
 Motstridiga kvittenser
 </div>
 <div className="mt-2 text-2xl font-semibold text-slate-900">
 {ackConflictEvents.length}
 </div>
 </div>
 </div>
 )}

 <div className="mt-6">
 <DiagnosticDetails allowed={isPlatformAdmin} title="Alla händelser">
 <JsonBlock value={events} />
 </DiagnosticDetails>
 </div>
 </section>

 <section className="rounded-3xl border border-slate-200 bg-white p-6">
 <DiagnosticDetails allowed={isPlatformAdmin} title="Visa original och kontrollrapport">
 <div className="mt-4 grid gap-6 xl:grid-cols-2">
 <div>
 <h3 className="mb-2 text-sm font-medium text-slate-700">Originalmeddelande</h3>
 <JsonBlock value={message.raw_payload} />
 </div>
 <div>
 <h3 className="mb-2 text-sm font-medium text-slate-700">Tolkade uppgifter</h3>
 <JsonBlock value={message.parsed_payload} />
 </div>
 <div className="xl:col-span-2">
 <h3 className="mb-2 text-sm font-medium text-slate-700">Kontrollrapport</h3>
 <JsonBlock value={message.validation_report} />
 </div>
 </div>
 </DiagnosticDetails>
 </section>
 </div>
 </div>
 )
}
