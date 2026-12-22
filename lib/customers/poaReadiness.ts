// lib/customers/poaReadiness.ts
//
// Shared power-of-attorney (fullmakt) readiness semantics. There are three
// distinct concepts that the rest of the platform MUST NOT conflate:
//
//   * hasLegalPoaAcceptance   - the customer legally accepted a fullmakt
//                               (consent recorded with legal text + acceptance).
//   * hasPoaSnapshot          - a locked legal/POA snapshot or stored document
//                               exists, so a readable PDF can be produced.
//   * hasExternallySendablePoa - the POA is complete enough to send to a grid
//                               owner: customer identity + signer + method +
//                               evidence/snapshot/document. This is the only
//                               concept that may render "Fullmakt klar" for
//                               EXTERNAL network-owner communication.
//
// A legally accepted POA is NOT automatically externally sendable.

import { agreementPoaSource } from '@/lib/customers/agreementPoaSource'
import { lastDayAfterMonths, POA_VALIDITY_DEFAULT_MONTHS } from '@/lib/customers/poaValidity'

type PoaLike = Record<string, unknown>

export type SitePoaScope = 'facility_information_lookup' | 'supplier_switch'
export type SitePoaRowFact = {
  poaId: string
  evidenceComplete: boolean
  legallyAccepted: boolean
  lifecycle: PowerOfAttorneyLifecycleStatus
  usableNow: boolean | null
}
/** POA prerequisite only; this is never a route, sender or full action permit. */
export type SitePoaReadiness = {
  companyId: string | null
  customerId: string | null
  siteId: string | null
  meteringPointId: string | null
  actorId: string | null
  scope: SitePoaScope
  asOf: string
  parentCoverage: 'complete' | 'partial' | 'unknown'
  kind: 'ready' | 'blocked' | 'unknown'
  usableNow: boolean | null
  evidenceComplete: boolean
  legallyAccepted: boolean
  powerOfAttorneyId: string | null
  explanation: string
  rows: SitePoaRowFact[]
}
export type CustomerCardPoaReadiness = {
  facility: SitePoaReadiness
  supplierSwitch: SitePoaReadiness
}

export function unknownSitePoaReadiness(input: {
  scope: SitePoaScope
  companyId?: string | null
  customerId?: string | null
  siteId?: string | null
  meteringPointId?: string | null
  asOf?: string
}): SitePoaReadiness {
  return {
    companyId: input.companyId ?? null, customerId: input.customerId ?? null,
    siteId: input.siteId ?? null, meteringPointId: input.meteringPointId ?? null,
    actorId: null, scope: input.scope, asOf: input.asOf ?? new Date().toISOString(),
    parentCoverage: 'unknown', kind: 'unknown', usableNow: null,
    evidenceComplete: false, legallyAccepted: false, powerOfAttorneyId: null, rows: [],
    explanation: 'Fullmakten för vald anläggning kan inte verifieras. Läs om kundkortet eller granska fullmaktsunderlaget.',
  }
}

function clean(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed ? trimmed : null
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

/** One source classification for readiness and external-mail proof gates. */
export function poaCaptureSource(poa: PoaLike | null | undefined): string {
  return (clean(poa?.source) ?? clean((poa?.evidence_payload as PoaLike | undefined)?.source) ?? '').toLowerCase()
}

function isNonEmptyObject(value: unknown): boolean {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).length > 0
}

const ACCEPTED_STATUSES = new Set(['signed', 'active', 'accepted', 'completed'])

function hasAcceptancePayload(value: unknown): boolean {
  // A system-issued document verifier identifies an archive/transaction. It
  // cannot create consent merely because the evidence object is nonempty.
  return isNonEmptyObject(value) && Object.keys(value as object).some((key) => key !== 'verification_reference')
}

export function poaStatusIsAccepted(poa: PoaLike | null | undefined): boolean {
  return ACCEPTED_STATUSES.has((clean(poa?.status) ?? '').toLowerCase())
}

