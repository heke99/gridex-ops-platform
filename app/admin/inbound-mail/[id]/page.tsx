import { adminProblem } from '@/lib/admin/adminProblem'
//app/admin/inbound-mail/[id]/page.tsx
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { canOpenCustomerDetail } from '@/lib/admin/accessModel'
import { readInboundReceptionRequest } from '@/lib/ediel/inbound/receptions'
import { UUID_PATTERN } from '@/lib/ediel/matching/postgrestFilter'
import { supabaseService } from '@/lib/supabase/service'
import { readOutboundAckOriginals } from '@/lib/ediel/core/outboundAckOriginals'
import { reprocessInboundEmailAction } from '@/app/admin/inbound-mail/actions'
import { IMAP_ORIGINAL_CUSTODY_UNVERIFIED, MULTIPLE_EDIFACT_ORIGINALS, readRetainedImapMime } from '@/lib/inbound-mail/edielMailboxPoller.part-1'
import { inspectRetainedEdifactPart, readRetainedEdifactReviewTarget } from '@/lib/inbound-mail/retainedEdifactReview'
import { INBOUND_ORIGINAL_ENVIRONMENT_UNVERIFIED } from '@/lib/inbound-mail/retainedInboundEnvironment'
import { describeInboundReprocessFeedback } from '@/lib/inbound-mail/reprocessFeedback'
import InboundManualReviewForm from './InboundManualReviewForm'

export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ id: string }>; searchParams?: Promise<{ part?: string | string[]; reprocess?: string | string[]; job_sync?: string | string[] }> }

const genericSmimeFailure = {
  reason: 'Kontrollera S/MIME-formatet och det privata certifikatet.',
  checkCertificate: true,
}

function codeBlock(value: unknown) {
  if (typeof value === 'string') return value || '—'
  return JSON.stringify(value ?? {}, null, 2)
}

function reviewText(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function reviewRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

async function readHeldReception(message: Record<string, unknown>, inboundEmailMessageId: string, actorUserId: string) {
  const companyId = reviewText(message.company_id)
  const snapshot = reviewRecord(reviewRecord(message.match_payload)?.protocolReception)
  const sourceMessageId = reviewText(snapshot?.sourceMessageId)
  if (!companyId || !UUID_PATTERN.test(companyId) || !sourceMessageId || !UUID_PATTERN.test(sourceMessageId)) {
    return null
  }

  // The public snapshot supplies only a lookup key. The native reader
  // validates the underlying original, receipt scope and current actor.
  try {
    const receipt = await readInboundReceptionRequest({
      companyId, messageId: sourceMessageId, inboundEmailMessageId, actorUserId,
    })
    if (receipt?.status !== 'held' || receipt.classification === 'first_reception') return null
    return { classification: receipt.classification, sourceMessageId: receipt.sourceMessageId }
  } catch {
    return null
  }
}

async function currentSmimeFailure(
  inboundEmailMessageId: string,
  message: Record<string, unknown>,
  attachments: Array<Record<string, unknown>>,
) {
  if (reviewText(message.raw_edifact_payload)) return null

  // The attachment read is newest first. A successful decryption supersedes
  // older failures even if the decrypted mail did not carry EDIFACT.
  for (const attachment of attachments) {
    const metadata = reviewRecord(attachment.metadata)
    if (!reviewText(metadata?.encryptedPayloadRef)?.startsWith('inbound-smime://')) continue
    if (metadata?.securityStatus === 'decrypted') return null
    if (metadata?.securityStatus !== 'decrypt_failed') continue

    const evidence = reviewRecord(metadata.evidence)
    if (evidence?.decryptMethod === 'node_forge_pkcs7_required') {
      return { reason: adminProblem('GX-INBOUND-MAIL-RECORD-01', 'Det krypterade innehållet kunde inte läsas. Kontrollera S/MIME-formatet i originalet.', 'repair'), checkCertificate: false }
    }
    if (evidence?.decryptMethod === 'node_forge_pkcs7' && evidence.privateCertificateProfiles === 0) {
      return { reason: 'Inget läsbart privat certifikat hittades för mejlets bolag och miljö.', checkCertificate: true }
    }
    return genericSmimeFailure
  }

  if (message.processing_status === 'processed') return null
  // An S/MIME failure leaves the mail without payload; no other state needs this read.
  if (message.match_status !== 'missing_payload') return null
  const environment = message.environment ?? 'test'
  const companyId = message.company_id ?? null
  if (environment !== 'test' && environment !== 'production') return null
  if (companyId !== null && (typeof companyId !== 'string' || !companyId)) return null

  // The poller stores a safe status on the linked Ediel message, even when we cannot read attachment metadata.
  const query = supabaseService.from('ediel_messages').select('processing_status')
    .eq('inbound_email_message_id', inboundEmailMessageId)
    .eq('direction', 'inbound')
    .eq('environment', environment)
  const { data, error } = await (companyId === null ? query.is('company_id', null) : query.eq('company_id', companyId))
    .order('created_at', { ascending: false })
    .limit(1)
  return !error && data?.[0]?.processing_status === 'smime_decrypt_failed' ? genericSmimeFailure : null
}

function smimeReviewJob(openReviews: Array<Record<string, unknown>>, message: Record<string, unknown>) {
  const explicitJobs = openReviews.filter(job => [job.step, job.review_reason, job.error_message].some(
    value => value === 'smime_decrypt_failed' || value === 'inbound_smime_decrypt_failed',
  ))
  if (explicitJobs.length) return explicitJobs.length === 1 ? explicitJobs[0] : null
  if (message.match_status !== 'missing_payload') return null

  // Legacy jobs record the missing input and generic worker outcome separately.
  const missingPayloadJobs = openReviews.filter(job => job.step === 'manual_review'
    && job.review_reason === 'manual_review' && job.error_message == null
    && reviewRecord(job.payload)?.hasRawEdifactPayload === false)
  return missingPayloadJobs.length === 1 ? missingPayloadJobs[0] : null
}

function reviewLabel(...values: unknown[]) {
  for (const value of values) {
    const text = reviewText(value)
    if (text) return text
  }
  return '—'
}

function reviewDate(value: unknown) {
  const text = reviewText(value)
  if (!text) return '—'
  const date = new Date(text)
  if (Number.isNaN(date.getTime())) return text
  return new Intl.DateTimeFormat('sv-SE', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Europe/Stockholm',
  }).format(date)
}

