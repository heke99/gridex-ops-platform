// Manual verification of a fullmakt that awaits verification (a website claim
// stored as pending_verification). The capture records why it is pending in
// metadata.poa_verification.reasons; the customer card shows them, and a
// signer who is not (or cannot be shown to be) the customer may only be
// verified with an explicit, reasoned admin decision that goes to the audit log.

type Row = Record<string, unknown>

const REASON_LABELS: Record<string, string> = {
  signature_not_verified: 'Signaturen är inte verifierad av OPS. Kontrollera signeringsunderlaget.',
  signer_identity_invalid: 'Undertecknarens personnummer är ogiltigt.',
  customer_identity_unverified: 'Kundens person- eller organisationsnummer saknas eller är ogiltigt.',
  signer_identity_mismatch: 'Undertecknaren är inte kunden.',
  signer_authority_unverified: 'Kontrollera att undertecknaren har rätt att skriva under för företaget. Bolaget ansvarar för kontrollen.',
}

/** Reasons that show the signer is not, or cannot be shown to be, the customer
 * (also when the customer's own identity cannot be read to compare with). The
 * database trigger gridex_power_of_attorney_verified_before_signed_v1 uses the
 * same list. */
export const POA_VERIFICATION_OVERRIDE_REASONS: readonly string[] = ['signer_identity_mismatch', 'signer_identity_invalid', 'customer_identity_unverified']
const OVERRIDE_REASONS = new Set(POA_VERIFICATION_OVERRIDE_REASONS)

/** Statuses that make a fullmakt usable (Z03 and other fullmakt-gated steps). */
const UNLOCKING_STATUSES = new Set(['signed', 'accepted', 'active', 'completed'])

/** Statuses a fullmakt awaiting verification may move to outside the verification. */
const PENDING_EXIT_STATUSES = new Set(['revoked', 'expired', 'rejected'])

const VERIFICATION_REQUIRED_MESSAGE = 'Fullmakten väntar på verifiering. Verifiera den med "Verifiera" på fullmaktsdokumentet, där skälen visas och ett motiverat beslut kan krävas.'

/**
 * The same rules as the trigger gridex_power_of_attorney_verified_before_signed_v1,
 * for every path except the verification RPC (gridex_verify_power_of_attorney_v1):
 * a fullmakt awaiting verification leaves that status only to revoked, expired
 * or rejected, and a fullmakt whose website claim is not verified
 * (metadata.poa_verification.status set and not 'verified') never gets an
 * unlocking status, whatever its current status.
 */
export function assertPoaStatusChangeAllowed(current: Row | null | undefined, requestedStatus: string | null | undefined): void {
  const status = String(current?.status ?? '')
  const requested = String(requestedStatus ?? '')
  if (!current || requested === status) return
  if (status === 'pending_verification' && !PENDING_EXIT_STATUSES.has(requested)) {
    throw new Error(VERIFICATION_REQUIRED_MESSAGE)
  }
  const verificationStatus = record(record(current.metadata).poa_verification).status
  if (UNLOCKING_STATUSES.has(requested) && typeof verificationStatus === 'string' && verificationStatus !== 'verified') {
    throw new Error(VERIFICATION_REQUIRED_MESSAGE)
  }
}

export const POA_VERIFICATION_OVERRIDE_MIN_LENGTH = 20

export type PoaVerificationReview = {
  pending: boolean
  reasons: string[]
  labels: string[]
  requiresOverride: boolean
}

function record(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {}
}

export function reviewPoaVerification(poa: Row | null | undefined): PoaVerificationReview {
  const pending = String(poa?.status ?? '') === 'pending_verification'
  const stored = record(record(poa?.metadata).poa_verification).reasons
  const reasons = pending && Array.isArray(stored) ? stored.map(String) : []
  return {
    pending,
    reasons,
    labels: reasons.map((reason) => REASON_LABELS[reason] ?? reason),
    requiresOverride: reasons.some((reason) => OVERRIDE_REASONS.has(reason)),
  }
}

/**
 * The verification decision for the "Verifiera" action. Returns the trimmed
 * override reason when one is required, otherwise null. Throws when a signer
 * mismatch is verified without a reasoned decision.
 */
export function requirePoaVerificationDecision(review: PoaVerificationReview, overrideReason: string | null | undefined): string | null {
  if (!review.requiresOverride) return null
  const reason = overrideReason?.trim() ?? ''
  if (reason.length < POA_VERIFICATION_OVERRIDE_MIN_LENGTH) {
    throw new Error(`Undertecknaren kan inte visas vara kunden. Ange ett motiverat beslut (minst ${POA_VERIFICATION_OVERRIDE_MIN_LENGTH} tecken) för att verifiera fullmakten ändå.`)
  }
  return reason
}
