import { createHash } from 'node:crypto'
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import MailReviewProposal from '@/app/admin/mail-review/[id]/MailReviewProposal'
import { MANUAL_MAIL_AI_MODEL } from '@/lib/inbound-mail/manualMailAiReader'
import { MANUAL_MAIL_DOCUMENT_EXTRACTOR_VERSION } from '@/lib/inbound-mail/manualMailDocumentParser'
import { createManualMailSourceCorpus } from '@/lib/inbound-mail/manualMailEvidenceSources'
import { assessManualReply, authoredManualReply } from '@/lib/inbound-mail/manualReplyAssessment'
import { manualVerifiedMail } from './helpers/manualVerifiedMail'

const network = vi.fn(() => { throw new Error('unexpected network') })
beforeEach(() => {
  vi.stubGlobal('fetch', network)
  vi.stubEnv('MANUAL_MAIL_AI_ENABLED', undefined)
  vi.stubEnv('OPENAI_API_KEY', undefined)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  expect(network).not.toHaveBeenCalled()
})

const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const sender = 'test@example.test'
const ids = { company_id: 'a', customer_id: 'customer-a', request_id: 'request-a' }
const paragraph = 'Avtalsslut: 2027-03-31'
const value = '2027-03-31'
type Row = ComponentProps<typeof MailReviewProposal>['row']
type Data = Record<string, unknown>
function mail(body = paragraph) {
  const sourceHash = hash(authoredManualReply(body))
  const automation: Data = { version: 1, sourceHash }
  const reading: Data = {
    version: 1, mode: 'read_only', review_required: true, model: MANUAL_MAIL_AI_MODEL, status: 'completed',
    source_hash: sourceHash, context: ids, review_reasons: [], outcome: 'contract_information',
    outcome_quote: paragraph, fields: [{ field: 'contract_end', value, quote: paragraph }],
  }
  const payload: Data = {
    sender_credible: true, sender_verification: manualVerifiedMail(sender),
    source_fingerprint: hash('synthetic'), source_fingerprint_version: 2,
    mime_requires_review: false, manual_reply_structure_requires_review: false, customer_identity_review_reasons: [],
    manual_automation: automation, ai_read_only: reading,
  }
  const row: Row = {
    id: 'm', ...ids, processing_state: 'needs_review', resolution_status: 'matched',
    from_email: sender, body_text: body, subject: null, attachmentDescriptors: [], received_at: '2026-12-27T13:00:00Z',
    extracted_payload: payload,
  }
  return { row, payload, reading, automation }
}
function documentMail(ocr = false) {
  const fixture = mail('Se bilaga.')
  const sha256 = hash(paragraph), attachmentId = 'part:2:' + sha256, sizeBytes = Buffer.byteLength(paragraph)
  const filename = ocr ? 'syntetisk.pdf' : 'syntetisk.txt'
  const mimeType = ocr ? 'application/pdf' : 'text/plain'
  const manifest = [{ attachmentId, mimePart: 2, sha256, sizeBytes, filename, mimeType, sourceRole: 'attachment' as const }]
  const units = [{ attachmentId, sha256, origin: ocr ? 'pdf_ocr' as const : 'text' as const, text: paragraph, locator: ocr ? 'page:1' : 'Rad 1' }]
  if (ocr) {
    fixture.automation.documentEligibility = { eligible: true, raw_sha256: 'a'.repeat(64) }
    fixture.automation.documentReading = {
      version: 1, status: 'completed', mode: 'transcription_only', complete: true, uncertain: false, units,
      extractor_version: MANUAL_MAIL_DOCUMENT_EXTRACTOR_VERSION, raw_source_hash: 'a'.repeat(64),
      source_fingerprint: fixture.payload.source_fingerprint, body_hash: hash('Se bilaga.'),
      context: { company_id: null, customer_id: null, request_id: null },
    }
  }
  const corpus = createManualMailSourceCorpus('Se bilaga.', units, manifest)
  if (!corpus.ok) throw new Error('synthetic corpus')
  fixture.row.attachmentDescriptors.push({ mimePart: 2, sha256, sizeBytes, filename,
    contentType: mimeType, capturedIssue: null, downloadable: true })
  fixture.automation.sourceHash = corpus.sourceHash
  fixture.automation.documentSources = { sourceVersion: 2, status: 'completed', reasons: [], manifest,
    manifestHash: corpus.manifestHash, catalog: corpus.catalog, extractorVersion: MANUAL_MAIL_DOCUMENT_EXTRACTOR_VERSION }
  Object.assign(fixture.reading, { source_version: 2, source_hash: corpus.sourceHash, manifest_hash: corpus.manifestHash,
    catalog: corpus.catalog, outcome_source: 1, fields: [{ field: 'contract_end', value, quote: paragraph, source: 1 }] })
  return fixture
}
const view = (row: Row, messageId = 'm') => renderToStaticMarkup(createElement(MailReviewProposal, { row, messageId }))
const held = (row: Row) => {
  const html = view(row)
  expect(html).not.toMatch(/<details|<blockquote|2027-03-31/)
  expect(html).toContain('Granska originalet')
}

