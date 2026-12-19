'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
 archiveCustomerAuthorizationDocumentAction,
 setCustomerAuthorizationDocumentActiveAction,
 verifyCustomerAuthorizationDocumentAndRequestDataAction,
} from '@/app/admin/customers/[id]/document-actions'
import type { CustomerSiteRow } from '@/lib/masterdata/types'
import type {
 CustomerAuthorizationDocumentRow,
 PowerOfAttorneyRow,
} from '@/lib/operations/types'
import SubmitButton from './SubmitButton'
import { POA_VERIFICATION_OVERRIDE_MIN_LENGTH, reviewPoaVerification } from '@/lib/customers/poaVerificationReview'
import {
 DOCUMENT_HANDOUT_CHANNEL_LABELS,
 DOCUMENT_HANDOUT_PURPOSE_LABELS,
 buildContractEvidenceSummary,
 buildDocumentFlowSteps,
 buildDocumentTimelineItems,
 buildGridOwnerRequestHref,
 buildOutboundHref,
 documentFlowBadge,
 documentTypeLabel,
 formatDateTime,
 getPowerOfAttorneyForDocument,
 manualMailDeliveryView,
 manualMailPurposeLabel,
 resolveDocumentRelations,
 statusBadgeClass,
} from './helpers'
import type { DocumentAuditPage, ManualMailAttempt, ManualMailChain, RelationsResponse } from './types'
import type { AuditLogRow } from '@/lib/masterdata/types'

type ChainState = { manualMail?: ManualMailChain; documentAuditPage?: DocumentAuditPage; extraAuditLogs: AuditLogRow[] }

function relationsUrl(customerId: string, cursor?: string | null) {
 const params = new URLSearchParams({ customerId, view: 'chain' })
 if (cursor) params.set('auditCursor', cursor)
 return `/api/admin/customer-documents/relations?${params.toString()}`
}

function ManualMailAttemptItem({ attempt }: { attempt: ManualMailAttempt }) {
 const delivery = manualMailDeliveryView(attempt)
 return (
 <li className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700" data-manual-mail-attempt={attempt.id}>
 <div className="flex flex-wrap items-center justify-between gap-2">
 <span className="font-medium text-slate-900">{manualMailPurposeLabel(attempt.requestType)}</span>
 <span className={`inline-flex rounded-full px-2.5 py-1 font-semibold ${delivery.tone}`}>{delivery.label}</span>
 </div>
 <dl className="mt-2 grid gap-1">
 <div><dt className="inline font-medium">Mottagare: </dt><dd className="inline">{attempt.recipient ?? '—'}</dd></div>
 <div><dt className="inline font-medium">Kanal: </dt><dd className="inline">E-post</dd></div>
 <div><dt className="inline font-medium">Köat: </dt><dd className="inline">{formatDateTime(attempt.queuedAt)}</dd>{' · '}<dt className="inline font-medium">Skickat: </dt><dd className="inline">{formatDateTime(attempt.sentAt)}</dd></div>
 {attempt.deliveredAt ? <div><dt className="inline font-medium">Levererat: </dt><dd className="inline">{formatDateTime(attempt.deliveredAt)}</dd></div> : null}
 {attempt.bouncedAt || attempt.failedAt || attempt.complainedAt ? (
 <div><dt className="inline font-medium">Leveransfel: </dt><dd className="inline">{formatDateTime(attempt.bouncedAt ?? attempt.failedAt ?? attempt.complainedAt)}{attempt.lastErrorCode ? ` (${attempt.lastErrorCode})` : ''}</dd></div>
 ) : null}
 <div><dt className="inline font-medium">Ärende: </dt><dd className="inline">{attempt.caseReference ?? '—'} · utskick {attempt.id}</dd></div>
 </dl>
 <div className="mt-2">
 <div className="font-medium">Bifogat</div>
 {attempt.attachments.length === 0 ? <p>Ingen bilaga.</p> : (
 <ul className="mt-1 space-y-1">
 {attempt.attachments.map((attachment, index) => (
 <li key={`${attempt.id}:attachment:${index}`}>
 {attachment.filename ?? 'namnlös fil'}
 {attachment.sha256 ? ` · kontrollsumma ${attachment.sha256.slice(0, 16)}…` : ' · kontrollsumma saknas (ännu inte skickad)'}
 {attachment.poaId ? ` · fullmakt ${attachment.poaId}` : ''}
 </li>
 ))}
 </ul>
 )}
 </div>
 {attempt.deliveryEvents.length ? (
 <div className="mt-2">
 <div className="font-medium">Leveranshändelser</div>
 <ul className="mt-1 space-y-1">
 {attempt.deliveryEvents.map((event) => <li key={event.id}>{formatDateTime(event.occurredAt)} · {event.type}</li>)}
 </ul>
 </div>
 ) : null}
 <div className="mt-2">
 <div className="font-medium">Svar</div>
 {attempt.replies.length === 0 ? <p>Inget svar ännu.</p> : (
 <ul className="mt-1 space-y-1">
 {attempt.replies.map((reply) => <li key={reply.id}>Svar mottaget {formatDateTime(reply.receivedAt)} · {reply.resolutionStatus ?? 'okänd koppling'} · {reply.id}</li>)}
 </ul>
 )}
 </div>
 </li>
 )
}

