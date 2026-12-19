// lib/customers/poaRecipientExtract.ts
//
// AVT-070 and AVT-074 (samlad åtgärdsplan 2026-12-19, 4.2): an extract of a
// signed fullmakt for one recipient.
//
//   * AVT-070: each recipient gets only what it needs to act on the fullmakt.
//     The grid owner gets the customer, the facility (address, anläggnings-id,
//     mätpunkt) and the grid-owner purposes; the current supplier gets the
//     customer, the anläggnings-id and the current-contract purpose. Neither
//     gets the signer's IP address, BankID reference, signer identity number,
//     the signed legal text or the other recipient's purposes.
//   * AVT-074: the extract is verifiable against the signed original: it names
//     the original's SHA-256, the fullmakt reference and the verification
//     reference, and carries its own SHA-256 over a canonical form, so anyone
//     holding the extract and the original's checksum can check both.
//
// Parties come from the evidence frozen at acceptance (poaAcceptanceParties),
// never from today's registry. The purpose sentences are the shared wording in
// poaPurposes. Pure: no server or database access.
import { createHash } from 'node:crypto'
import { POA_PURPOSE_LABELS, poaPurposeKeysFromScopes, storedPoaScopes, type PoaPurposeKey } from './poaPurposes'
import { poaAcceptanceParties, poaMailEvidence, poaPrintedValidity } from '@/lib/email/poaMailEvidence'

type Row = Record<string, unknown>
const clean = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const SHA256 = /^[a-f0-9]{64}$/

export const POA_RECIPIENT_EXTRACT_SCHEMA = 'gridex_poa_recipient_extract_v1'

export type PoaExtractRecipient = 'grid_owner' | 'current_supplier'

/** The purposes each recipient acts on. */
const RECIPIENT_PURPOSES: Record<PoaExtractRecipient, readonly PoaPurposeKey[]> = {
  grid_owner: ['grid_owner_data', 'metering_data'],
  current_supplier: ['current_supplier_contract'],
}

export type PoaRecipientExtract = {
  schema: typeof POA_RECIPIENT_EXTRACT_SCHEMA
  recipient: PoaExtractRecipient
  power_of_attorney_reference: string
  verification_reference: string
  original_sha256: string
  accepted_at: string | null
  valid_from: string | null
  valid_to: string | null
  holder: { name: string | null; organization_number: string | null }
  customer: { name: string; identity: string }
  facility: { facility_id: string | null; metering_point_id: string | null; street: string | null; postal_code: string | null; city: string | null }
  purposes: string[]
  extract_sha256: string
}

export class PoaRecipientExtractError extends Error {
  constructor(readonly code: 'poa_extract_original_missing' | 'poa_extract_reference_missing' | 'poa_extract_party_missing'
    | 'poa_extract_purpose_not_covered') {
    super(code)
    this.name = 'PoaRecipientExtractError'
  }
}

/** JSON with sorted object keys: the same extract always hashes the same. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Row).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Row)[key])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

function extractHash(extract: Omit<PoaRecipientExtract, 'extract_sha256'>): string {
  return createHash('sha256').update(canonical(extract), 'utf8').digest('hex')
}

/** The fullmakt reference an extract names: the public reference, else the stored reference. */
export function poaExtractReference(poa: Row): string | null {
  return clean(poa.power_of_attorney_reference) ?? clean(poaMailEvidence(poa).reference)
}

/**
 * The extract of one signed fullmakt for one recipient, bound to the archived
 * original by its checksum. Refuses a fullmakt that does not cover the
 * recipient's purposes, or whose parties or references are not established.
 */
