// lib/customers/poaSigningEvidence.ts
//
// Owner decision 2026-12-20: the grid owner always gets the whole fullmakt,
// byte for byte as archived, with its signing evidence. This module builds the
// signing-evidence document that goes with it (in the mail body).
//
// Every value is read from what was stored: the signing record on the
// fullmakt (accepted_at, method, signer_name, the stored IP hash, the
// verification reference) and the archive record (sha256, path, version,
// saved_at). Nothing is recalculated: the document checksum is the archive's
// stored checksum, the IP evidence is the stored hash. The validity period and
// the purposes are the ones the archived PDF prints (poaPrintedValidity, the
// shared labels in poaPurposes).
//
// Plan decision 6B: the personal number is shown masked; the full number stays
// in the stored snapshot. Owner decision 2026-12-20: the raw signer IP, exactly
// as the archive stores it, goes to the grid owner as part of this evidence
// only (never to the current supplier, never in a subject); each send records
// that it was disclosed and to whom.
//
// The per-recipient extract (AVT-070/074) is not sent in place of the fullmakt;
// it stays evidence-only metadata on the send.
//
// Pure: no server or database access.
import { createHash } from 'node:crypto'
import { poaMailEvidence, poaPrintedValidity, poaPrintedValidityText } from '@/lib/email/poaMailEvidence'
import { maskPersonalNumber } from '@/lib/security/signatureEvidence'
import { poaEdielReferenceOfPublic } from './poaEdielReference'
import { poaPurposeLabels, storedPoaScopes } from './poaPurposes'

type Row = Record<string, unknown>
const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const SHA256 = /^[a-f0-9]{64}$/

export const POA_SIGNING_EVIDENCE_SCHEMA = 'gridex_poa_signing_evidence_v1'

export type PoaSigningEvidence = {
  schema: typeof POA_SIGNING_EVIDENCE_SCHEMA
  power_of_attorney_id: string
  power_of_attorney_reference: string
  verification_reference: string | null
  /** The stored acceptance instant, as stored. */
  signed_at: string | null
  /** The same instant shown in Swedish time. */
  signed_at_stockholm: string | null
  signing_method: string | null
  signing_source: string | null
  bankid_verified: boolean
  bankid_reference: string | null
  signer_name: string | null
  /** 6B: masked; the full number stays in the stored snapshot. */
  signer_identity_masked: string | null
  /** The IP evidence as stored: the raw registered address, its source and the stored SHA-256. */
  ip_evidence: { address: string | null; source: string | null; sha256: string | null }
  document_sha256: string
  archive_reference: string
  archive_version: number | null
  archive_saved_at: string | null
  archive_saved_at_stockholm: string | null
  original_upload: boolean
  valid_from: string | null
  valid_to: string | null
  validity_text: string | null
  purposes: string[]
  evidence_sha256: string
}

export class PoaSigningEvidenceError extends Error {
  constructor(readonly code: 'poa_signing_evidence_archive_missing' | 'poa_signing_evidence_reference_missing') {
    super(code)
    this.name = 'PoaSigningEvidenceError'
  }
}

const STOCKHOLM = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
})