async function hasNegativeTechnicalReceipt(mail: Record<string, unknown>, actorUserId: string) {
  const { id, company_id: companyId, environment } = mail
  if (typeof id !== 'string' || typeof companyId !== 'string' ||
      (environment !== 'test' && environment !== 'production')) return false

  try {
    const { data, error } = await supabaseService.from('ediel_messages')
      .select('id,inbound_email_message_id,company_id,environment,direction,raw_payload,message_family')
      .eq('inbound_email_message_id', id).eq('company_id', companyId)
      .eq('environment', environment).eq('direction', 'inbound').limit(2)
    if (error || data?.length !== 1) return false
    const [source] = data
    if (source.inbound_email_message_id !== id || source.company_id !== companyId ||
        source.environment !== environment || source.direction !== 'inbound') return false

    const originals = await readOutboundAckOriginals(source.id, 'CONTRL', source, undefined, {
      actorUserId, phase: 'read',
    })
    return originals.length === 1 && originals[0].status === 'qualified' &&
      originals[0].correlation.classification.outcome === 'negative'
  } catch {
    // A missing or refused read cannot establish a receipt.
    return false
  }
}

export default async function InboundMailDetailPage({ params, searchParams }: Props) {
  const admin = await requirePlatformAdminAccess()
  const { id } = await params

  const [messageResult, parseResult, matchResult, attachmentResult, jobResult] = await Promise.all([
    supabaseService.from('inbound_email_messages').select('*').eq('id', id).maybeSingle(),
    supabaseService.from('inbound_ediel_parse_results').select('*').eq('inbound_email_message_id', id).order('created_at', { ascending: false }),
    supabaseService.from('inbound_ediel_match_attempts').select('*').eq('inbound_email_message_id', id).order('created_at', { ascending: false }),
    supabaseService.from('inbound_email_attachments').select('*').eq('inbound_email_message_id', id).order('created_at', { ascending: false }),
    supabaseService.from('inbound_processing_jobs').select('*').eq('inbound_email_message_id', id).order('created_at', { ascending: false }),
  ])

  if (messageResult.error) throw messageResult.error
  if (parseResult.error) throw parseResult.error
  if (matchResult.error) throw matchResult.error
  if (jobResult.error) throw jobResult.error

  const message = messageResult.data as Record<string, unknown> | null
  const parseRows = (parseResult.data ?? []) as Array<Record<string, unknown>>
  const matchRows = (matchResult.data ?? []) as Array<Record<string, unknown>>
  // A protected ACK is available only through the authorised recovery path.
  // Never render its stored plaintext as an ordinary attachment in diagnostics.
  const attachments = ((attachmentResult.error ? [] : attachmentResult.data ?? []) as Array<Record<string, unknown>>)
    .filter(row => row.filename !== 'retained-smime-recovery.edi' && reviewRecord(row.metadata)?.retainedSmimeRecovery !== true)
  const jobs = (jobResult.data ?? []) as Array<Record<string, unknown>>
  const openReviews = jobs.filter(
    (job) => job.status === 'manual_review' && job.review_resolved_at == null,
  )

  if (!message) {
    if (attachmentResult.error) throw attachmentResult.error
    return (
      <div>
        <AdminHeader title="Inbound mail saknas" userEmail={admin.email} workspaceMode="platform" />
        <main className="px-6 py-6 sm:px-8">
          <Link href="/admin/inbound-mail" className="text-sm font-semibold text-emerald-800 hover:text-emerald-900">Tillbaka</Link>
          <div className="mt-4 rounded-3xl border border-red-100 bg-white p-6 text-sm text-red-700">Inkommande mail hittades inte.</div>
        </main>
      </div>
    )
  }
  const showsHeldReception = message.match_status === 'protocol_response_held'
  const [smimeFailure, heldReception] = await Promise.all([
    currentSmimeFailure(id, message, attachments),
    showsHeldReception ? readHeldReception(message, id, admin.userId) : null,
  ])
  const hasReceivedOriginal = showsHeldReception && Boolean(reviewText(message.raw_edifact_payload) || reviewText(message.raw_email))
  if (attachmentResult.error && !smimeFailure) throw attachmentResult.error
  const smimeJob = smimeFailure ? smimeReviewJob(openReviews, message) : null

  const negativeTechnicalReceipt = await hasNegativeTechnicalReceipt(message, admin.userId)
  const heldMime = message.match_status === MULTIPLE_EDIFACT_ORIGINALS ? readRetainedImapMime(message, true) : null
  const physicalMimeParts = heldMime?.kind === 'verified' && heldMime.mime.physicalEdifactCandidateCount > 1
    ? heldMime.mime.physicalEdifactParts : []
  const query = await searchParams
  const selectedPart = query?.part
  const reprocessFeedback = query ? describeInboundReprocessFeedback(query) : null
  const canReviewCustomer = physicalMimeParts.length > 0 && canOpenCustomerDetail(admin.permissions)
  const reviewed = physicalMimeParts.map(part => ({ ...part, inspection: inspectRetainedEdifactPart(part.edifactPayload) }))
  const selection = reviewed.find(part => part.position === selectedPart)
  let reviewTarget: Awaited<ReturnType<typeof readRetainedEdifactReviewTarget>> = null
  if (canReviewCustomer && selection?.inspection.reference) {
    try {
      reviewTarget = await readRetainedEdifactReviewTarget({ actorUserId: admin.userId, selectedCompanyId: admin.companyId,
        mail: message, reference: selection.inspection.reference })
    } catch {
      // All unavailable or unapproved context follows the same manual hold.
    }
  }

  return (
    <div>
      <AdminHeader
        title="Inbound mail"
        subtitle="Här kan plattformsadministratören kontrollera originalmejlet, hur det tolkats och vilka uppgifter som har behandlats."
        userEmail={admin.email}
        workspaceMode="platform"
      />

      <main className="space-y-6 px-6 py-6 sm:px-8">
        {showsHeldReception ? (
          <section role="status" aria-label="Ediel-mottagningskvittot" className="rounded-3xl border border-amber-200 bg-amber-50/70 p-5">
            <h2 className="text-lg font-semibold text-slate-950">
              {heldReception?.classification === 'identity_conflict'
                ? 'Referenskonflikt i Ediel-mottagningen'
                : heldReception ? 'Dubblett väntar på protokollsvar' : 'Mottagningskvittot kunde inte verifieras'}
            </h2>
            {heldReception?.classification === 'identity_conflict' ? (
              <p className="mt-1 text-sm text-slate-700">Samma referens hör till olika original. Jämför meddelandena före fortsatt handläggning.</p>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-3 text-sm font-semibold">
              {hasReceivedOriginal ? (
                <a href="#inbound-original" className="underline">Visa mottaget original</a>
              ) : null}
              {heldReception ? (
                <Link href={`/admin/ediel/messages/${heldReception.sourceMessageId}`} prefetch={false} className="underline">
                  Öppna tidigare Ediel-original
                </Link>
              ) : null}
            </div>
          </section>
        ) : null}
        {smimeFailure ? (
          <section role="status" className="rounded-3xl border border-amber-200 bg-amber-50/70 p-5">
            <h2 className="text-lg font-semibold text-slate-950">S/MIME kunde inte dekrypteras</h2>
            {reviewText(message.raw_email) ? <p className="mt-1 text-sm text-slate-700">Det krypterade originalet är sparat.</p> : null}
            <p className="mt-1 text-sm text-slate-700">{smimeFailure.reason}</p>
            {smimeFailure.checkCertificate ? (
              <Link href="/admin/ediel/certificates" className="mt-2 inline-flex text-sm font-semibold text-emerald-800 underline">
                Öppna Ediel-certifikat
              </Link>
            ) : null}
          </section>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/admin/inbound-mail" className="inline-flex rounded-2xl border border-emerald-100 bg-white px-4 py-2 text-sm font-semibold text-emerald-800 shadow-sm shadow-emerald-950/5 hover:bg-emerald-50">
            Tillbaka till inkommande post
          </Link>
          <form action={reprocessInboundEmailAction}>
            <input type="hidden" name="id" value={id} />
            <button className="rounded-2xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white shadow-sm shadow-emerald-950/10 hover:bg-emerald-800">Processa om</button>
          </form>
        </div>

        {reprocessFeedback ? (
          <section role="status" className="space-y-1 rounded-2xl border border-slate-200 bg-white px-5 py-4 text-sm text-slate-800">
            <p>{reprocessFeedback.processing}</p>
            <p>{reprocessFeedback.queue}</p>
          </section>
        ) : null}

        {negativeTechnicalReceipt ? (
          <p className="text-sm font-semibold text-slate-800">Negativ teknisk kvittens sparad</p>
        ) : null}

        {openReviews.length > 0 ? (
          <section className="rounded-3xl border border-amber-200 bg-amber-50/70 p-5 shadow-sm shadow-amber-950/5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-800">Manuell granskning</p>
                <h2 className="mt-1 text-lg font-semibold text-slate-950">
                  {negativeTechnicalReceipt ? 'Följ upp det inkommande meddelandet' : 'Åtgärd krävs innan jobbet kan fortsätta'}
                </h2>
                <p className="mt-1 text-sm text-slate-700">Beslutet sparas tillsammans med det inkommande meddelandet och i ändringshistoriken.</p>
              </div>
              <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900">{openReviews.length} öppna</span>
            </div>

            <div className="mt-5 space-y-4">
              {openReviews.map((job) => (
                <InboundManualReviewForm
                  key={String(job.id)}
                  jobId={String(job.id)}
                  inboundEmailMessageId={id}
                  reviewOwner={reviewLabel(job.review_owner)}
                  reviewPriority={reviewLabel(job.review_priority)}
                  reviewSla={reviewDate(job.review_sla_due_at)}
                  reviewReason={(job === smimeJob ? smimeFailure?.reason : null) ?? reviewLabel(job.review_reason, job.error_message)}
                  requireNextStatusChoice={job === smimeJob}
                />
              ))}
            </div>
          </section>
        ) : null}

        <section className="grid gap-4 md:grid-cols-4">
          <div className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5 md:col-span-2">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Mail</p>
            <h2 className="mt-2 text-lg font-semibold text-slate-950">{String(message.subject ?? 'Utan ämne')}</h2>
            <p className="mt-2 text-sm text-slate-700">Från: {String(message.from_address ?? '—')}</p>
            <p className="mt-1 text-sm text-slate-700">Till: {String(message.to_address ?? '—')}</p>
          </div>
          <div className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Processing</p>
            <p className="mt-2 text-2xl font-semibold text-slate-950">{smimeFailure ? 'Dekryptering krävs' : String(message.processing_status ?? 'received')}</p>
            {smimeFailure ? null : <p className="mt-1 text-sm text-slate-700">Match: {String(message.match_status ?? 'not_checked')}</p>}
            {message.match_status === MULTIPLE_EDIFACT_ORIGINALS ? (
              <p className="mt-2 text-sm text-amber-800">Mejlet innehåller flera EDIFACT-original. Granska de sparade bilagorna och be avsändaren skicka varje utbyte separat.</p>
            ) : null}
            {message.match_status === INBOUND_ORIGINAL_ENVIRONMENT_UNVERIFIED ? (
              <p className="mt-2 text-sm text-amber-800">Verifiera originalets Ediel-miljö mot brevlådan före fortsatt behandling.</p>
            ) : null}
            {message.match_status === IMAP_ORIGINAL_CUSTODY_UNVERIFIED ? (
              <p className="mt-2 text-sm text-amber-800">Vi kunde inte bekräfta att det sparade mejlet stämmer med det som kom in.</p>
            ) : null}
          </div>
          <div className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Rader</p>
            <p className="mt-2 text-2xl font-semibold text-slate-950">{parseRows.length}</p>
            <p className="mt-1 text-sm text-slate-700">Resultat av läsningen</p>
          </div>
        </section>

        {physicalMimeParts.length > 0 ? (
          <section className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5">
            <h2 className="text-lg font-semibold text-slate-950">Verifierade EDIFACT-delar i originalmejlet</h2>
            <dl className="mt-4 space-y-4 text-sm text-slate-700">
              {reviewed.map((part) => (
                <div key={part.position} id={`ediel-part-${part.position}`}>
                  <dt className="font-semibold">MIME-position {part.position} · {part.filename ?? 'Del utan filnamn'}</dt>
                  <dd className="break-all">MIME-delens SHA-256 {part.sourceSha256}</dd>
                  <dd className="break-all">Avkodad SHA-256 {part.decodedSha256} · {part.decodedBytes} byte</dd>
                  <dd>{part.inspection.valid ? 'Kuvertets syntax är giltig' : part.inspection.issues.join(' ')}</dd>
                  <dd>
                    {selection === part && reviewTarget ? (
                      <Link className="underline" href={`/admin/customers/${encodeURIComponent(reviewTarget.customerId)}?tab=sites&site=${encodeURIComponent(reviewTarget.siteId)}#vald-anlaggning`}>Visa kund och anläggning för referensen</Link>
                    ) : selection !== part && canReviewCustomer && part.inspection.reference ? (
                      <Link className="underline" href={`?part=${part.position}#ediel-part-${part.position}`}>Granska kund och anläggning</Link>
                    ) : 'Kund och anläggning behöver verifieras manuellt.'}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}

        <details id="inbound-original" className="rounded-3xl border border-emerald-100 bg-white p-5">
          <summary className="cursor-pointer font-semibold text-slate-950">Teknisk detalj</summary>
          <div className="mt-4 grid gap-6 xl:grid-cols-2">
          <div className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5">
            <h2 className="text-lg font-semibold text-slate-950">Meddelandet som det togs emot</h2>
            <pre className="mt-4 max-h-[560px] overflow-auto rounded-2xl bg-slate-950 p-4 text-xs leading-5 text-slate-100">{codeBlock(message.raw_edifact_payload)}</pre>
          </div>

          <div className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5">
            <h2 className="text-lg font-semibold text-slate-950">E-postmeddelandet som det togs emot</h2>
            <pre className="mt-4 max-h-[560px] overflow-auto rounded-2xl bg-slate-950 p-4 text-xs leading-5 text-slate-100">{codeBlock(message.raw_email)}</pre>
          </div>
          </div>
        </details>

        <section className="grid gap-6 xl:grid-cols-3">
          <div className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5">
            <h2 className="text-lg font-semibold text-slate-950">Resultat av läsningen</h2>
            <pre className="mt-4 max-h-[420px] overflow-auto rounded-2xl bg-slate-50 p-4 text-xs leading-5 text-slate-700">{codeBlock(parseRows)}</pre>
          </div>
          <div className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5">
            <h2 className="text-lg font-semibold text-slate-950">Matchningsförsök</h2>
            <pre className="mt-4 max-h-[420px] overflow-auto rounded-2xl bg-slate-50 p-4 text-xs leading-5 text-slate-700">{codeBlock(matchRows)}</pre>
          </div>
          <div className="rounded-3xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5">
            <h2 className="text-lg font-semibold text-slate-950">Bilagor & jobb</h2>
            {attachmentResult.error ? <p className="mt-2 text-sm text-slate-700">{adminProblem('GX-INBOUND-MAIL-RECORD-02', 'Bilagor kunde inte läsas.')}</p> : null}
            <pre className="mt-4 max-h-[420px] overflow-auto rounded-2xl bg-slate-50 p-4 text-xs leading-5 text-slate-700">{codeBlock({ attachments: attachmentResult.error ? null : attachments, jobs })}</pre>
          </div>
        </section>
      </main>
    </div>
  )
}