export default function DocumentHistoryList({
 customerId,
 sites,
 documentsForRender,
 powersOfAttorney,
 relations,
}: {
 customerId: string
 sites: CustomerSiteRow[]
 documentsForRender: CustomerAuthorizationDocumentRow[]
 powersOfAttorney: PowerOfAttorneyRow[]
 relations: RelationsResponse
}) {
 const [chain, setChain] = useState<ChainState>({ extraAuditLogs: [] })
 const [loadingMore, setLoadingMore] = useState(false)
 const [loadError, setLoadError] = useState<string | null>(null)

 // Older callers pass relations without the chain fields; fetch them once.
 const needsChain = relations.manualMail === undefined || relations.documentAuditPage === undefined
 useEffect(() => {
 if (!needsChain) return
 let cancelled = false
 fetch(relationsUrl(customerId), { method: 'GET', cache: 'no-store' })
 .then(async (response) => {
 if (!response.ok) throw new Error('relations_failed')
 const json = (await response.json()) as Partial<RelationsResponse>
 if (!cancelled) setChain((current) => ({ ...current, manualMail: json.manualMail, documentAuditPage: json.documentAuditPage, extraAuditLogs: json.documentAuditLogs ?? [] }))
 })
 .catch(() => { if (!cancelled) setLoadError('Kedjan kunde inte hämtas. Ladda om sidan för att försöka igen.') })
 return () => { cancelled = true }
 }, [customerId, needsChain])

 const manualMail = relations.manualMail ?? chain.manualMail
 const auditPage = chain.documentAuditPage ?? relations.documentAuditPage
 const allAuditLogs = useMemo(() => {
 const seen = new Set<string>()
 return [...relations.documentAuditLogs, ...chain.extraAuditLogs].filter((log) => (seen.has(log.id) ? false : (seen.add(log.id), true)))
 }, [relations.documentAuditLogs, chain.extraAuditLogs])
 const relationsWithHistory = useMemo(() => ({ ...relations, documentAuditLogs: allAuditLogs }), [relations, allAuditLogs])
 const attempts = manualMail?.visible ? manualMail.attempts : []

 async function loadOlderHistory() {
 if (!auditPage?.nextCursor) return
 setLoadingMore(true)
 setLoadError(null)
 try {
 const response = await fetch(relationsUrl(customerId, auditPage.nextCursor), { method: 'GET', cache: 'no-store' })
 if (!response.ok) throw new Error('relations_failed')
 const json = (await response.json()) as Partial<RelationsResponse>
 setChain((current) => ({ ...current, documentAuditPage: json.documentAuditPage, extraAuditLogs: [...current.extraAuditLogs, ...(json.documentAuditLogs ?? [])] }))
 } catch {
 setLoadError('Äldre händelser kunde inte hämtas. Försök igen.')
 } finally {
 setLoadingMore(false)
 }
 }

 return (
 <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="flex flex-wrap items-start justify-between gap-3">
 <div>
 <h3 className="text-base font-semibold text-slate-900 ">
 Dokumenthistorik och kopplingar
 </h3>
 <p className="mt-1 text-sm text-slate-700 ">
 Öppna, ladda ner, sätt aktiv, arkivera och följ hela dokumentkedjan med
 audit/timeline.
 </p>
 </div>
 <div className="rounded-2xl bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700 ">
 {documentsForRender.length} dokument
 </div>
 </div>

 {auditPage?.hasMore ? (
 <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="status" data-history-incomplete="true">
 <p className="font-semibold">Historiken är ofullständig</p>
 <p>Visar de {allAuditLogs.length} senaste dokumenthändelserna. Det finns äldre händelser som inte visas ännu.</p>
 <button type="button" onClick={loadOlderHistory} disabled={loadingMore} className="mt-2 inline-flex items-center rounded-2xl bg-white px-3 py-2 text-xs font-medium text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100 disabled:opacity-60">
 {loadingMore ? 'Hämtar…' : 'Hämta äldre händelser'}
 </button>
 </div>
 ) : null}
 {loadError ? <p className="mt-3 text-sm text-red-700" role="alert">{loadError}</p> : null}

 <div className="mt-6 space-y-4">
 {documentsForRender.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-8 text-sm text-slate-700 ">
 Inga uppladdade fullmakter eller kompletta avtal ännu.
 </div>
 ) : (
 documentsForRender.map((documentRow) => {
 const site = sites.find((row) => row.id === documentRow.site_id) ?? null
 const linkedPowerOfAttorney = getPowerOfAttorneyForDocument(
 documentRow,
 powersOfAttorney
 )
 const verificationReview = reviewPoaVerification(
 linkedPowerOfAttorney as unknown as Record<string, unknown> | null
 )

 const {
 matchingGridOwnerRequests,
 matchingSwitchRequests,
 matchingOutbounds,
 matchingAuditLogs,
 } = resolveDocumentRelations({
 documentRow,
 relations: relationsWithHistory,
 })
 const evidence = buildContractEvidenceSummary({
 documentRow,
 documents: documentsForRender,
 powerOfAttorney: linkedPowerOfAttorney,
 attempts,
 })

 const timelineItems = buildDocumentTimelineItems({
 customerId,
 documentRow,
 matchingAuditLogs,
 matchingGridOwnerRequests,
 matchingSwitchRequests,
 matchingOutbounds,
 })

 return (
 <article
 key={documentRow.id}
 className="rounded-2xl border border-slate-200 p-4 "
 >
 <div className="flex flex-wrap items-start justify-between gap-3">
 <div>
 <h4 className="text-sm font-semibold text-slate-900 ">
 {documentTypeLabel(documentRow.document_type)} ·{' '}
 {documentRow.title ?? documentRow.file_name ?? documentRow.id}
 </h4>
 <p className="mt-1 text-xs text-slate-700 ">
 {site?.site_name ?? 'Kundnivå'} · uppladdad {formatDateTime(documentRow.uploaded_at)}
 </p>
 </div>

 <div className="flex flex-wrap gap-2">
 <span
 className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusBadgeClass(documentRow.status)}`}
 >
 {documentRow.status}
 </span>
 {(() => {
 const flowBadge = documentFlowBadge(documentRow, documentsForRender)
 return (
 <span
 className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${flowBadge.className}`}
 >
 {flowBadge.label}
 </span>
 )
 })()}
 </div>
 </div>

 <dl className="mt-4 grid gap-2 text-sm text-slate-700 ">
 <div>
 <span className="font-medium">Fil:</span> {documentRow.file_name ?? '—'}
 </div>
 <div>
 <span className="font-medium">Storage path:</span> {documentRow.file_path}
 </div>
 <div>
 <span className="font-medium">Referens:</span> {documentRow.reference ?? '—'}
 </div>
 <div>
 <span className="font-medium">Checksum:</span> {documentRow.file_checksum ?? '—'}
 </div>
 <div>
 <span className="font-medium">Upload key:</span> {documentRow.upload_idempotency_key ?? '—'}
 </div>
 <div>
 <span className="font-medium">Arkiveringsorsak:</span> {documentRow.archived_reason ?? '—'}
 </div>
 <div>
 <span className="font-medium">Ersätter dokument:</span> {documentRow.replaced_document_id ?? '—'}
 </div>
 <div>
 <span className="font-medium">Kopplad fullmakt:</span>{' '}
 {linkedPowerOfAttorney
 ? `${linkedPowerOfAttorney.status} · ${linkedPowerOfAttorney.id}`
 : '—'}
 </div>
 </dl>

 <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-3 ">
 <div className="text-xs font-semibold uppercase tracking-wide text-slate-700 ">
 Driftkedja
 </div>
 <div className="mt-3 grid gap-2 md:grid-cols-5">
 {buildDocumentFlowSteps({
 customerId,
 documentRow,
 linkedPowerOfAttorney,
 matchingGridOwnerRequests,
 matchingSwitchRequests,
 matchingOutbounds,
 }).map((step) => {
 const content = (
 <div className="rounded-2xl border border-slate-200 bg-white px-3 py-2 ">
 <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-700 ">
 {step.label}
 </div>
 <div className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${step.tone}`}>
 {step.value}
 </div>
 </div>
 )

 return step.href ? (
 <Link
 key={`${documentRow.id}:${step.label}`}
 href={step.href}
 className="block transition hover:opacity-90"
 >
 {content}
 </Link>
 ) : (
 <div key={`${documentRow.id}:${step.label}`}>{content}</div>
 )
 })}
 </div>
 </div>

 <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-3 ">
 <div className="flex items-center justify-between gap-3">
 <div className="text-xs font-semibold uppercase tracking-wide text-slate-700 ">
 Dokumenttimeline
 </div>
 <div className="text-xs text-slate-700 ">
 {timelineItems.length} händelser
 </div>
 </div>

 {timelineItems.length === 0 ? (
 <p className="mt-3 text-xs text-slate-700 ">
 Inga timeline-händelser ännu.
 </p>
 ) : (
 <div className="mt-3 space-y-3">
 {timelineItems.map((item) => (
 <div
 key={item.id}
 className="rounded-2xl border border-slate-200 bg-white px-3 py-3 "
 >
 <div className="flex flex-wrap items-center justify-between gap-2">
 <div className="font-medium text-slate-900 ">
 {item.title}
 </div>
 <div className="text-xs text-slate-700 ">
 {formatDateTime(item.occurredAt)}
 </div>
 </div>
 <div className="mt-2">
 <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${item.tone}`}>
 Händelse
 </span>
 </div>
 <p className="mt-2 text-sm text-slate-700 ">
 {item.description}
 </p>
 {item.links.length ? (
 <div className="mt-3 flex flex-wrap gap-2">
 {item.links.map((link, index) =>
 link.href === '#' ? (
 <span
 key={`${item.id}:${index}`}
 className="inline-flex items-center rounded-2xl bg-slate-100 px-3 py-2 text-xs font-medium text-slate-700 "
 >
 {link.label}
 </span>
 ) : (
 <Link
 key={`${item.id}:${index}`}
 href={link.href}
 className="inline-flex items-center rounded-2xl bg-slate-100 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 "
 >
 {link.label}
 </Link>
 )
 )}
 </div>
 ) : null}
 </div>
 ))}
 </div>
 )}
 </div>

 <section className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-3" aria-label="Avtalskedja och manuella utskick">
 <div className="text-xs font-semibold uppercase tracking-wide text-slate-700">Avtalskedja och manuella utskick</div>
 <dl className="mt-3 grid gap-2 text-xs text-slate-700 md:grid-cols-2">
 <div><dt className="font-medium">Avtal</dt><dd>{evidence.contractId ?? 'Inget avtal kopplat'}</dd></div>
 <div>
 <dt className="font-medium">Låst original</dt>
 <dd>{evidence.lockedOriginal
 ? `${evidence.lockedOriginal.file_name ?? evidence.lockedOriginal.id} · kontrollsumma ${evidence.lockedOriginal.file_checksum ? `${evidence.lockedOriginal.file_checksum.slice(0, 16)}…` : 'saknas'}`
 : 'Inget låst original uppladdat'}</dd>
 </div>
 <div><dt className="font-medium">Fullmakt</dt><dd>{evidence.powerOfAttorney ? `${evidence.powerOfAttorney.reference ?? evidence.powerOfAttorney.id} · gäller ${evidence.powerOfAttorney.valid_from ?? '—'} till ${evidence.powerOfAttorney.valid_to ?? 'tills vidare'}` : '—'}</dd></div>
 <div><dt className="font-medium">Giltighet</dt><dd><span className={`inline-flex rounded-full px-2.5 py-1 font-semibold ${evidence.validity.tone}`}>{evidence.validity.label}</span></dd></div>
 <div className="md:col-span-2">
 <dt className="font-medium">Senast skickat utdrag</dt>
 <dd>{evidence.latestExtract
 ? `${evidence.latestExtract.filename ?? 'fullmakt'} · kontrollsumma ${evidence.latestExtract.sha256 ? `${evidence.latestExtract.sha256.slice(0, 16)}…` : 'saknas'} · skickat ${formatDateTime(evidence.latestExtract.sentAt)} · utskick ${evidence.latestExtract.attemptId}`
 : 'Inget utdrag skickat'}</dd>
 </div>
 </dl>
 {manualMail === undefined ? (
 <p className="mt-3 text-xs text-slate-700">Hämtar manuella utskick…</p>
 ) : !manualMail.visible ? (
 <p className="mt-3 text-xs text-slate-700">Din roll får inte se manuella utskick (mottagare och leverans).</p>
 ) : (
 <>
 {manualMail.error ? <p className="mt-3 text-xs text-red-700" role="alert">{manualMail.error}</p> : null}
 {!manualMail.complete ? <p className="mt-3 text-xs text-amber-800">Listan över utskick är ofullständig: bara de senaste visas.</p> : null}
 {evidence.attempts.length === 0 ? (
 <p className="mt-3 text-xs text-slate-700">Inga manuella utskick för det här dokumentet.</p>
 ) : (
 <ul className="mt-3 space-y-2">
 {evidence.attempts.map((attempt) => <ManualMailAttemptItem key={attempt.id} attempt={attempt} />)}
 </ul>
 )}
 </>
 )}
 </section>

 {documentRow.notes ? (
 <div className="mt-3 rounded-2xl bg-slate-50 px-3 py-2 text-sm text-slate-700 ">
 {documentRow.notes}
 </div>
 ) : null}

 <div className="mt-4 flex flex-wrap gap-2">
 <a
 href={`/api/admin/customer-documents/${documentRow.id}?mode=open`}
 target="_blank"
 rel="noreferrer"
 title="Förhandsvisning via kortlivad länk. Räknas inte som utlämnad kopia."
 className="inline-flex items-center rounded-2xl bg-slate-100 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 "
 >
 Förhandsgranska
 </a>

 <a
 href={`/api/admin/customer-documents/${documentRow.id}?mode=download`}
 title="Kortlivad nedladdningslänk. Räknas inte som utlämnad kopia."
 className="inline-flex items-center rounded-2xl bg-slate-100 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 "
 >
 Ladda ner (länk)
 </a>

 <a
 href={`/api/admin/customer-documents/${documentRow.id}?mode=verified`}
 title="Filen kontrolleras mot den låsta kontrollsumman och nedladdningen loggas."
 className="inline-flex items-center rounded-2xl bg-slate-100 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 "
 >
 Verifierad nedladdning
 </a>

 <form method="get" action={`/api/admin/customer-documents/${documentRow.id}`} className="flex flex-wrap items-end gap-2 rounded-2xl border border-slate-200 p-2 text-xs">
 <input type="hidden" name="mode" value="handout" />
 <label className="grid gap-1">
 <span>Syfte</span>
 <select name="purpose" required defaultValue="" className="rounded border border-slate-300 p-1">
 <option value="" disabled>Välj syfte</option>
 {Object.entries(DOCUMENT_HANDOUT_PURPOSE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
 </select>
 </label>
 <label className="grid gap-1">
 <span>Kanal</span>
 <select name="channel" required defaultValue="" className="rounded border border-slate-300 p-1">
 <option value="" disabled>Välj kanal</option>
 {Object.entries(DOCUMENT_HANDOUT_CHANNEL_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
 </select>
 </label>
 <button type="submit" className="inline-flex items-center rounded-2xl bg-slate-800 px-3 py-2 font-medium text-white hover:bg-slate-700">
 Lämna ut kopia
 </button>
 </form>

 {documentRow.status !== 'active' ? (
 <form action={setCustomerAuthorizationDocumentActiveAction}>
 <input type="hidden" name="customer_id" value={customerId} />
 <input type="hidden" name="document_id" value={documentRow.id} />
 <SubmitButton
 idleLabel="Sätt som aktiv"
 pendingLabel="Sätter aktiv..."
 tone="secondary"
 />
 </form>
 ) : null}

 {documentRow.document_type === 'power_of_attorney' && documentRow.status !== 'archived' ? (
 <form action={verifyCustomerAuthorizationDocumentAndRequestDataAction}>
 <input type="hidden" name="customer_id" value={customerId} />
 <input type="hidden" name="document_id" value={documentRow.id} />
 {verificationReview.pending ? (
 <div className="mb-2 rounded-xl border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900" data-poa-verification="pending">
 <p className="font-semibold">Fullmakten väntar på verifiering</p>
 <ul className="list-disc pl-4">
 {verificationReview.labels.map((label) => (
 <li key={label}>{label}</li>
 ))}
 </ul>
 {verificationReview.requiresOverride ? (
 <label className="mt-2 grid gap-1">
 <span>Motiverat beslut för att verifiera ändå (sparas i revisionsloggen)</span>
 <textarea
 name="verification_override_reason"
 required
 minLength={POA_VERIFICATION_OVERRIDE_MIN_LENGTH}
 className="rounded border border-amber-300 p-1"
 />
 </label>
 ) : null}
 </div>
 ) : null}
 <details className="mb-2 space-y-2 rounded-xl border border-slate-200 p-2 text-xs">
 <summary className="cursor-pointer font-semibold">Begär även mätvärden</summary>
 <label className="flex items-center gap-2">
 <input type="checkbox" name="include_meter_values" />
 <span>Ta med mätvärdesbegäran</span>
 </label>
 <label className="grid gap-1">
 <span>Periodens första dag</span>
 <input type="date" name="requested_period_start" className="rounded border border-slate-300 p-1" />
 </label>
 <label className="grid gap-1">
 <span>Periodens sista dag (inklusive)</span>
 <input type="date" name="requested_period_end" className="rounded border border-slate-300 p-1" />
 </label>
 <label className="grid gap-1">
 <span>Ediel-miljö</span>
 <select name="metering_ediel_environment" defaultValue="" className="rounded border border-slate-300 p-1">
 <option value="">Välj miljö</option>
 <option value="test">Test</option>
 <option value="production">Produktion</option>
 </select>
 </label>
 </details>
 <SubmitButton
 idleLabel="Verifiera & begär uppgifter"
 pendingLabel="Skapar begäran..."
 tone="primary"
 />
 </form>
 ) : null}

 {documentRow.status !== 'archived' ? (
 <form action={archiveCustomerAuthorizationDocumentAction}>
 <input type="hidden" name="customer_id" value={customerId} />
 <input type="hidden" name="document_id" value={documentRow.id} />
 <input
 type="hidden"
 name="archive_reason"
 value="Arkiverad manuellt från dokumentkortet."
 />
 <SubmitButton
 idleLabel="Arkivera"
 pendingLabel="Arkiverar..."
 tone="danger"
 />
 </form>
 ) : null}
 </div>

 <div className="mt-4 flex flex-wrap gap-2">
 {matchingSwitchRequests[0] ? (
 <Link
 href={`/admin/operations/switches/${matchingSwitchRequests[0].id}`}
 className="inline-flex items-center rounded-2xl bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 hover:bg-emerald-100 "
 >
 Visa leverantörsbyte
 </Link>
 ) : null}

 {matchingOutbounds[0] ? (
 <Link
 href={
 matchingOutbounds.some((row) => row.channel_type === 'unresolved')
 ? '/admin/outbound/unresolved'
 : '/admin/outbound'
 }
 className="inline-flex items-center rounded-2xl bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 hover:bg-emerald-100 "
 >
 {matchingOutbounds.some((row) => row.channel_type === 'unresolved')
 ? "Granska utskicket"
 : "Visa utskick"}
 </Link>
 ) : null}

 {matchingGridOwnerRequests[0] ? (
 <Link
 href={buildGridOwnerRequestHref(customerId, matchingGridOwnerRequests[0]?.id)}
 className="inline-flex items-center rounded-2xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-700 hover:bg-amber-100 "
 >
 Visa nätägarbegäran
 </Link>
 ) : null}
 </div>

 <div className="mt-5 grid gap-4 lg:grid-cols-3">
 <div className="rounded-2xl bg-slate-50 p-3 ">
 <h5 className="text-xs font-semibold uppercase tracking-wide text-slate-700 ">
 Grid owner requests
 </h5>
 <div className="mt-2 space-y-2">
 {matchingGridOwnerRequests.length === 0 ? (
 <p className="text-xs text-slate-700 ">
 Inga kopplade requests.
 </p>
 ) : (
 matchingGridOwnerRequests.map((row) => (
 <Link
 key={row.id}
 href={buildGridOwnerRequestHref(customerId, row.id)}
 className="block rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs transition hover:bg-slate-50 "
 >
 <div className="font-medium text-slate-900 ">
 {row.request_scope}
 </div>
 <div className="mt-1 text-slate-700 ">
 {row.id} · {row.status}
 </div>
 </Link>
 ))
 )}
 </div>
 </div>

 <div className="rounded-2xl bg-slate-50 p-3 ">
 <h5 className="text-xs font-semibold uppercase tracking-wide text-slate-700 ">
 Leverantörsbyten
 </h5>
 <div className="mt-2 space-y-2">
 {matchingSwitchRequests.length === 0 ? (
 <p className="text-xs text-slate-700 ">
 Inga kopplade switchar.
 </p>
 ) : (
 matchingSwitchRequests.map((row) => (
 <Link
 key={row.id}
 href={`/admin/operations/switches/${row.id}`}
 className="block rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs transition hover:bg-slate-50 "
 >
 <div className="font-medium text-slate-900 ">
 {row.request_type}
 </div>
 <div className="mt-1 text-slate-700 ">
 {row.id} · {row.status}
 </div>
 </Link>
 ))
 )}
 </div>
 </div>

 <div className="rounded-2xl bg-slate-50 p-3 ">
 <h5 className="text-xs font-semibold uppercase tracking-wide text-slate-700 ">
 Outbound
 </h5>
 <div className="mt-2 space-y-2">
 {matchingOutbounds.length === 0 ? (
 <p className="text-xs text-slate-700 ">
 Inga kopplade outbounds.
 </p>
 ) : (
 matchingOutbounds.map((row) => (
 <Link
 key={row.id}
 href={buildOutboundHref(row)}
 className="block rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs transition hover:bg-slate-50 "
 >
 <div className="font-medium text-slate-900 ">
 {row.request_type}
 </div>
 <div className="mt-1 text-slate-700 ">
 {row.id} · {row.status} · {row.channel_type}
 </div>
 </Link>
 ))
 )}
 </div>
 </div>
 </div>
 </article>
 )
 })
 )}
 </div>
 </div>
 )
}