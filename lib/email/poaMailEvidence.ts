import { isIP } from 'node:net'
import { createHash } from 'node:crypto'
import { defaultPowerOfAttorneyLastValidDay, hasOnlineSignaturePoaArchive, hasPoaSigningLinkArchive, poaCaptureSource } from '@/lib/customers/poaReadiness'
import { poaValidityPeriodText, storedPoaValidityChoice, type PoaValidityChoice } from '@/lib/customers/poaValidity'
type Row = Record<string, unknown>
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

export function poaMailEvidence(poa: Row) {
  const evidence = record(poa.evidence_payload)
  const snapshot = record(poa.fullmakt_snapshot)
  const legal = record(snapshot.legal_text)
  // Only the server's provider-verification record can attest BankID. The
  // client-supplied method string and arbitrary metadata cannot attest it.
  const signature = record(evidence.verified_signature)
  const bankidReference = clean(signature.reference)
  const bankidVerified = signature.provider === 'bankid' && signature.status === 'completed'
    && signature.verification_source === 'server_callback' && Boolean(bankidReference)
  const scopes = poa.signed_scope_snapshot ?? snapshot.scopes ?? record(poa.scope_summary).scopes
  return {
    reference: clean(poa.reference) ?? clean(poa.id),
    verificationReference: clean(evidence.verification_reference),
    signerIpAddress: evidence.ip_address_source === 'signer_reported' && isIP(clean(evidence.ip_address) ?? '') ? clean(evidence.ip_address) : null,
    bankidReference, bankidVerified,
    legalText: clean(legal.body) ?? clean(snapshot.rendered_body) ?? clean(snapshot.body),
    legalTextTitle: clean(legal.title) ?? clean(snapshot.title),
    legalTextVersion: clean(legal.version) ?? clean(snapshot.version),
    signedScopes: Array.isArray(scopes) ? scopes.filter((scope): scope is string => typeof scope === 'string')
      : clean(poa.scope) ? [String(poa.scope)] : [],
  }
}

/** Written only by the database at the moment of acceptance (see
 * 20261219130000_freeze_poa_acceptance_parties.sql). Never derived from today's registry. */
export const POA_ACCEPTANCE_PARTIES_SCHEMA = 'gridex_poa_acceptance_parties_v1'
export function poaAcceptanceParties(poa: Row): Row | null {
  const frozen = record(record(poa.evidence_payload).acceptance_parties)
  return frozen.schema === POA_ACCEPTANCE_PARTIES_SCHEMA && frozen.captured_by === 'database_trigger' ? frozen : null
}

/** The validity the customer approved: the signing snapshot or the database
 * freeze at acceptance. Only a legacy capture without either falls back to the row. */
export function poaApprovedValidity(poa: Row): { validFrom: string | null; validTo: string | null; frozen: boolean } {
  const snapshot = record(poa.fullmakt_snapshot)
  if (clean(snapshot.valid_from) || clean(snapshot.valid_to)) return { validFrom: clean(snapshot.valid_from), validTo: clean(snapshot.valid_to), frozen: true }
  const frozen = poaAcceptanceParties(poa)
  if (frozen) {
    const validity = record(frozen.validity)
    return { validFrom: clean(validity.valid_from), validTo: clean(validity.valid_to) ?? clean(validity.valid_until), frozen: true }
  }
  return { validFrom: clean(poa.valid_from), validTo: clean(poa.valid_to) ?? clean(poa.valid_until), frozen: false }
}

/** What the document prints. The approved last day when one was given; else the
 * 12-month rule from the acceptance (owner decision D5), marked as the rule.
 * Kept separate from poaApprovedValidity so stored evidence bindings never move. */
export function poaPrintedValidity(poa: Row): { validFrom: string | null; validTo: string | null; validToRule: 'approved' | 'default_12_months' | null } {
  const approved = poaApprovedValidity(poa)
  const recorded = record(record(poa.evidence_payload).validity_default)
  const acceptedAt = clean(poa.accepted_at) ?? clean(poa.signed_at)
  if (approved.validTo) {
    const byRule = recorded.schema === 'gridex_poa_default_validity_v1' && clean(recorded.valid_to) === approved.validTo
      && approved.validTo === defaultPowerOfAttorneyLastValidDay(acceptedAt)
    return { validFrom: approved.validFrom, validTo: approved.validTo, validToRule: byRule ? 'default_12_months' : 'approved' }
  }
  const byRule = defaultPowerOfAttorneyLastValidDay(acceptedAt)
  return { validFrom: approved.validFrom, validTo: byRule, validToRule: byRule ? 'default_12_months' : null }
}

