import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { normalizeManualCommercialTerms } from '@/lib/inbound-mail/manualCommercialTerms'
import { normalizeManualFacilityFacts } from '@/lib/inbound-mail/manualFacilityFacts'
import { prepareManualMailAiInput, restoreManualMailAiReading, type ManualMailAiResult } from '@/lib/inbound-mail/manualMailAiReader'
import { MANUAL_MAIL_DOCUMENT_EXTRACTOR_VERSION, MANUAL_MAIL_DOCUMENT_LIMITS as limits, type ManualDocumentUnit } from '@/lib/inbound-mail/manualMailDocumentParser'
import { createManualMailSourceCorpus } from '@/lib/inbound-mail/manualMailEvidenceSources'
import { interpretManualMail } from '@/lib/inbound-mail/manualMailInterpretation'
import { object, type getManualMailReviewDetail } from '@/lib/inbound-mail/manualMailReviewQueue'
import { readStoredManualMailboxReceipt } from '@/lib/inbound-mail/manualMailboxReceipt'
import { assessManualReply, authoredManualReply, authoredManualReplyRequiresReview } from '@/lib/inbound-mail/manualReplyAssessment'

type Row = Pick<NonNullable<Awaited<ReturnType<typeof getManualMailReviewDetail>>>,
  'id' | 'company_id' | 'customer_id' | 'request_id' | 'resolution_status' | 'processing_state' |
  'from_email' | 'received_at' | 'body_text' | 'subject' | 'attachmentDescriptors'> & { extracted_payload: unknown }
type Reading = Extract<ManualMailAiResult, { status: 'completed' }>
type Proposal = { advice: string; missing: string; sources: { label: string; quote: string; values: string[] }[] }

const hash = z.string().regex(/^[a-f0-9]{64}$/)
const sender = z.object({
  version: z.literal(1), status: z.literal('verified'), method: z.literal('dkim'), raw_sha256: hash,
  from_email: z.string().email(), signing_domain: z.string(), signed_headers: z.array(z.string()).refine(headers => headers.includes('from')),
})

// Rebuild the same immutable corpus from the stored source locations. A changed
// locator, omitted paragraph or different attachment cannot inherit a reading.
function sourcesFor(row: Row, body: string, automation: Record<string, unknown>, saved: Record<string, unknown>) {
  if (automation.documentSources === undefined) {
    if (row.attachmentDescriptors.length || saved.source_version !== undefined || saved.catalog !== undefined
      || saved.manifest_hash !== undefined) return null
    return { text: body, sourceHash: createHash('sha256').update(body).digest('hex'), catalog: null }
  }
  const doc = object(automation.documentSources)
  if (doc.status !== 'completed' || doc.sourceVersion !== 2 || saved.source_version !== 2
    || doc.extractorVersion !== MANUAL_MAIL_DOCUMENT_EXTRACTOR_VERSION || !isDeepStrictEqual(doc.reasons, [])
    || !Array.isArray(doc.manifest) || doc.manifest.length !== row.attachmentDescriptors.length
    || !Array.isArray(doc.catalog) || doc.catalog.length > limits.units) return null
  const units: ManualDocumentUnit[] = []
  for (const raw of doc.catalog) {
    const { origin, part, attachmentId, sha256, locator, text } = object(raw)
    if (origin === 'body' || origin === 'pdf_ocr' || origin === 'image_ocr') continue
    if ((origin !== 'text' && origin !== 'spreadsheet') || typeof attachmentId !== 'string'
      || typeof sha256 !== 'string' || typeof locator !== 'string' || typeof text !== 'string'
      || text.length > limits.unitCharacters) return null
    if (part === 0) units.push({ origin, attachmentId, sha256, locator, text })
    else if (units.length) units[units.length - 1].text += '\n\n' + text
    else return null
  }
  // Restore visual pages in the transcription's original order and whitespace.
  const ocr = object(automation.documentReading)
  if (Array.isArray(ocr.units)) {
    if (ocr.units.length > limits.pdfPages) return null
    for (const value of ocr.units) {
      const unit = object(value)
      if ((unit.origin !== 'pdf_ocr' && unit.origin !== 'image_ocr') || typeof unit.text !== 'string') return null
      if (unit.text.trim()) units.push(value)
    }
  }
  const corpus = createManualMailSourceCorpus(body, units, doc.manifest, doc.extractorVersion)
  if (!corpus.ok || doc.manifestHash !== corpus.manifestHash || saved.manifest_hash !== corpus.manifestHash
    || !isDeepStrictEqual(doc.catalog, corpus.catalog) || !isDeepStrictEqual(saved.catalog, corpus.catalog)) return null
  for (const raw of doc.manifest) {
    const file = object(raw)
    const match = row.attachmentDescriptors.find(item => item.mimePart === file.mimePart)
    if (!match?.downloadable || match.capturedIssue || match.sha256 !== file.sha256 || match.sizeBytes !== file.sizeBytes
      || match.contentType.split(';')[0].trim().toLowerCase() !== file.mimeType
      || file.attachmentId !== 'part:' + match.mimePart + ':' + match.sha256) return null
  }
  return corpus
}

