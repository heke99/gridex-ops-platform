const verifiedCertificateErrorCodes = new Set([
  'CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'CERT_REVOKED', 'CERT_SIGNATURE_FAILURE',
  'DEPTH_ZERO_SELF_SIGNED_CERT', 'ERR_TLS_CERT_ALTNAME_INVALID', 'INVALID_CA', 'INVALID_PURPOSE',
  'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
])

export class SmtpCertificateRejectedBeforeSmtpError extends Error {
  readonly code = 'ediel_smtp_certificate_rejected'

  private constructor(readonly tlsCode: string, cause: Error) {
    super('Meddelandet är osänt. Driftansvarig behöver åtgärda SMTP-certifikatet.', {cause})
    this.name = 'SmtpCertificateRejectedBeforeSmtpError'
  }

  static fromTlsHandshake(error: Error): Error {
    const tlsCode = (error as NodeJS.ErrnoException).code
    return tlsCode && verifiedCertificateErrorCodes.has(tlsCode)
      ? new SmtpCertificateRejectedBeforeSmtpError(tlsCode, error)
      : error
  }
}

/**
 * The file certainly never left us: no SMTP byte was sent. `before_implicit_tls` is a refused, unresolved or
 * broken connection to the server. `before_provider_call` is a local fault before the connection was tried.
 */
export class SmtpUnsentError extends Error {
  readonly code = 'ediel_smtp_unsent'
  constructor(readonly phase: 'before_implicit_tls' | 'before_provider_call', cause: unknown) {
    const detail = cause instanceof Error ? cause.message || (cause as NodeJS.ErrnoException).code : null
    super(detail || 'ediel_smtp_unsent', { cause })
    this.name = 'SmtpUnsentError'
  }
}

// Codes about the size, the parameters or the command order concern the letter, not the sender.
const letterCodes = new Set([452, 500, 501, 502, 503, 504, 552, 555])

/**
 * The server refused the whole mailbox before it was given a recipient or any content: the greeting, the login (535) or
 * the sender. No message has left us. gridex_ediel_transport.is_mailbox_refusal_v1 applies the same rule to the journal.
 */
export function isMailboxRefusal(evidence: { smtpCode: number | null; error: { command?: unknown; responseCode?: unknown; response?: unknown } }): boolean {
  const { command, responseCode, response } = evidence.error
  if (typeof responseCode !== 'number' || responseCode < 400 || responseCode > 599 || evidence.smtpCode !== responseCode
    || typeof response !== 'string' || response.slice(0, 3) !== String(responseCode) || typeof command !== 'string') return false
  return /^(?:CONN|EHLO|HELO|LHLO|STARTTLS|AUTH(?: [A-Z0-9-]+)?)$/.test(command) || (command === 'MAIL FROM' && !letterCodes.has(responseCode))
}

/** The settings of the mailbox are missing or wrong, so no connection was tried. */
export class SmtpConfigurationError extends Error {
  readonly code = 'ediel_smtp_configuration_invalid'
  constructor(message: string) {
    super(message)
    this.name = 'SmtpConfigurationError'
  }
}

/** The mail library resolves the host name and opens the connection before it speaks SMTP. */
export function isSmtpConnectFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { code, command, syscall, responseCode } = error as Record<string, unknown>
  return !responseCode && (syscall === 'connect' || (code === 'EDNS' && command === 'CONN'))
}

// Plain database messages can contain row values. Keep a closed code category
// and the original cause; observation must not undo SMTP uncertainty.
function smtpUncertainCauseMessage(cause: unknown): string {
  try {
    if (cause instanceof SmtpCertificateRejectedBeforeSmtpError) return 'ediel_smtp_certificate_observation_unconfirmed'
    if (cause instanceof Error) {
      const message: unknown = cause.message
      return typeof message === 'string' ? message : 'ediel_smtp_uncertain_cause:unknown'
    }
    if (cause && typeof cause === 'object') {
      const descriptor = Object.getOwnPropertyDescriptor(cause, 'code')
      const code: unknown = descriptor && 'value' in descriptor ? descriptor.value : null
      const known = ['23505', '23503', '23514', '23P01', '42501', '42P01', '42703', 'P0001', 'P0002', 'PGRST116', 'PGRST202', 'PGRST204']
      const category = `ediel_smtp_uncertain_cause:${typeof code === 'string' && known.includes(code) ? code : 'unknown'}`
      if (code !== 'P0001') return category
      // Literal RAISE tags from ediel_project_accepted_source_state_v1 only.
      // A token-shaped row value is still private and must not be copied.
      const guards = [
        'ediel_source_projection_scope_required',
        'ediel_source_projection_original_changed',
        'ediel_source_projection_accepted_receipt_required',
        'ediel_source_projection_frozen_clock_required',
        'ediel_source_projection_accepted_lane_required',
        'ediel_source_projection_accepted_binding_required',
        'ediel_source_projection_frozen_technical_plan_required',
        'ediel_source_projection_technical_plan_invalid',
        'ediel_source_projection_frozen_expectation_required',
        'ediel_source_projection_expectation_clock_changed',
        'ediel_source_projection_frozen_z02_deadline_required',
        'ediel_source_projection_owned_outbound_request_required',
        'ediel_source_projection_owned_data_request_required',
        'ediel_source_projection_info_request_not_unique',
        'ediel_source_projection_owned_info_request_required',
      ]
      try {
        const messageDescriptor = Object.getOwnPropertyDescriptor(cause, 'message')
        const raised: unknown = messageDescriptor && 'value' in messageDescriptor ? messageDescriptor.value : null
        return typeof raised === 'string' && guards.includes(raised) ? `${category}:${raised}` : category
      } catch {
        return category
      }
    }
    return String(cause)
  } catch {
    return 'ediel_smtp_uncertain_cause:unknown'
  }
}

export class SmtpDeliveryUncertainError extends Error {
  readonly code = 'ediel_delivery_uncertain'
  /** The journal did not answer when the attempt asked to start, so SMTP was never called. Only the journal may clear it. */
  smtpNeverCalled = false
  constructor(cause: unknown, readonly smtpMessageId: string | null = null) {
    super(smtpUncertainCauseMessage(cause), { cause })
    this.name = 'SmtpDeliveryUncertainError'
  }
}

export function isSmtpDeliveryUncertain(error: unknown): boolean {
  if (error instanceof SmtpDeliveryUncertainError) return true
  if (error instanceof SmtpUnsentError) return false
  if (!error || typeof error !== 'object') return false
  const smtp = error as { code?: unknown; command?: unknown; responseCode?: unknown; syscall?: unknown }
  // SMTP's explicit negative response is different from losing the response.
  if (typeof smtp.responseCode === 'number' && smtp.responseCode >= 400 && smtp.responseCode < 600) return false
  if (smtp.syscall === 'connect') return false
  // Nodemailer labels socket closure/timeouts CONN even while awaiting DATA's
  // final response. It exposes no reliable transaction phase on these errors;
  // reconciliation is required, without claiming that submission succeeded.
  return ['ECONNECTION', 'ESOCKET', 'ETIMEDOUT'].includes(String(smtp.code)) &&
    ['CONN', 'DATA'].includes(String(smtp.command))
}