/** The validity choice frozen when the fullmakt was signed (signing link or
 * online contract signing), or null when none was recorded. */
export function poaSignedValidityChoice(poa: Row): PoaValidityChoice | null {
  const snapshot = record(poa.fullmakt_snapshot)
  if (snapshot.validity !== undefined && snapshot.validity !== null) return storedPoaValidityChoice(snapshot.validity)
  const evidence = record(poa.evidence_payload)
  return evidence.validity_choice !== undefined && evidence.validity_choice !== null ? storedPoaValidityChoice(evidence.validity_choice) : null
}

/** The approved period in words, exactly as the PDF and the confirmation e-mail state it. */
export function poaPrintedValidityText(poa: Row): string {
  const printed = poaPrintedValidity(poa)
  return poaValidityPeriodText({ validFrom: printed.validFrom, validTo: printed.validTo, choice: poaSignedValidityChoice(poa),
    byDefaultRule: printed.validToRule === 'default_12_months' })
}

/** Who signed for a company customer through a representative, as frozen at signing. */
export function poaSignedRepresentative(poa: Row): { roleLabel: string; signsFor: string | null; signsForOrganizationNumber: string | null } | null {
  const signer = record(record(poa.fullmakt_snapshot).signer)
  const roleLabel = clean(signer.role_label)
  if (signer.kind !== 'authorized_representative' || !roleLabel) return null
  return { roleLabel, signsFor: clean(signer.signs_for), signsForOrganizationNumber: clean(signer.signs_for_organization_number) }
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value as Row).sort().map((key) => [key, canonical((value as Row)[key])]))
  }
  return value === undefined ? null : value
}
const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')

/** V1 covers only the consent proof. Kept unchanged so every stored V1 binding still verifies. */
export function poaEvidenceFingerprintV1(poa: Row): string {
  return createHash('sha256').update(JSON.stringify({ ...poaMailEvidence(poa), accepted_at: poa.accepted_at,
    signed_at: poa.signed_at, signer_name: poa.signer_name, signer_identity_number: poa.signer_identity_number, method: poa.method })).digest('hex')
}

/** The customer who approved. A verified canonical merge moves the POA row, not
 * its approval: frozen evidence, then the archived binding, then the row. */
export function poaEvidenceCustomerId(poa: Row): string | null {
  const frozen = record(poaAcceptanceParties(poa)?.customer)
  const archive = record(record(poa.metadata).document_archive)
  return clean(frozen.customer_id) ?? clean(record(poa.fullmakt_snapshot).customer_id)
    ?? (archive.evidence_fingerprint_version === 2 ? clean(archive.evidence_customer_id) : null) ?? clean(poa.customer_id)
}

/** V2 covers the whole immutable approval record: party and object references,
 * text and version, approved validity, signer, scope and consent proof. Lifecycle
 * fields (status, revocation, archive pointers, notes) are deliberately excluded. */