// Legally accepted: an accepted status plus at least one piece of acceptance
// evidence (accepted_at/signed_at, a legal text version, or an evidence/
// snapshot payload). This proves the customer agreed, independent of whether
// the document is ready to be mailed externally.
export function hasLegalPoaAcceptance(poa: PoaLike | null | undefined): boolean {
  if (!poa) return false
  if (!poaStatusIsAccepted(poa)) return false
  return Boolean(
    clean(poa.accepted_at) ||
      clean(poa.signed_at) ||
      clean(poa.legal_text_version_id) ||
      hasAcceptancePayload(poa.evidence_payload) ||
      isNonEmptyObject(poa.fullmakt_snapshot),
  )
}

// A locked snapshot or stored document exists, so a fullmakt PDF can be
// generated or attached.
export function hasPoaSnapshot(poa: PoaLike | null | undefined): boolean {
  if (!poa) return false
  return Boolean(
    isNonEmptyObject(poa.fullmakt_snapshot) ||
      clean(poa.document_id) ||
      clean(poa.document_path) ||
      // A fullmakt in a signed agreement: its certificate can always be generated.
      agreementPoaSource(poa as Record<string, unknown>),
  )
}

function websiteApiPoaHasStructuredExternalCapture(poa: PoaLike | null | undefined): boolean {
  if (!['website_api', 'ops_online_signature'].includes(poaCaptureSource(poa))) return true

  const evidence = poa?.evidence_payload as PoaLike | undefined
  const metadata = poa?.metadata as PoaLike | undefined
  const evidenceCaptureType = clean(evidence?.capture_type)
  const metadataCaptureType = clean(metadata?.poa_capture_type)

  return (
    evidenceCaptureType === 'structured_complete' ||
    metadataCaptureType === 'structured_complete' ||
    evidence?.externally_sendable_at_capture === true ||
    metadata?.externally_sendable === true
  )
}

/** Readiness metadata only; the archive completion RPC also checks the exact
 * private storage object, original signature and tenant/customer/contract. */
export function hasOnlineSignaturePoaArchive(poa: PoaLike | null | undefined): boolean {
  if (!poa || poaCaptureSource(poa) !== 'ops_online_signature') return true
  const metadata = poa.metadata as PoaLike | undefined
  const archive = metadata?.document_archive as PoaLike | undefined
  const evidence = poa.evidence_payload as PoaLike | undefined
  const sha = clean(archive?.sha256)
  const expected = `companies/${poa.company_id}/customers/${poa.customer_id}/powers-of-attorney/${poa.id}/fullmakt-${sha}.pdf`
  return Boolean(clean(poa.document_id) && metadata?.online_signature_archive_pending === false
    && archive?.storage_bucket === 'customer-documents' && /^[a-f0-9]{64}$/.test(sha ?? '')
    && /^[a-f0-9]{64}$/.test(clean(archive?.evidence_sha256) ?? '')
    && archive?.path === expected && poa.document_path === expected
    && evidence?.capture_source === 'actual_signing_request'
    && clean(evidence?.signature_request_id) && clean(evidence?.signature_snapshot_sha256)
    && evidence?.ip_address_source === 'signer_reported' && clean(evidence?.ip_address)
    && clean(evidence?.verification_reference))
}

/** A fullmakt accepted through a separate signing link is not sendable until
 * its private PDF is archived and bound (gridex_complete_poa_signing_link_archive_v1). */
export function hasPoaSigningLinkArchive(poa: PoaLike | null | undefined): boolean {
  if (!poa || poaCaptureSource(poa) !== 'ops_poa_signing_link') return true
  const metadata = poa.metadata as PoaLike | undefined
  const archive = metadata?.document_archive as PoaLike | undefined
  const sha = clean(archive?.sha256)
  const expected = `companies/${poa.company_id}/customers/${poa.customer_id}/powers-of-attorney/${poa.id}/fullmakt-${sha}.pdf`
  return Boolean(clean(poa.document_id) && metadata?.poa_signing_link_archive_pending === false
    && archive?.storage_bucket === 'customer-documents' && /^[a-f0-9]{64}$/.test(sha ?? '')
    && /^[a-f0-9]{64}$/.test(clean(archive?.evidence_sha256) ?? '')
    && archive?.path === expected && poa.document_path === expected)
}