function reviewFocus(reading: Reading) {
  const values = new Set(reading.fields.map(field => field.field))
  switch (reading.outcome) {
    case 'facility_information':
      return { advice: 'Jämför anläggning och nätområde med förfrågan.',
        missing: [!values.has('facility_id') && 'anläggnings-id', !values.has('grid_area') && 'nätområde'].filter(Boolean).join(', ') }
    case 'contract_information':
      return { advice: 'Jämför datum och villkor med avtalet. Kontrollera eventuell brytavgift.',
        missing: [!values.has('contract_end') && 'avtalsslut', !values.has('earliest_start') && 'tidigaste start'].filter(Boolean).join(', ') }
    case 'completion_requested':
    case 'poa_rejected':
      return { advice: 'Kontrollera fullmakten, signeringsbeviset och mottagaren i kontaktregistret.',
        missing: values.has('missing_evidence') ? '' : 'vilket underlag motparten behöver' }
    case 'other':
      return { advice: 'Jämför svaret med förfrågan och bedöm vad motparten menar.', missing: 'en entydig svarstyp' }
  }
}

function review(row: Row): Proposal | null {
  const payload = object(row.extracted_payload), automation = object(payload.manual_automation)
  const proof = sender.safeParse(payload.sender_verification)
  if (payload.sender_credible !== true || !proof.success || proof.data.from_email !== row.from_email?.trim().toLowerCase()
    || proof.data.signing_domain !== proof.data.from_email.split('@')[1]
    || payload.mime_requires_review !== false || payload.manual_reply_structure_requires_review !== false
    || !isDeepStrictEqual(payload.customer_identity_review_reasons, []) || automation.version !== 1
    || automation.multi_site !== undefined || automation.site_applications !== undefined
    || payload.source_fingerprint_version !== 2 || typeof payload.source_fingerprint !== 'string'
    || !hash.safeParse(payload.source_fingerprint).success) return null
  if (automation.mailboxReceipt !== undefined && !readStoredManualMailboxReceipt({
    payload, receivedAt: row.received_at, sourceFingerprint: payload.source_fingerprint,
  })) return null
  const original = row.body_text ?? ''
  if (authoredManualReplyRequiresReview(original)) return null
  const body = authoredManualReply(original)
  if (automation.documentReading !== undefined) {
    const ocr = object(automation.documentReading), eligibility = object(automation.documentEligibility)
    const context = object(ocr.context)
    const unassigned = context.company_id === null && context.customer_id === null && context.request_id === null
    if (!unassigned && (context.company_id !== row.company_id || context.customer_id !== row.customer_id
      || context.request_id !== row.request_id)) return null
    if (ocr.version !== 1 || ocr.status !== 'completed' || ocr.complete !== true || ocr.uncertain !== false
      || ocr.mode !== 'transcription_only' || !Array.isArray(ocr.units) || !automation.documentSources
      || ocr.body_hash !== createHash('sha256').update(body).digest('hex') || eligibility.eligible !== true
      || eligibility.raw_sha256 !== proof.data.raw_sha256 || ocr.extractor_version !== MANUAL_MAIL_DOCUMENT_EXTRACTOR_VERSION
      || ocr.raw_source_hash !== proof.data.raw_sha256 || ocr.source_fingerprint !== payload.source_fingerprint) return null
  }
  const saved = object(payload.ai_read_only)
  // Deterministic requests for a POA correction bypass AI at ingestion.
  if (payload.ai_read_only === undefined && payload.reply_assessment && !row.attachmentDescriptors.length
    && automation.documentSources === undefined && automation.documentReading === undefined) {
    const assessment = assessManualReply(body, proof.data.signed_headers.includes('subject') ? row.subject : null)
    const prepared = prepareManualMailAiInput(body)
    if (!assessment || !isDeepStrictEqual(payload.reply_assessment, assessment) || prepared.status !== 'ready'
      || automation.sourceHash !== createHash('sha256').update(body).digest('hex')) return null
    const sources = prepared.paragraphs.flatMap((quote, index) => assessment.evidence.some(item => quote.includes(item.excerpt))
      ? [{ label: 'Mejlsvar, stycke ' + (index + 1), quote, values: [] }] : [])
    if (!sources.length) return null
    return { advice: 'Kontrollera fullmakten och signeringsbeviset. Verifiera mottagaren i kontaktregistret.',
      missing: 'handläggarens bedömning av fullmakten och kompletteringsbehovet', sources }
  }

  const context = object(saved.context)
  if (saved.version !== 1 || saved.review_required !== true || saved.scope_mode !== undefined
    || context.company_id !== row.company_id || context.customer_id !== row.customer_id || context.request_id !== row.request_id) return null
  const source = sourcesFor(row, body, automation, saved)
  if (!source || source.sourceHash !== saved.source_hash || source.sourceHash !== automation.sourceHash) return null
  const documentSources = !!source.catalog
  const reading = restoreManualMailAiReading(saved, source.text, { documentSources })
  if (reading?.status !== 'completed') return null
  const prepared = prepareManualMailAiInput(source.text, { documentSources })
  if (prepared.status !== 'ready') return null
  const { reasons, extracted } = interpretManualMail({ reading, authoredText: source.text, extracted: {}, documentSources })
  if (reasons.some(reason => reason !== 'counterparty_requires_action')) return null
  const input = { extracted, authoredText: source.text }
  if (!normalizeManualFacilityFacts(input).ok) return null
  const terms = normalizeManualCommercialTerms({ ...input, receivedAt: row.received_at })
  if (terms.reasons.some(reason => reason !== 'commercial_terms_missing')) return null

  const groups = new Map<number, Proposal['sources'][number]>()
  const entries = [...reading.fields, ...(reading.outcome_quote
    ? [{ quote: reading.outcome_quote, source: reading.outcome_source, value: '' }] : [])]
  for (const field of entries) {
    const index = field.source ?? prepared.paragraphs.indexOf(field.quote)
    if (!documentSources && prepared.paragraphs.lastIndexOf(field.quote) !== index) return null
    const item = source.catalog?.[index]
    const label = item && item.origin !== 'body'
      ? 'Bilaga ' + (row.attachmentDescriptors.findIndex(file => item.attachmentId === 'part:' + file.mimePart + ':' + file.sha256) + 1)
        + ', ' + item.locator + ', källa ' + (item.source + 1)
      : 'Mejlsvar, stycke ' + (index + 1)
    const group = groups.get(index) ?? { label, quote: field.quote, values: [] as string[] }
    if (field.value && (!('field' in field) || field.field !== 'recipient_correction')) group.values.push(field.value)
    groups.set(index, group)
  }
  return groups.size ? { ...reviewFocus(reading), sources: [...groups.values()] } : null
}

