// Owner decision 2026-12-20: a first send to the grid owner carries the whole
// archived fullmakt (byte-identical to the stored archive object) and its
// signing evidence in the body. Puts each queued grid-owner row of a fake
// database into that state, as requestMissingFacilityInformation queues it.
import { appendPoaSigningEvidence, buildPoaSigningEvidence } from '@/lib/customers/poaSigningEvidence'
import { manualEmailHtmlFromText } from '@/lib/email/manualGridOwnerTemplates'
import type { FakeDb } from './poaMailFakeDb'

type Row = Record<string, unknown>
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}

export function prepareGridOwnerFullPoa(db: FakeDb): FakeDb {
  for (const row of db.tables.manual_email_outbox ?? []) {
    const attachment = record(Array.isArray(row.attachments) ? row.attachments[0] : null)
    const poa = (db.tables.powers_of_attorney ?? []).find((candidate) => candidate.id === attachment.poa_id)
    if (!poa || typeof attachment.content !== 'string') continue
    const archive = record(record(poa.metadata).document_archive)
    if (typeof archive.path !== 'string') continue
    poa.metadata = { ...record(poa.metadata), document_archive: { storage_bucket: 'customer-documents', ...archive } }
    db.storageFiles.set(`customer-documents/${archive.path}`, Buffer.from(attachment.content, 'base64'))
    const evidence = buildPoaSigningEvidence(poa)
    row.body_text = appendPoaSigningEvidence(String(row.body_text ?? ''), evidence)
    row.body_html = manualEmailHtmlFromText(String(row.body_text))
    row.recipient_resolution = { ...record(row.recipient_resolution), poa_signing_evidence: evidence }
  }
  return db
}
