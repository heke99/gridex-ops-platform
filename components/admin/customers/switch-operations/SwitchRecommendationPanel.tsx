'use client'

import { edielMessageTypeLabel } from '@/lib/ediel/businessLabels'
import Link from 'next/link'
import type {
 EdielRouteIssue,
 EdielRecommendationRouteRow,
} from '@/lib/ediel/recommendations'
import EdielRouteIssueActions from '@/components/admin/ediel/EdielRouteIssueActions'
import type { SwitchRecommendationSummary } from './types'
import {
 routeIssueTone,
 routeLabel,
} from './helpers'

type Props = {
 customerId: string
 recommendation: SwitchRecommendationSummary
 edielRecommendation: {
 selectedSwitchId: string | null
 recommendedRoute: EdielRecommendationRouteRow | null
 recommendedSendMessage:
 | {
 id: string
 message_family: string
 message_code: string
 }
 | null
 recommendedInboundUtilts:
 | {
 id: string
 message_family: string
 message_code: string
 }
 | null
 recommendedAckSource:
 | {
 id: string
 message_family: string
 message_code: string
 }
 | null
 routeSummary: string
 routeIssues: EdielRouteIssue[]
 routeHealth: {
 isRouteActive: boolean
 isEdielEnabled: boolean
 hasTargetEmail: boolean
 hasSenderEdielId: boolean
 hasReceiverEdielId: boolean
 hasMailbox: boolean
 }
 }
 edielMessageCount: number
}

function HealthPill({
 ok,
 okLabel,
 badLabel,
 okTone = 'bg-emerald-100 text-emerald-700 ',
 badTone = 'bg-red-100 text-red-700 ',
}: {
 ok: boolean
 okLabel: string
 badLabel: string
 okTone?: string
 badTone?: string
}) {
 return (
 <span className={`rounded-full px-2 py-1 text-xs font-semibold ${ok ? okTone : badTone}`}>
 {ok ? okLabel : badLabel}
 </span>
 )
}

