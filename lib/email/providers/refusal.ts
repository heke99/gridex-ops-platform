/** Leverantören har svarat nej innan mejlet togs emot. Då är det säkert inte skickat. */
export type MailRefusal = 'mail_sender_not_approved' | 'mail_provider_key_rejected' | 'mail_content_rejected'

export class EmailProviderRefusedError extends Error {
  constructor(message: string, readonly reason: MailRefusal) {
    super(message)
    this.name = 'EmailProviderSafeError'
  }
}

// Resends dokumenterade fel där anropet avvisas: https://resend.com/docs/api-reference/errors
const KEY = new Set(['missing_api_key', 'restricted_api_key', 'invalid_api_key', 'invalid_access'])
const CONTENT = new Set(['validation_error', 'missing_required_field', 'invalid_parameter', 'invalid_attachment', 'invalid_region', 'invalid_from_address'])

/**
 * Kräver både ett avvisande svar och ett känt felnamn. Tidsgräns, avbrott, 409 (samma nyckel används redan),
 * 429 och 5xx är inte säkra nej härifrån, och inte heller ett svar som inte kom från leverantörens API.
 */
export function mailRefusal(error: unknown): MailRefusal | null {
  if (!error || typeof error !== 'object') return null
  const { name, statusCode, message } = error as { name?: unknown; statusCode?: unknown; message?: unknown }
  if (typeof name !== 'string' || ![400, 401, 403, 422].includes(statusCode as number)) return null
  if (KEY.has(name)) return 'mail_provider_key_rejected'
  if (!CONTENT.has(name)) return null
  if (statusCode === 401 || (typeof message === 'string' && /\bapi key\b/i.test(message))) return 'mail_provider_key_rejected'
  // 403 med valideringsfel är en domän som inte är godkänd, eller ett konto som bara får skicka till sig självt.
  return statusCode === 403 || name === 'invalid_from_address' ? 'mail_sender_not_approved' : 'mail_content_rejected'
}
