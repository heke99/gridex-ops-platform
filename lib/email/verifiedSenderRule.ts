// Owner decision 2026-12-20 ("Alla kundmejl"): every e-mail to a customer is sent only from the
// tenant company's own verified domain and sender address, never from the platform sender
// ("<Bolag> via Gridex OPS"). This module holds the rule's vocabulary without any database or
// provider dependency, so the sender resolution, the send pipeline and the outbox worker share
// one definition and a test can import it without mocking the e-mail stack.

/**
 * Who receives the e-mail. `customer` is the default everywhere: a caller that forgets to state
 * the audience is treated as customer mail and fails closed. Only staff and internal callers
 * (the sender test mail to staff, the company's own admin copy of an event mail) pass `internal`
 * explicitly; they may still use the platform sender.
 */
export type EmailAudience = 'customer' | 'internal'

/** The held reason, the error code and the sender mode of a customer mail without a verified sender. */
export const VERIFIED_SENDER_REQUIRED = 'verified_sender_required' as const

/** A held mail older than the release cut-off: not sent automatically, listed for staff instead. */
export const VERIFIED_SENDER_REQUIRED_EXPIRED = 'verified_sender_required_expired' as const

/** Thrown when a customer mail cannot get a sender: nothing has been queued or held by the thrower. */
export const VERIFIED_SENDER_REQUIRED_MESSAGE =
  'Kundmejl skickas bara från bolagets verifierade domän och avsändaradress. Verifiera avsändardomänen innan kundmejl kan skickas.'

/** Stored on a held mail: it waits and is sent when the domain is verified. */
export const VERIFIED_SENDER_HELD_MESSAGE =
  'Kundmejl skickas bara från bolagets verifierade domän och avsändaradress. Mejlet väntar och skickas när avsändardomänen är verifierad.'

/** Thrown by the sender resolution and the outbox sender check; sendCompanyEmail turns it into a held result. */
export class VerifiedSenderRequiredError extends Error {
  readonly code = VERIFIED_SENDER_REQUIRED

  constructor(public readonly companyId: string, message: string = VERIFIED_SENDER_REQUIRED_MESSAGE) {
    super(message)
    this.name = 'VerifiedSenderRequiredError'
  }
}

export function isVerifiedSenderRequiredError(error: unknown): error is VerifiedSenderRequiredError {
  return error instanceof VerifiedSenderRequiredError ||
    Boolean(error && typeof error === 'object' && (error as { code?: unknown }).code === VERIFIED_SENDER_REQUIRED)
}

/** Only an explicit `internal` is internal; anything else, a missing value included, is customer mail. */
export function normalizeEmailAudience(value: unknown): EmailAudience {
  return value === 'internal' ? 'internal' : 'customer'
}

/** Operational alarms to staff. Only gridex_queue_ops_alarm_mail_v1 queues them, and it takes staff addresses only. */
const OPS_ALARM_EMAIL_TYPE = 'ops.alarm'

/**
 * The audience of a queued outbox row (branding_snapshot.email_audience). Rows written before the
 * rule, or by a database function, carry no marker and are customer mail, except the staff alarm.
 */
export function outboxRowAudience(brandingSnapshot: unknown, emailType?: string | null): EmailAudience {
  const marker = brandingSnapshot && typeof brandingSnapshot === 'object' && !Array.isArray(brandingSnapshot)
    ? (brandingSnapshot as Record<string, unknown>).email_audience : undefined
  if (marker == null && emailType === OPS_ALARM_EMAIL_TYPE) return 'internal'
  return normalizeEmailAudience(marker)
}

/** True for an outbox blocked_reason that marks a held customer mail (still waiting or past the cut-off). */
export function isVerifiedSenderHoldReason(reason: unknown): boolean {
  return reason === VERIFIED_SENDER_REQUIRED || reason === VERIFIED_SENDER_REQUIRED_EXPIRED
}