export function poaCustomerIdentity(
  poa: PoaLike | null | undefined,
  context?: { customerIdentity?: string | null },
): string | null {
  const identityFromPoa = clean(poa?.signer_identity_number) ?? clean((poa?.evidence_payload as PoaLike | undefined)?.signer_identity_number)
  if (identityFromPoa) return identityFromPoa

  // Customer identity fallback is intentionally limited to old/admin/migrated
  // complete POA rows. Website API rows must carry signerIdentityNumber on the
  // structured POA itself; legacy consent-only is never externally sendable.
  if (['website_api', 'ops_online_signature'].includes(poaCaptureSource(poa))) return null

  return clean(context?.customerIdentity)
}

// The POA is complete enough to send to a grid owner. Requires:
//   - legal acceptance,
//   - a known customer identity (person-/organisationsnummer),
//   - a signer name,
//   - a capture method,
//   - a snapshot or stored document (so a PDF exists or can be generated).
export function hasExternallySendablePoa(
  poa: PoaLike | null | undefined,
  context?: { customerIdentity?: string | null },
): boolean {
  if (!poa) return false
  if (!hasLegalPoaAcceptance(poa)) return false
  if (!websiteApiPoaHasStructuredExternalCapture(poa)) return false
  if (!poaCustomerIdentity(poa, context)) return false
  if (!clean(poa.signer_name)) return false
  if (!clean(poa.method)) return false
  if (!hasPoaSnapshot(poa)) return false
  if (!hasOnlineSignaturePoaArchive(poa) || !hasPoaSigningLinkArchive(poa)) return false
  return true
}

// ---------------------------------------------------------------------------
// Canonical POA lifecycle status
// ---------------------------------------------------------------------------
//
// The stored powers_of_attorney.status vocabulary grew organically
// (draft/sent/signed/active/accepted/completed/expired/revoked). UI and
// process code need ONE derived lifecycle answer instead of re-implementing
// this mapping. Derivation is fail-closed: an accepted status without any
// acceptance evidence is still "awaiting_signature".

export type PowerOfAttorneyLifecycleStatus =
  | 'missing'
  | 'awaiting_signature'
  | 'signed'
  | 'valid'
  | 'revoked'
  | 'expired'
  | 'replaced'

function toDateOrNull(value: unknown): Date | null {
  const cleaned = clean(value)
  if (!cleaned) return null
  const parsed = new Date(cleaned)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

// ---------------------------------------------------------------------------
// POA validity boundary (one rule for read and enforcement)
// ---------------------------------------------------------------------------
//
// Same conditions as the SQL use paths (gridex_manual_reply_poa_current_v1,
// gridex_read_supplier_switch_status_basis_v1) and the expiry sweep: a
// date-only valid_from/valid_to/valid_until is a Europe/Stockholm calendar day,
// valid_to/valid_until include that whole day, and expires_at is an exact
// instant. The earliest end wins. A present but unparseable end fails closed.

const STOCKHOLM_OFFSET = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Stockholm', timeZoneName: 'shortOffset' })
const STOCKHOLM_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' })
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/
const FAIL_CLOSED_END = new Date(0)

function stockholmOffsetMs(instant: number): number {
  const name = STOCKHOLM_OFFSET.formatToParts(new Date(instant)).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT+1'
  const match = /GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(name)
  if (!match || !match[1]) return 0
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0)
  return (match[1] === '-' ? -1 : 1) * minutes * 60_000
}

/** The instant a Europe/Stockholm calendar day starts; null for a non-date. */
export function stockholmDayStart(ymd: string, addDays = 0): Date | null {
  const parts = DATE_ONLY.exec(ymd)
  if (!parts) return null
  const utcMidnight = Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]) + addDays)
  if (!Number.isFinite(utcMidnight)) return null
  if (addDays === 0 && new Date(utcMidnight).toISOString().slice(0, 10) !== ymd) return null
  // The offset that applies AT local midnight (DST switches at 02:00/03:00).
  let instant = utcMidnight - stockholmOffsetMs(utcMidnight)
  instant = utcMidnight - stockholmOffsetMs(instant)
  return new Date(instant)
}