// Server component on the platform-admin-only review page. No provider, write
// operation or approval control belongs to this disclosure.
export default function MailReviewProposal({ row, messageId }: { row: Row; messageId: string }) {
  if (row.id !== messageId || row.processing_state !== 'needs_review' || row.resolution_status !== 'matched'
    || !row.company_id || !row.customer_id || !row.request_id) return null
  const proposal = review(row)
  if (!proposal) return <p className="rounded-2xl border bg-amber-50 p-4 text-sm">
    Granska originalet, avsändaren och kopplingen till förfrågan. Underlaget räcker inte för ett säkert förslag.
  </p>
  return (
    <details className="rounded-2xl border bg-white p-5">
      <summary className="cursor-pointer font-bold">Granska förslag och källcitat</summary>
      <p className="mt-3">{proposal.advice}</p>
      <p className="mt-2">{proposal.missing ? 'I tolkningen saknas ' + proposal.missing + '.' : 'Kontrollera om förfrågan kräver fler uppgifter.'}</p>
      {proposal.sources.map(({ label, quote, values }) => <div key={label} className="mt-4 break-words">
        <h3 className="font-semibold">{label}</h3>
        {values.length > 0 && <p>Föreslagna värden att kontrollera · {values.join(' · ')}</p>}
        <blockquote className="mt-1 whitespace-pre-wrap border-l-2 pl-3">{quote}</blockquote>
      </div>)}
      <p className="mt-3 text-sm text-slate-600">Citaten återger läst text. Maskeringar visas som [MASKERAT]. Jämför med originalet innan du bedömer svaret. Att öppna förslaget sparar eller skickar ingenting.</p>
    </details>
  )
}