export default function SwitchRecommendationPanel({
 customerId,
 recommendation,
 edielRecommendation,
 edielMessageCount,
}: Props) {
 return (
 <div className="rounded-3xl border border-emerald-200 bg-emerald-50/70 shadow-sm ">
 <div className="border-b border-emerald-200 px-6 py-5 ">
 <h2 className="text-lg font-semibold text-slate-900 ">
 Rekommenderat nästa steg i leverantörsbytet
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 Panelen använder nu samma EDIEL-rekommendationsmotor som /admin/ediel och
 CustomerEdielOperationsCard, men serverhämtad från parent-vyn.
 </p>
 </div>

 <div className="grid gap-4 p-6 md:grid-cols-5">
 <div className="rounded-2xl border border-white/80 bg-white p-4 ">
 <div className="text-xs font-medium uppercase tracking-wide text-slate-700 ">
 Valt leverantörsbyte
 </div>
 <div className="mt-2 text-sm font-semibold text-slate-950 ">
 {edielRecommendation.selectedSwitchId || recommendation.latestRequest?.id || '—'}
 </div>
 <div className="mt-1 text-xs text-slate-700 ">
 {recommendation.latestRequest?.status ?? 'Inget ärende ännu'}
 </div>
 </div>

 <div className="rounded-2xl border border-white/80 bg-white p-4 ">
 <div className="text-xs font-medium uppercase tracking-wide text-slate-700 ">
 Koppling till nätägaren
 </div>
 <div className="mt-2 text-sm font-semibold text-slate-950 ">
 {routeLabel(edielRecommendation.recommendedRoute)}
 </div>
 <div className="mt-1 text-xs text-slate-700 ">
 {edielRecommendation.recommendedRoute?.id ?? 'Kopplingen till nätägaren saknas'}
 </div>
 </div>

 <div className="rounded-2xl border border-white/80 bg-white p-4 ">
 <div className="text-xs font-medium uppercase tracking-wide text-slate-700 ">
 Rekommenderat skickbart meddelande
 </div>
 <div className="mt-2 text-sm font-semibold text-slate-950 ">
 {edielRecommendation.recommendedSendMessage
 ? edielMessageTypeLabel(edielRecommendation.recommendedSendMessage.message_family, edielRecommendation.recommendedSendMessage.message_code)
 : 'Inget skickbart meddelande'}
 </div>
 <div className="mt-1 text-xs text-slate-700 ">
 {edielRecommendation.recommendedSendMessage?.id ?? '—'}
 </div>
 </div>

 <div className="rounded-2xl border border-white/80 bg-white p-4 ">
 <div className="text-xs font-medium uppercase tracking-wide text-slate-700 ">
 Senaste mätvärden från nätägaren
 </div>
 <div className="mt-2 text-sm font-semibold text-slate-950 ">
 {edielRecommendation.recommendedInboundUtilts
 ? edielMessageTypeLabel(edielRecommendation.recommendedInboundUtilts.message_family, edielRecommendation.recommendedInboundUtilts.message_code)
 : 'Inga mätvärden har kommit ännu'}
 </div>
 <div className="mt-1 text-xs text-slate-700 ">
 {edielRecommendation.recommendedInboundUtilts?.id ?? '—'}
 </div>
 </div>

 <div className="rounded-2xl border border-white/80 bg-white p-4 ">
 <div className="text-xs font-medium uppercase tracking-wide text-slate-700 ">
 Rekommenderad ACK-källa
 </div>
 <div className="mt-2 text-sm font-semibold text-slate-950 ">
 {edielRecommendation.recommendedAckSource
 ? edielMessageTypeLabel(edielRecommendation.recommendedAckSource.message_family, edielRecommendation.recommendedAckSource.message_code)
 : 'Ingen ACK-källa ännu'}
 </div>
 <div className="mt-1 text-xs text-slate-700 ">
 {edielRecommendation.recommendedAckSource?.id ?? '—'}
 </div>
 </div>
 </div>

 <div className="grid gap-4 px-6 pb-6 md:grid-cols-[minmax(0,1.4fr)_minmax(0,0.6fr)]">
 <div className="rounded-2xl border border-white/80 bg-white p-4 ">
 <div className="text-sm font-semibold text-slate-900 ">
 Rekommenderad åtgärd nu
 </div>

 <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 ">
 <div className="text-sm font-semibold text-slate-900 ">
 Routebedömning
 </div>
 <p className="mt-2 text-sm text-slate-700 ">
 {edielRecommendation.routeSummary}
 </p>

 {edielRecommendation.routeIssues.length > 0 ? (
 <div className="mt-3 space-y-2">
 {edielRecommendation.routeIssues.map((issue) => (
 <div
 key={issue.key}
 className={`rounded-xl border px-3 py-2 text-sm ${routeIssueTone(issue)}`}
 >
 <div className="font-medium">{issue.label}</div>
 <div className="mt-1 text-xs opacity-80">{issue.resolution}</div>
 </div>
 ))}
 </div>
 ) : null}

 <div className="mt-4">
 <EdielRouteIssueActions
 route={edielRecommendation.recommendedRoute}
 issues={edielRecommendation.routeIssues}
 customerId={customerId}
 />
 </div>
 </div>

 <p className="mt-4 text-sm text-slate-700 ">
 {recommendation.nextStep}
 </p>

 <div className="mt-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700 ">
 {edielRecommendation.routeSummary}
 </div>

 <div className="mt-4 flex flex-wrap gap-2">
 <HealthPill
 ok={edielRecommendation.routeHealth.isRouteActive}
 okLabel="kopplingen är aktiv"
 badLabel="kopplingen är inte aktiv"
 />
 <HealthPill
 ok={edielRecommendation.routeHealth.isEdielEnabled}
 okLabel="ediel på"
 badLabel="ediel av"
 />
 <HealthPill
 ok={edielRecommendation.routeHealth.hasTargetEmail}
 okLabel="target email ok"
 badLabel="target email saknas"
 badTone="bg-amber-100 text-amber-700 "
 />
 <HealthPill
 ok={edielRecommendation.routeHealth.hasSenderEdielId}
 okLabel="sender ok"
 badLabel="sender saknas"
 />
 <HealthPill
 ok={edielRecommendation.routeHealth.hasReceiverEdielId}
 okLabel="receiver ok"
 badLabel="receiver saknas"
 />
 <HealthPill
 ok={edielRecommendation.routeHealth.hasMailbox}
 okLabel="mailbox ok"
 badLabel="mailbox saknas"
 />
 </div>

 {edielRecommendation.routeIssues.length > 0 ? (
 <div className="mt-4 space-y-2">
 {edielRecommendation.routeIssues.map((issue) => (
 <div
 key={issue.key}
 className="rounded-2xl border border-slate-200 bg-slate-50 p-3 "
 >
 <div className="flex flex-wrap items-center gap-2">
 <span className={`rounded-full px-2 py-1 text-xs font-semibold ${routeIssueTone(issue)}`}>
 {issue.severity === 'error' ? 'måste åtgärdas' : 'varning'}
 </span>
 <span className="text-sm font-semibold text-slate-900 ">
 {issue.label}
 </span>
 </div>
 <p className="mt-2 text-sm text-slate-700 ">
 {issue.resolution}
 </p>
 </div>
 ))}
 </div>
 ) : null}

 <div className="mt-4 flex flex-wrap gap-3">
 <Link
 href={recommendation.primaryWorkspaceHref}
 className="rounded-2xl border border-emerald-300 px-4 py-2 text-sm font-semibold text-emerald-700 "
 >
 {recommendation.primaryWorkspaceLabel}
 </Link>
 <Link
 href="/admin/ediel"
 className="rounded-2xl border border-emerald-300 px-4 py-2 text-sm font-semibold text-emerald-700 "
 >
 Öppna Ediel Live Center
 </Link>
 <Link
 href="/admin/ediel/routes"
 className="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 "
 >
 Kopplingar
 </Link>
 </div>
 </div>

 <div className="rounded-2xl border border-white/80 bg-white p-4 ">
 <div className="text-sm font-semibold text-slate-900 ">
 Operativ snabbstatus
 </div>
 <div className="mt-3 space-y-2 text-sm text-slate-700 ">
 <div>
 saknade sändningsvägar:{' '}
 <span className="font-semibold text-slate-900 ">
 {recommendation.unresolvedCount}
 </span>
 </div>
 <div>
 automatiskt förberedda utskick:{' '}
 <span className="font-semibold text-slate-900 ">
 {recommendation.autoQueuedCount}
 </span>
 </div>
 <div>
 väntar kvittens:{' '}
 <span className="font-semibold text-slate-900 ">
 {recommendation.awaitingResponseCount}
 </span>
 </div>
 <div>
 ready to execute:{' '}
 <span className="font-semibold text-slate-900 ">
 {recommendation.readyToExecuteCount}
 </span>
 </div>
 <div>
 EDIEL-signaler:{' '}
 <span className="font-semibold text-slate-900 ">
 {edielMessageCount}
 </span>
 </div>
 </div>
 </div>
 </div>
 </div>
 )
}