export function poaEvidenceFingerprintV2(poa: Row, customerId: string | null = poaEvidenceCustomerId(poa)): string {
  const evidence = record(poa.evidence_payload), validity = poaApprovedValidity(poa)
  return sha256({
    schema: 'gridex_poa_evidence_v2', power_of_attorney_id: clean(poa.id), company_id: clean(poa.company_id), customer_id: customerId,
    facility: { customer_site_id: clean(poa.customer_site_id) ?? clean(poa.site_id), metering_point_id: clean(poa.metering_point_id) },
    proof: poaMailEvidence(poa), source: clean(poa.source), scope: clean(poa.scope),
    legal_text_version_id: clean(poa.legal_text_version_id), legal_bundle_version_document_id: clean(poa.legal_bundle_version_document_id),
    approved_validity: { valid_from: validity.validFrom, valid_to: validity.validTo },
    // The consent instant shown on the original. A later verification time is lifecycle, not approval.
    accepted_at: clean(poa.accepted_at) ?? clean(poa.signed_at),
    signer_name: clean(poa.signer_name), signer_identity_number: clean(poa.signer_identity_number), method: clean(poa.method),
    fullmakt_snapshot: record(poa.fullmakt_snapshot), acceptance_parties: poaAcceptanceParties(poa),
    original: { signature_request_id: clean(evidence.signature_request_id), signature_snapshot_sha256: clean(evidence.signature_snapshot_sha256),
      capture_source: clean(evidence.capture_source), legal_bundle_version_id: clean(evidence.legal_bundle_version_id),
      legal_bundle_version_document_id: clean(evidence.legal_bundle_version_document_id), legal_document_sha256: clean(evidence.legal_document_sha256) },
  })
}

export const POA_EVIDENCE_FINGERPRINT_VERSION = 2 as const
/** What a new archive or reservation binds to. */
export function poaEvidenceBinding(poa: Row) {
  const customerId = poaEvidenceCustomerId(poa)
  return { version: POA_EVIDENCE_FINGERPRINT_VERSION, sha256: poaEvidenceFingerprintV2(poa, customerId), customerId }
}

/** Dispatch on the version stored with the hash. A hash without a version is V1. */
export function poaEvidenceFingerprintMatches(poa: Row, stored: { sha256: unknown; version?: unknown }): boolean {
  const hash = clean(stored.sha256)
  if (!hash || !/^[a-f0-9]{64}$/.test(hash)) return false
  return stored.version === 2 ? hash === poaEvidenceFingerprintV2(poa) : stored.version == null && hash === poaEvidenceFingerprintV1(poa)
}

/** The fingerprint this POA's evidence is bound under. A historic V1 archive
 * that still matches keeps verifying as V1. Anything else, including a V1
 * archive whose evidence has since changed, binds V2: the version the next
 * archive is written under, so a value taken before re-archiving still matches. */
export function poaMailEvidenceFingerprint(poa: Row): string {
  const archive = record(record(poa.metadata).document_archive)
  const v1 = clean(archive.evidence_sha256) && archive.evidence_fingerprint_version == null ? poaEvidenceFingerprintV1(poa) : null
  return v1 && v1 === clean(archive.evidence_sha256) ? v1 : poaEvidenceFingerprintV2(poa)
}

// Electronic consent exported through the API needs an auditable verification
// number and the signer IP. BankID is an optional alternative backed by a
// server-verified callback, never a condition inferred from an email domain.
export function poaMailEvidenceIssues(poa: Row): Array<{ code: string; message: string }> {
  const source = poaCaptureSource(poa)
  if (!['website_api', 'customer_portal_api', 'ops_online_signature', 'ops_poa_signing_link'].includes(source ?? '')) return []
  const evidence = poaMailEvidence(poa)
  const archive = record(record(poa.metadata).document_archive)
  const archived = source === 'ops_online_signature' ? hasOnlineSignaturePoaArchive(poa)
    : source === 'ops_poa_signing_link' ? hasPoaSigningLinkArchive(poa) : true
  const archiveIssues = (source === 'ops_online_signature' || source === 'ops_poa_signing_link')
    && (!archived || archive.evidence_sha256 !== poaMailEvidenceFingerprint(poa))
    ? [{ code: 'poa_private_archive_pending', message: 'Fullmaktens privata PDF och originalbevis måste verifieras innan utskick.' }] : []
  if (evidence.bankidVerified) return archiveIssues
  return [
    ...archiveIssues,
    ...(!evidence.verificationReference ? [{ code: 'poa_verification_number_missing', message: 'Fullmakten saknar verifikatsnummer för kundens godkännande. Komplettera godkännandeverifikatet före utskick.' }] : []),
    ...(!evidence.signerIpAddress ? [{ code: 'poa_signer_ip_missing', message: 'Kundens IP-adress vid godkännandet saknas. Tenantens formulärserver måste skicka kundens registrerade IP-adress i fullmaktsunderlaget; API-serverns IP räknas inte som kundens.' }] : []),
  ]
}