/** A stored instant in Swedish time ("2026-09-01 12:00:00 CEST"), or null when it is not an instant. */
export function stockholmTimestamp(value: string | null): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const parts = Object.fromEntries(STOCKHOLM.formatToParts(date).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second} ${parts.timeZoneName}`
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Row).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Row)[key])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

function evidenceHash(body: Omit<PoaSigningEvidence, 'evidence_sha256'>): string {
  return createHash('sha256').update(canonical(body), 'utf8').digest('hex')
}

/** The version number the archive record gives the current original, if any. */
function archiveVersion(archive: Row, path: string, sha256: string): number | null {
  const versions = Array.isArray(archive.versions) ? archive.versions.map(record) : []
  const index = versions.findIndex((entry) => entry.path === path && entry.sha256 === sha256)
  if (index < 0) return null
  const stated = versions[index].version
  return typeof stated === 'number' && Number.isInteger(stated) ? stated : index + 1
}

/**
 * The signing evidence of one archived fullmakt, read from the stored signing
 * and archive records. Refuses a fullmakt without an archived original (path
 * and checksum) or without a reference.
 */
export function buildPoaSigningEvidence(poa: Row): PoaSigningEvidence {
  const archive = record(record(poa.metadata).document_archive)
  const path = clean(archive.path), sha256 = clean(archive.sha256)?.toLowerCase() ?? null
  if (!path || !sha256 || !SHA256.test(sha256) || clean(poa.document_path) !== path) {
    throw new PoaSigningEvidenceError('poa_signing_evidence_archive_missing')
  }
  const proof = poaMailEvidence(poa)
  const id = clean(poa.id)
  const reference = clean(poa.power_of_attorney_reference) ?? clean(proof.reference)
  if (!id || !reference) throw new PoaSigningEvidenceError('poa_signing_evidence_reference_missing')
  const evidence = record(poa.evidence_payload)
  const signedAt = clean(poa.accepted_at) ?? clean(poa.signed_at)
  const savedAt = clean(archive.saved_at)
  const ipHash = clean(poa.accepted_ip_hash)?.toLowerCase() ?? null
  const validity = poaPrintedValidity(poa)
  const scopes = storedPoaScopes(poa)
  const body: Omit<PoaSigningEvidence, 'evidence_sha256'> = {
    schema: POA_SIGNING_EVIDENCE_SCHEMA,
    power_of_attorney_id: id,
    power_of_attorney_reference: reference,
    verification_reference: clean(proof.verificationReference),
    signed_at: signedAt,
    signed_at_stockholm: stockholmTimestamp(signedAt),
    signing_method: clean(poa.method),
    signing_source: clean(poa.source),
    bankid_verified: proof.bankidVerified,
    bankid_reference: proof.bankidVerified ? proof.bankidReference : null,
    signer_name: clean(poa.signer_name),
    signer_identity_masked: maskPersonalNumber(clean(poa.signer_identity_number)),
    // As stored: only an address the signer's request reported counts (never an API server's).
    ip_evidence: { address: evidence.ip_address_source === 'signer_reported' ? clean(evidence.ip_address) : null,
      source: clean(evidence.ip_address_source), sha256: ipHash && SHA256.test(ipHash) ? ipHash : null },
    document_sha256: sha256,
    archive_reference: path.slice(path.lastIndexOf('/') + 1),
    archive_version: archiveVersion(archive, path, sha256),
    archive_saved_at: savedAt,
    archive_saved_at_stockholm: stockholmTimestamp(savedAt),
    original_upload: archive.original_upload === true,
    valid_from: validity.validFrom,
    valid_to: validity.validTo,
    validity_text: clean(poaPrintedValidityText(poa)),
    purposes: poaPurposeLabels(scopes.length ? scopes : proof.signedScopes),
  }
  return { ...body, evidence_sha256: evidenceHash(body) }
}

/** Checks the stated checksum of a stored evidence record. */
export function poaSigningEvidenceIntact(value: unknown): boolean {
  const row = record(value)
  if (row.schema !== POA_SIGNING_EVIDENCE_SCHEMA) return false
  const { evidence_sha256: stated, ...body } = row
  return typeof stated === 'string' && evidenceHash(body as Omit<PoaSigningEvidence, 'evidence_sha256'>) === stated
}

const METHOD_LABELS: Record<string, string> = {
  email_link: 'Signeringslänk via e-post',
  secure_link_click: 'Säker signeringslänk vid avtalssignering',
  website_acceptance: 'Godkännande i webbformulär',
  admin_recorded: 'Registrerat av handläggare',
  bankid: 'BankID',
}

const or = (value: string | null, missing: string) => value ?? missing

/** Header line that starts the evidence block in the mail body. */
export const POA_SIGNING_EVIDENCE_HEADING = 'Signeringsbevis för bifogad fullmakt'

/** The evidence as plain text, for the mail body. */
export function poaSigningEvidenceText(evidence: PoaSigningEvidence): string {
  const method = evidence.signing_method
    ? `${METHOD_LABELS[evidence.signing_method] ?? evidence.signing_method} (${evidence.signing_method})` : null
  return [
    POA_SIGNING_EVIDENCE_HEADING,
    `Fullmaktsreferens: ${evidence.power_of_attorney_reference}`,
    `Verifikatsnummer: ${or(evidence.verification_reference, 'saknas i arkivet')}`,
    `Signerad (svensk tid): ${or(evidence.signed_at_stockholm, 'saknas i arkivet')}`,
    `Signeringsmetod: ${or(method, 'saknas i arkivet')}`,
    `BankID-signatur: ${evidence.bankid_verified ? `verifierad${evidence.bankid_reference ? ` (referens ${evidence.bankid_reference})` : ''}` : 'inte verifierad'}`,
    `Undertecknare: ${or(evidence.signer_name, 'saknas i arkivet')}`,
    `Undertecknarens personnummer (maskerat): ${or(evidence.signer_identity_masked, 'visas inte')}`,
    `Undertecknarens registrerade IP-adress: ${or(evidence.ip_evidence.address, 'saknas i arkivet')}`,
    ...(evidence.ip_evidence.sha256 ? [`IP-adressens lagrade SHA-256: ${evidence.ip_evidence.sha256}`] : []),
    `Fullmaktsdokumentets SHA-256 (bifogad fil): ${evidence.document_sha256}`,
    `Arkivreferens: ${evidence.archive_reference}${evidence.archive_version ? `, version ${evidence.archive_version}` : ''}`
      + `${evidence.archive_saved_at_stockholm ? `, arkiverad ${evidence.archive_saved_at_stockholm}` : ''}`,
    ...(evidence.original_upload ? ['Originalet är ett uppladdat dokument. Den bifogade filen är arkivets oförändrade kopia.'] : []),
    `Giltighet: ${evidence.valid_from ?? '-'} till och med ${evidence.valid_to ?? '-'}`,
    ...(evidence.validity_text ? [evidence.validity_text] : []),
    'Fullmakten omfattar:',
    ...(evidence.purposes.length ? evidence.purposes.map((purpose) => `- ${purpose}`) : ['- Omfattning framgår av den bifogade fullmakten.']),
    `Signeringsbevisets kontrollsumma (SHA-256): ${evidence.evidence_sha256}`,
  ].join('\n')
}

/** A mail body with the evidence block after the request text. */
export function appendPoaSigningEvidence(bodyText: string, evidence: PoaSigningEvidence): string {
  // The Z03 states the fullmakt with a shorter reference than the mail (at most 35 characters).
  const edielReference = poaEdielReferenceOfPublic(evidence.power_of_attorney_reference)
  const edielLine = edielReference ? `\n\nI Ediel-meddelandet om leverantörsbyte (RFF+ANJ) anges samma fullmakt med referensen ${edielReference}.` : ''
  return `${bodyText}\n\n${poaSigningEvidenceText(evidence)}${edielLine}`
}
