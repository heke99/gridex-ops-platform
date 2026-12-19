import { createHmac } from 'node:crypto'

// 6B short term (fullmakt/signering): evidence helpers shared by signing, POA links and
// identity confirmation. The evidence secret is mandatory and never replaced by the
// service role key. Per the plan the raw IP is kept as evidence for the contract as for
// the POA, and the contract's identity snapshot holds the personal number; pages show
// only the masked number (with "Stämmer inte").

export const SIGNATURE_EVIDENCE_SECRET_KEY = 'SIGNATURE_EVIDENCE_SECRET'
const MIN_SECRET_LENGTH = 32

export class SignatureEvidenceSecretMissingError extends Error {
  readonly code = 'signature_evidence_secret_missing'
  constructor() {
    super('signature_evidence_secret_missing')
    this.name = 'SignatureEvidenceSecretMissingError'
  }
}

function configuredSecret(): string | null {
  const value = process.env[SIGNATURE_EVIDENCE_SECRET_KEY]?.trim()
  return value && value.length >= MIN_SECRET_LENGTH ? value : null
}

/** Presence-only diagnostic for readiness views and logs: never the value or its length. */
export function signatureEvidenceSecretDiagnostic(): { key: typeof SIGNATURE_EVIDENCE_SECRET_KEY; configured: boolean } {
  return { key: SIGNATURE_EVIDENCE_SECRET_KEY, configured: configuredSecret() !== null }
}

/** HMAC-SHA256 of the client IP. Same output as the earlier helper when the secret is set; fails closed without it. */
export function evidenceIpHashStrict(ipAddress: string | null | undefined): string | null {
  const ip = ipAddress?.trim()
  if (!ip) return null
  const secret = configuredSecret()
  if (!secret) throw new SignatureEvidenceSecretMissingError()
  return createHmac('sha256', secret).update(ip, 'utf8').digest('hex')
}

/** "YYYYMMDD-****" (12 digits) or "YYMMDD-****" (10 digits); null when the value is not a personal number. */
export function maskPersonalNumber(value: string | null | undefined): string | null {
  const digits = typeof value === 'string' ? value.replace(/[\s-]/g, '') : ''
  if (!/^\d+$/.test(digits)) return null
  if (digits.length === 12) return `${digits.slice(0, 8)}-****`
  if (digits.length === 10) return `${digits.slice(0, 6)}-****`
  return null
}

