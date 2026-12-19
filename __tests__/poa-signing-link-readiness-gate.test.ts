// A fullmakt accepted through the separate signing link counts as sendable only
// after its private PDF is archived and bound, like an online-signature fullmakt.
import { describe, expect, it } from 'vitest'
import { hasExternallySendablePoa, hasPoaSigningLinkArchive } from '@/lib/customers/poaReadiness'
import { poaMailEvidenceFingerprint, poaMailEvidenceIssues } from '@/lib/email/poaMailEvidence'

const company = '00000000-0000-4000-8000-00000000a001'
const customer = '00000000-0000-4000-8000-00000000a002'
const poaId = '00000000-0000-4000-8000-00000000a003'
const sha = 'a'.repeat(64)
const path = `companies/${company}/customers/${customer}/powers-of-attorney/${poaId}/fullmakt-${sha}.pdf`

function linkPoa(metadata: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return {
    id: poaId, company_id: company, customer_id: customer, source: 'ops_poa_signing_link', status: 'signed',
    accepted_at: '2026-12-19T10:00:00Z', signed_at: '2026-12-19T10:00:00Z', method: 'email_link', signer_name: 'Testperson',
    signer_identity_number: '200001010000', reference: 'FM-1', document_id: null, document_path: null,
    signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'],
    fullmakt_snapshot: { signing_link_id: 'l1', legal_text: { version: 'v1' } },
    evidence_payload: { source: 'ops_poa_signing_link', capture_type: 'structured_complete', verification_reference: 'VR-1',
      ip_address: '192.0.2.10', ip_address_source: 'signer_reported', signing_link_id: 'l1' },
    metadata, ...extra,
  } as Record<string, unknown>
}

function archived() {
  const base = linkPoa({}, { document_id: '00000000-0000-4000-8000-00000000a004', document_path: path })
  const evidenceSha = poaMailEvidenceFingerprint(base)
  base.metadata = { poa_signing_link_archive_pending: false,
    document_archive: { storage_bucket: 'customer-documents', sha256: sha, evidence_sha256: evidenceSha, path } }
  return base
}

describe('separate fullmakt signing link: archive gate', () => {
  it('holds back a link fullmakt whose archive is pending', () => {
    const pending = linkPoa({ poa_signing_link_archive_pending: true })
    expect(hasPoaSigningLinkArchive(pending)).toBe(false)
    expect(hasExternallySendablePoa(pending)).toBe(false)
    expect(poaMailEvidenceIssues(pending).map((issue) => issue.code)).toContain('poa_private_archive_pending')
  })

  it('accepts it once the private PDF is archived and bound to the same evidence', () => {
    const row = archived()
    expect(hasPoaSigningLinkArchive(row)).toBe(true)
    expect(poaMailEvidenceIssues(row)).toEqual([])
  })

  it('refuses an archive path under another company', () => {
    const row = archived()
    const foreign = path.replace(company, '00000000-0000-4000-8000-00000000b001')
    row.document_path = foreign
    ;(row.metadata as Record<string, Record<string, unknown>>).document_archive.path = foreign
    expect(hasPoaSigningLinkArchive(row)).toBe(false)
  })

  it('refuses an archive whose evidence fingerprint no longer matches', () => {
    const row = archived()
    ;(row.metadata as Record<string, Record<string, unknown>>).document_archive.evidence_sha256 = 'b'.repeat(64)
    expect(poaMailEvidenceIssues(row).map((issue) => issue.code)).toContain('poa_private_archive_pending')
  })

  it('leaves fullmakter from other sources unaffected by this gate', () => {
    expect(hasPoaSigningLinkArchive({ ...linkPoa({}), source: 'admin_upload', evidence_payload: {} })).toBe(true)
  })
})