export function buildPoaRecipientExtract(input: { poa: Row; recipient: PoaExtractRecipient; originalSha256: string }): PoaRecipientExtract {
  const originalSha256 = clean(input.originalSha256)?.toLowerCase() ?? ''
  if (!SHA256.test(originalSha256)) throw new PoaRecipientExtractError('poa_extract_original_missing')
  const poa = input.poa
  const proof = poaMailEvidence(poa)
  const reference = poaExtractReference(poa)
  const verificationReference = clean(proof.verificationReference)
  if (!reference || !verificationReference) throw new PoaRecipientExtractError('poa_extract_reference_missing')

  const given = new Set(poaPurposeKeysFromScopes(storedPoaScopes(poa).length ? storedPoaScopes(poa) : proof.signedScopes))
  const purposes = RECIPIENT_PURPOSES[input.recipient].filter((key) => given.has(key))
  if (!purposes.length) throw new PoaRecipientExtractError('poa_extract_purpose_not_covered')

  const frozen = poaAcceptanceParties(poa)
  const signed = record(record(poa.fullmakt_snapshot).customer)
  const customer = record(frozen?.customer), holder = record(frozen?.holder)
  const facility = record(frozen?.facility), meter = record(frozen?.metering_point)
  const customerName = clean(signed.name) ?? clean(customer.name)
  const customerIdentity = clean(signed.identity) ?? clean(customer.identity)
  if (!customerName || !customerIdentity) throw new PoaRecipientExtractError('poa_extract_party_missing')
  const validity = poaPrintedValidity(poa)
  const facilityId = clean(facility.facility_id) ?? clean(meter.site_facility_id)

  const body: Omit<PoaRecipientExtract, 'extract_sha256'> = {
    schema: POA_RECIPIENT_EXTRACT_SCHEMA,
    recipient: input.recipient,
    power_of_attorney_reference: reference,
    verification_reference: verificationReference,
    original_sha256: originalSha256,
    accepted_at: clean(poa.accepted_at) ?? clean(poa.signed_at),
    valid_from: validity.validFrom,
    valid_to: validity.validTo,
    holder: { name: clean(holder.name), organization_number: clean(holder.organization_number) },
    customer: { name: customerName, identity: customerIdentity },
    // The current supplier identifies the contract by the anläggnings-id; the
    // grid owner also needs the metering point and the address.
    facility: input.recipient === 'grid_owner'
      ? { facility_id: facilityId, metering_point_id: clean(meter.metering_point_id), street: clean(facility.street),
        postal_code: clean(facility.postal_code), city: clean(facility.city) }
      : { facility_id: facilityId, metering_point_id: null, street: null, postal_code: null, city: null },
    purposes: purposes.map((key) => POA_PURPOSE_LABELS[key]),
  }
  return { ...body, extract_sha256: extractHash(body) }
}

export type PoaExtractVerification =
  | { ok: true }
  | { ok: false; issue: 'extract_changed' | 'original_mismatch' | 'reference_mismatch' | 'schema_unknown' }

/**
 * Checks an extract: its own checksum, and that it names this original
 * (checksum) and this fullmakt (reference and verification reference).
 */
export function verifyPoaRecipientExtract(extract: unknown, original: {
  sha256: string; powerOfAttorneyReference: string; verificationReference: string
}): PoaExtractVerification {
  const row = record(extract)
  if (row.schema !== POA_RECIPIENT_EXTRACT_SCHEMA) return { ok: false, issue: 'schema_unknown' }
  const { extract_sha256: stated, ...body } = row
  if (typeof stated !== 'string' || extractHash(body as Omit<PoaRecipientExtract, 'extract_sha256'>) !== stated) return { ok: false, issue: 'extract_changed' }
  if (row.original_sha256 !== clean(original.sha256)?.toLowerCase()) return { ok: false, issue: 'original_mismatch' }
  if (row.power_of_attorney_reference !== original.powerOfAttorneyReference || row.verification_reference !== original.verificationReference) {
    return { ok: false, issue: 'reference_mismatch' }
  }
  return { ok: true }
}

const RECIPIENT_LABELS: Record<PoaExtractRecipient, string> = { grid_owner: 'nätägaren', current_supplier: 'nuvarande elleverantör' }

/** Plain text of the extract, for a mail body or a text attachment. */
export function poaRecipientExtractText(extract: PoaRecipientExtract): string {
  const facility = extract.facility
  const address = [facility.street, [facility.postal_code, facility.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  return [
    `Utdrag ur fullmakt ${extract.power_of_attorney_reference} för ${RECIPIENT_LABELS[extract.recipient]}`,
    `Kund: ${extract.customer.name} (${extract.customer.identity})`,
    ...(extract.holder.name ? [`Fullmaktshavare: ${extract.holder.name}${extract.holder.organization_number ? ` (${extract.holder.organization_number})` : ''}`] : []),
    ...(facility.facility_id ? [`Anläggnings-id: ${facility.facility_id}`] : []),
    ...(facility.metering_point_id ? [`Mätpunkt: ${facility.metering_point_id}`] : []),
    ...(address ? [`Anläggningens adress: ${address}`] : []),
    `Giltighet: ${extract.valid_from ?? '—'} – ${extract.valid_to ?? '—'}`,
    'Fullmakten omfattar för er del:',
    ...extract.purposes.map((purpose, index) => `${index + 1}) ${purpose}`),
    `Verifikat: ${extract.verification_reference}`,
    `Kontrollsumma för det signerade originalet (SHA-256): ${extract.original_sha256}`,
    `Utdragets kontrollsumma (SHA-256): ${extract.extract_sha256}`,
  ].join('\n')
}