/** Today's Europe/Stockholm calendar date (YYYY-MM-DD). */
export function stockholmToday(now: Date = new Date()): string {
  return STOCKHOLM_DATE.format(now)
}

/** Months a fullmakt accepted without an end date stays valid (owner decision D5). */
export const POA_DEFAULT_VALIDITY_MONTHS = POA_VALIDITY_DEFAULT_MONTHS

/**
 * Last valid day (inclusive, YYYY-MM-DD) of a fullmakt accepted without an end
 * date: the day before the same Europe/Stockholm calendar date 12 months after
 * the acceptance (2027-01-15 -> 2028-01-14; 2028-02-29 -> 2029-02-27). The
 * same rule as an explicit 12-month validity choice (lastDayAfterMonths) and
 * the database trigger gridex_power_of_attorney_default_validity_v1
 * (20261224310000). Rows that got the earlier same-date rule keep their stored
 * end and validity_default marker.
 */
export function defaultPowerOfAttorneyLastValidDay(acceptedAt: unknown): string | null {
  const accepted = toDateOrNull(acceptedAt)
  if (!accepted) return null
  const acceptedOn = stockholmToday(accepted)
  if (!DATE_ONLY.test(acceptedOn)) return null
  return lastDayAfterMonths(acceptedOn, POA_DEFAULT_VALIDITY_MONTHS)
}

/** Exclusive end of an inclusive date-only day, or an exact timestamp. */
export function inclusiveValidityEnd(value: unknown): Date | null {
  const cleaned = clean(value)
  if (!cleaned) return null
  if (DATE_ONLY.test(cleaned)) return stockholmDayStart(cleaned) ? stockholmDayStart(cleaned, 1) : FAIL_CLOSED_END
  return toDateOrNull(cleaned) ?? FAIL_CLOSED_END
}

function validityStart(value: unknown): Date | null {
  const cleaned = clean(value)
  if (!cleaned) return null
  if (DATE_ONLY.test(cleaned)) return stockholmDayStart(cleaned) ?? new Date(8.64e15)
  return toDateOrNull(cleaned) ?? new Date(8.64e15)
}

/** The instant the POA stops being valid: earliest of valid_to, valid_until and expires_at. */
export function powerOfAttorneyValidityEnd(poa: PoaLike | null | undefined): Date | null {
  if (!poa) return null
  const ends = [inclusiveValidityEnd(poa.valid_to), inclusiveValidityEnd(poa.valid_until), inclusiveValidityEnd(poa.expires_at)]
    .filter((end): end is Date => end !== null)
  return ends.length ? new Date(Math.min(...ends.map((end) => end.getTime()))) : null
}

export function powerOfAttorneyValidityHasEnded(poa: PoaLike | null | undefined, now: Date = new Date()): boolean {
  const end = powerOfAttorneyValidityEnd(poa)
  return end !== null && end.getTime() <= now.getTime()
}

/** Inside valid_from..end at `now`. Status, revocation and scope are separate gates. */
export function powerOfAttorneyIsWithinValidity(poa: PoaLike | null | undefined, now: Date = new Date()): boolean {
  if (!poa) return false
  const start = validityStart(poa.valid_from)
  if (start && start.getTime() > now.getTime()) return false
  return !powerOfAttorneyValidityHasEnded(poa, now)
}

// Stored statuses the sweep (or this rule) may move to 'expired'. Explicit
// terminal statuses such as revoked/replaced/superseded are never relabelled.
const EXPIRABLE_STATUSES = new Set(['draft', 'sent', 'signed', 'active', 'accepted', 'completed'])

/**
 * Status to show for a stored POA row at `now`: 'expired' as soon as the
 * validity boundary has passed, before the background sweep stores it.
 */
