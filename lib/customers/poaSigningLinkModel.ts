// Pure rules of the separate fullmakt signing link (owner decisions D4, D7).
// No server or database access: shared by the server library, the staff form
// and the public token page.
import { canonicalSwedishPersonalNumber } from '@/lib/validation/customerFields'
import { poaValidityErrorMessage } from './poaValidity'
import { poaCoversFacility } from '@/lib/customer-operations/poaFacilityCoverage'
import { hasOnlineSignaturePoaArchive, hasPoaSigningLinkArchive, powerOfAttorneyIsWithinValidity } from './poaReadiness'
import { poaPurposeSentence, storedPoaScopes } from './poaPurposes'

export const POA_SIGNING_LINK_TOKEN_PATTERN = /^[0-9a-f]{64}$/

/** Roles an authorised representative may sign in. Labels match the database. */
export const POA_REPRESENTATIVE_ROLES = [
  { value: 'firmatecknare', label: 'Firmatecknare' },
  { value: 'behorig_foretradare', label: 'Behörig företrädare' },
  { value: 'verkstallande_direktor', label: 'Verkställande direktör' },
  { value: 'styrelseledamot', label: 'Styrelseledamot' },
  { value: 'prokurist', label: 'Prokurist' },
] as const

export type PoaRepresentativeRole = (typeof POA_REPRESENTATIVE_ROLES)[number]['value']

export type PoaSigningLinkRepresentativeInput = {
  name: string
  role: string
  email: string
  personalNumber?: string | null
}

export type PoaSigningLinkRepresentative = {
  name: string
  role: PoaRepresentativeRole
  email: string
  personal_number: string | null
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export class PoaSigningLinkInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PoaSigningLinkInputError'
  }
}

/** Validates and normalises the representative entered by staff. The
 * personnummer is optional; when given it must be a real personnummer. */
export function normalizePoaSigningLinkRepresentative(
  input: PoaSigningLinkRepresentativeInput,
  today: Date = new Date(),
): PoaSigningLinkRepresentative {
  const name = input.name?.trim() ?? ''
  if (name.length < 2 || name.length > 200) throw new PoaSigningLinkInputError('Ange företrädarens namn.')
  const role = POA_REPRESENTATIVE_ROLES.find((option) => option.value === input.role?.trim())?.value
  if (!role) throw new PoaSigningLinkInputError('Välj företrädarens roll.')
  const email = input.email?.trim().toLowerCase() ?? ''
  if (!EMAIL.test(email) || email.length > 254) throw new PoaSigningLinkInputError('Ange företrädarens e-postadress.')
  const rawNumber = input.personalNumber?.trim() ?? ''
  let personalNumber: string | null = null
  if (rawNumber) {
    personalNumber = canonicalSwedishPersonalNumber(rawNumber, today)
    if (!personalNumber) throw new PoaSigningLinkInputError('Personnumret är inte giltigt. Lämna fältet tomt om det inte är känt.')
  }
  return { name, role, email, personal_number: personalNumber }
}

/** Masks a personnummer for display: YYYYMMDD-****. Other identities unchanged. */
export function maskPersonalIdentity(value: string | null | undefined): string | null {
  const digits = (value ?? '').replace(/\D/g, '')
  if (digits.length === 12 && /^(18|19|20)/.test(digits)) return `${digits.slice(0, 8)}-****`
  if (digits.length === 10 && Number(digits[2]) < 2) return `${digits.slice(0, 6)}-****`
  return value?.trim() || null
}

/** A sole trader's organisation number is the owner's personnummer (third digit below 2). */
export function isSoleTraderOrganizationNumber(value: string | null | undefined): boolean {
  let digits = (value ?? '').replace(/\D/g, '')
  if (digits.length === 12) digits = digits.slice(2)
  return digits.length === 10 && Number(digits[2]) < 2
}

/** Who signs: a consumer or sole trader signs; another business signs through a representative. */
export function poaSigningLinkSignerKind(customer: { customer_type?: string | null; org_number?: string | null;
  organization_number?: string | null }): 'customer' | 'authorized_representative' {
  const type = (customer.customer_type ?? 'private').trim().toLowerCase()
  if (type === 'private') return 'customer'
  return isSoleTraderOrganizationNumber(customer.org_number ?? customer.organization_number) ? 'customer' : 'authorized_representative'
}

type Party = { name?: string | null; organization_number?: string | null; company_id?: string | null }

export type PoaSigningLinkTerms = {
  schema?: string
  link_id?: string
  contract_number?: string | null
  contract_name?: string | null
  holder?: Party | null
  executor?: Party | null
  customer?: { name?: string | null; identity?: string | null } | null
  facility?: { facility_id?: string | null; street?: string | null; postal_code?: string | null; city?: string | null } | null
  metering_point?: { metering_point_id?: string | null } | null
  sole_trader?: boolean
  signer?: { kind?: string; name?: string | null; role?: string | null; role_label?: string | null; identity_masked?: string | null;
    signs_for?: string | null; signs_for_organization_number?: string | null } | null
  scopes?: string[]
  purpose?: string | null
  /** The frozen validity choice (read with storedPoaValidityChoice); older links stored {months, starts: 'on_acceptance'}. */
  validity?: unknown
  legal_text?: { title?: string | null; version?: string | null; body?: string | null } | null
}