it('opens verified evidence locally and names the missing field without an approval, send or save action', () => {
  const html = view(mail('Hej!\n\n' + paragraph + '\n> Avtalsslut: 2026-12-01').row)
  expect(html).toContain('<details ')
  expect(html).toContain('Granska förslag och källcitat')
  expect(html).toContain('Mejlsvar, stycke 2')
  expect(html).toContain('I tolkningen saknas tidigaste start')
  expect(html).toContain('>' + paragraph + '</blockquote>')
  expect(html).not.toMatch(/2026-12-01|<button|<form|<a |<input|<details open/)
})

it('preserves masking and escapes untrusted quoted markup', () => {
  const { row, reading } = mail(paragraph + '\n<script>test</script> ' + sender)
  const quote = paragraph + '\n<script>test</script> [MASKERAT]'
  Object.assign(reading, { outcome_quote: quote, fields: [{ field: 'contract_end', quote, value }] })
  const html = view(row)
  expect(html).toContain('&lt;script&gt;test&lt;/script&gt; [MASKERAT]')
  expect(html).not.toContain(sender)
  expect(html).not.toContain('<script>')
})

it('uses the existing signed manual assessment for a POA supplement without requiring AI', () => {
  const { row, payload } = mail('Fullmakten är ofullständig.')
  delete payload.ai_read_only
  payload.reply_assessment = assessManualReply(row.body_text!)
  const html = view(row)
  expect(html).toContain('Kontrollera fullmakten')
  expect(html).toContain('>Fullmakten är ofullständig.</blockquote>')
  payload.reply_assessment = assessManualReply('Fullmakten är återkallad.')
  held(row)
})

it('reconstructs the exact document and refuses a changed attachment or source ordinal', () => {
  const { row, reading } = documentMail()
  expect(view(row)).toContain('Bilaga 1, Rad 1, källa 2')
  reading.outcome_source = 0
  held(row)
  reading.outcome_source = 1
  row.attachmentDescriptors[0].sha256 = hash('changed')
  held(row)
})

it('requires the matching original OCR page and company context', () => {
  const { row, automation } = documentMail(true)
  expect(view(row)).toContain('Bilaga 1, page:1, källa 2')
  const stage = automation.documentReading as Data
  stage.context = { ...ids, company_id: 'wrong' }
  held(row)
  stage.context = ids
  stage.units = []
  held(row)
  delete automation.documentReading
  held(row)
})

it('ignores a stale source, quotes from history and dates qualified elsewhere in the message', () => {
  const { row } = mail()
  row.body_text = paragraph + '\n\nYtterligare text'
  held(row)
  held(mail('Hej!\n> ' + paragraph).row)
  held(mail(paragraph + '\n\nPreliminärt datum.').row)
  held(mail(paragraph + '\n\nAvtalsslut: 2027-05-01').row)
  held(mail(paragraph + '\n\n' + paragraph).row)
})

it.each([
  { status: 'unexpected' }, { context: { ...ids, company_id: 'b' } }, { context: { ...ids, request_id: 'other' } },
  { context: { ...ids, customer_id: 'other' } }, { scope_mode: 'multiple_facilities' }, { review_required: false },
  { source_hash: hash('wrong') }, { review_reasons: ['contradictory'] }, { review_reasons: ['other_customer'] },
  { fields: [{ field: 'contract_end', quote: paragraph, value: '2027' }] }, { outcome_quote: 'not in message' },
])('requires the current review context and complete exact field evidence %#', patch => {
  const { reading, row } = mail()
  Object.assign(reading, patch)
  held(row)
})

it.each([
  { sender_credible: false }, { sender_verification: manualVerifiedMail('other@example.test') },
  { sender_verification: { ...manualVerifiedMail(sender), signed_headers: [] } }, { mime_requires_review: true },
  { manual_reply_structure_requires_review: true }, { customer_identity_review_reasons: ['ambiguous'] },
])('does not trust an unverified sender, ambiguous MIME or uncertain identity %#', patch => {
  const { payload, row } = mail()
  Object.assign(payload, patch)
  held(row)
})

it('withholds the whole proposal outside this matched open review', () => {
  const { row } = mail()
  expect(view(row, 'another-mail')).toBe('')
  for (const patch of [{ company_id: null }, { request_id: null }, { customer_id: null },
    { processing_state: 'applied' }, { processing_state: 'unknown' }, { resolution_status: 'ambiguous' }]) {
    expect(view({ ...row, ...patch })).toBe('')
  }
})