export function effectivePowerOfAttorneyStatus(poa: PoaLike | null | undefined, now: Date = new Date()): string | null {
  const stored = clean(poa?.status)
  if (!poa || !stored) return stored
  if (!EXPIRABLE_STATUSES.has(stored.toLowerCase())) return stored
  if (clean(poa.revoked_at) || clean(poa.replaced_by_id)) return stored
  return powerOfAttorneyValidityHasEnded(poa, now) ? 'expired' : stored
}

export function derivePowerOfAttorneyLifecycleStatus(
  poa: PoaLike | null | undefined,
  options?: { now?: Date },
): PowerOfAttorneyLifecycleStatus {
  if (!poa) return 'missing'
  const now = options?.now ?? new Date()
  const status = (clean(poa.status) ?? '').toLowerCase()

  if (status === 'revoked' || status === 'annulled' || clean(poa.revoked_at)) return 'revoked'
  if (status === 'replaced' || status === 'superseded' || clean(poa.replaced_by_id)) return 'replaced'

  if (status === 'expired' || powerOfAttorneyValidityHasEnded(poa, now)) return 'expired'

  if (poaStatusIsAccepted(poa)) {
    // Accepted status without acceptance evidence is not provable — treat as
    // still awaiting a verifiable signature.
    if (!hasLegalPoaAcceptance(poa)) return 'awaiting_signature'
    if (!powerOfAttorneyIsWithinValidity(poa, now)) return 'signed'
    return 'valid'
  }

  return 'awaiting_signature'
}

export type EndedPowerOfAttorneyState = 'rejected' | 'revoked' | 'replaced' | 'expired'

const ENDED_POWER_OF_ATTORNEY_LIFECYCLES: ReadonlySet<PowerOfAttorneyLifecycleStatus> = new Set([
  'revoked',
  'replaced',
  'expired',
])

/**
 * Why a fullmakt has ended, or null while it has not. A rejected fullmakt, or
 * one whose derived lifecycle is revoked, replaced or expired (including a
 * passed validity end) has ended for good: it is never put back into force and
 * a new fullmakt is required. Every write path uses this one rule.
 */
export function powerOfAttorneyEndedState(
  poa: PoaLike | null | undefined,
  options?: { now?: Date },
): EndedPowerOfAttorneyState | null {
  if (!poa) return null
  if ((clean(poa.status) ?? '').toLowerCase() === 'rejected') return 'rejected'
  const lifecycle = derivePowerOfAttorneyLifecycleStatus(poa, options)
  return ENDED_POWER_OF_ATTORNEY_LIFECYCLES.has(lifecycle)
    ? (lifecycle as EndedPowerOfAttorneyState)
    : null
}

/** True once a fullmakt has ended (see powerOfAttorneyEndedState). */
export function powerOfAttorneyHasEnded(
  poa: PoaLike | null | undefined,
  options?: { now?: Date },
): boolean {
  return powerOfAttorneyEndedState(poa, options) !== null
}

// Human-readable Swedish list of what is missing for external sendability.
export function poaMissingExternalFields(
  poa: PoaLike | null | undefined,
  context?: { customerIdentity?: string | null },
): string[] {
  const missing: string[] = []
  if (!hasLegalPoaAcceptance(poa)) missing.push('Juridiskt godkännande av fullmakt')
  if (!websiteApiPoaHasStructuredExternalCapture(poa)) missing.push('Komplett strukturerad website-fullmakt')
  if (!poaCustomerIdentity(poa, context)) missing.push('Person-/organisationsnummer')
  if (!clean(poa?.signer_name)) missing.push('Undertecknarens namn')
  if (!clean(poa?.method)) missing.push('Signeringsmetod')
  if (!hasPoaSnapshot(poa)) missing.push('Fullmaktsunderlag/dokument')
  if (!hasOnlineSignaturePoaArchive(poa) || !hasPoaSigningLinkArchive(poa)) missing.push('Verifierat privat fullmaktsarkiv med originalbevis')
  return missing
}