const ACCEPTED = new Set(['signed', 'active', 'accepted', 'completed'])
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null

/**
 * Does this stored fullmakt make a new signing link for the site unnecessary?
 * The same rule as gridex_poa_signing_link_valid_poa_exists_v1 (20261219260000).
 * Company and customer must match exactly (poaCoversFacility).
 *  * Bound to this site: signed, not revoked, not past expires_at.
 *  * Customer-wide (no site and no metering point, owner decision 2026-12-19):
 *    also inside valid_from..last valid day today, and its archive bound
 *    (authorization document, no link/online archive pending).
 */
export function poaCountsForSigningLink(poa: Record<string, unknown>, target: { companyId: string; customerId: string; siteId: string },
  now: Date = new Date()): boolean {
  if (!ACCEPTED.has((text(poa.status) ?? '').toLowerCase()) || poa.revoked_at || !(text(poa.accepted_at) || text(poa.signed_at))) return false
  const expires = text(poa.expires_at)
  if (expires && !(Date.parse(expires) > now.getTime())) return false
  const coverage = poaCoversFacility(poa, target)
  if (!coverage.ok) return false
  if (coverage.coverage === 'site') return true
  return Boolean(text(poa.valid_from) && (text(poa.valid_to) || text(poa.valid_until)) && powerOfAttorneyIsWithinValidity(poa, now)
    && text(poa.document_id) && hasPoaSigningLinkArchive(poa) && hasOnlineSignaturePoaArchive(poa)
    && record(poa.metadata).poa_signing_link_archive_pending !== true && record(poa.metadata).online_signature_archive_pending !== true)
}

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

const ERRORS: Record<string, string> = {
  poa_signing_link_contract_scope_invalid: 'Avtalet hittades inte för kunden i valt bolag.',
  poa_signing_link_contract_not_signed: 'Avtalet är inte signerat. Fullmaktslänken används bara när avtalet redan är signerat.',
  poa_signing_link_valid_poa_exists: 'Kunden har redan en giltig fullmakt för anläggningen.',
  poa_signing_link_site_missing: 'Avtalet saknar en anläggning hos kunden. Koppla anläggningen först.',
  poa_signing_link_site_ambiguous: 'Avtalet pekar på två olika anläggningar. Rätta avtalet först.',
  poa_signing_link_legal_document_missing: 'Avtalets villkorspaket saknar en publicerad fullmaktstext.',
  poa_signing_link_legal_document_format_unsupported: 'Avtalets fullmaktstext har ett äldre format som inte kan användas för länken.',
  poa_signing_link_legal_document_invalid: 'Avtalets fullmaktstext kunde inte verifieras.',
  poa_signing_link_holder_identity_missing: 'Bolagets juridiska namn eller organisationsnummer saknas.',
  poa_signing_link_customer_identity_missing: 'Kundens namn eller person-/organisationsnummer saknas.',
  poa_signing_link_signer_identity_required: 'Kundens namn eller personnummer saknas.',
  poa_signing_link_representative_required: 'Företagskunden signerar genom en behörig företrädare. Ange namn, roll och e-post.',
  poa_signing_link_representative_not_applicable: 'Konsumenter och enskilda firmor signerar själva. Ange ingen företrädare.',
  poa_signing_link_representative_identity_invalid: 'Företrädarens personnummer är inte giltigt.',
  poa_signing_link_recipient_must_be_representative: 'Länken skickas direkt till företrädaren.',
  poa_signing_link_recipient_invalid: 'Mottagarens e-postadress saknas eller är ogiltig.',
  poa_signing_link_tenant_not_operational: 'Bolaget är inte aktivt.',
  poa_signing_link_not_pending: 'Länken är inte längre aktiv.',
  poa_signing_link_scope_invalid: 'Länken hittades inte i valt bolag.',
  poa_signing_link_revoke_reason_required: 'Ange ett skäl.',
}

/** A staff-safe message for a database refusal; unknown errors stay generic. */
export function poaSigningLinkErrorMessage(code: string): string {
  return ERRORS[code] ?? poaValidityErrorMessage(code) ?? 'Fullmaktslänken kunde inte hanteras. Läs om kundkortet och försök igen.'
}

/** The confirmation mail's attachment note, naming what the signed fullmakt
 * covers (AVT-026/AVT-067). It fills {{agreement_pdf_note}}, so a company's
 * saved template shows the purposes without its text being changed. */
export function poaConfirmationPurposeNote(poa: Record<string, unknown> | null | undefined): string {
  const purposes = poaPurposeSentence(storedPoaScopes(poa))
  return purposes ? `Din fullmakt bifogas som PDF. ${purposes}` : 'Din fullmakt bifogas som PDF.'
}
