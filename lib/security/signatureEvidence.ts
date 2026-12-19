import { createHmac } from 'node:crypto'

// 6B short term (fullmakt/signering): evidence helpers shared by signing, POA links and
// identity confirmation. The evidence secret is mandatory and never replaced by the
// service role key; the raw client IP is only ever turned into an HMAC; identity
// snapshots and signing pages carry a masked personal number only.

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

const FULL_NUMBER_KEYS = ['personal_number', 'identity_number', 'personnummer', 'national_id'] as const

/** A copy of an identity snapshot without full personal numbers, nested objects included. */
export function identitySnapshotWithoutPersonalNumber<T extends Record<string, unknown>>(snapshot: T): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  let masked: string | null = null
  for (const [key, value] of Object.entries(snapshot)) {
    if ((FULL_NUMBER_KEYS as readonly string[]).includes(key)) {
      masked ??= maskPersonalNumber(typeof value === 'string' ? value : null)
      continue
    }
    out[key] = value && typeof value === 'object' && !Array.isArray(value)
      ? identitySnapshotWithoutPersonalNumber(value as Record<string, unknown>)
      : value
  }
  if (masked && typeof out.personal_number_masked !== 'string') out.personal_number_masked = masked
  return out
}
