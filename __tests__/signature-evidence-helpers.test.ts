// 6B short term: SIGNATURE_EVIDENCE_SECRET is mandatory (no fallback to the service
// role key), the raw IP is never kept (HMAC only), the identity snapshot holds no full
// personal number, and signing pages show a masked number. Diagnostics report presence
// only, never the value.
import { createHmac } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  SignatureEvidenceSecretMissingError,
  evidenceIpHashStrict,
  identitySnapshotWithoutPersonalNumber,
  maskPersonalNumber,
  signatureEvidenceSecretDiagnostic,
} from '@/lib/security/signatureEvidence'

const SECRET = 'synthetic-signature-evidence-secret-0123456789abcdef'

afterEach(() => { vi.unstubAllEnvs() })

describe('signature evidence secret', () => {
  it('hashes the IP with the evidence secret exactly like the existing HMAC', () => {
    vi.stubEnv('SIGNATURE_EVIDENCE_SECRET', SECRET)
    const expected = createHmac('sha256', SECRET).update('192.0.2.10', 'utf8').digest('hex')
    expect(evidenceIpHashStrict(' 192.0.2.10 ')).toBe(expected)
    expect(evidenceIpHashStrict('')).toBeNull()
    expect(evidenceIpHashStrict(null)).toBeNull()
  })

  it('fails closed without the secret and never falls back to the service role key', () => {
    vi.stubEnv('SIGNATURE_EVIDENCE_SECRET', '')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key-must-not-be-used-for-evidence')
    expect(() => evidenceIpHashStrict('192.0.2.10')).toThrow(SignatureEvidenceSecretMissingError)
    expect(() => evidenceIpHashStrict('192.0.2.10')).toThrow('signature_evidence_secret_missing')
  })

  it('refuses a secret that is too short to be a real key', () => {
    vi.stubEnv('SIGNATURE_EVIDENCE_SECRET', 'short')
    expect(() => evidenceIpHashStrict('192.0.2.10')).toThrow('signature_evidence_secret_missing')
  })

  it('reports presence only, never the value', () => {
    vi.stubEnv('SIGNATURE_EVIDENCE_SECRET', SECRET)
    const present = signatureEvidenceSecretDiagnostic()
    expect(present).toEqual({ key: 'SIGNATURE_EVIDENCE_SECRET', configured: true })
    expect(JSON.stringify(present)).not.toContain(SECRET)
    vi.stubEnv('SIGNATURE_EVIDENCE_SECRET', '   ')
    expect(signatureEvidenceSecretDiagnostic()).toEqual({ key: 'SIGNATURE_EVIDENCE_SECRET', configured: false })
  })

  it('a hash made for one value never matches another (no raw IP needed to compare)', () => {
    vi.stubEnv('SIGNATURE_EVIDENCE_SECRET', SECRET)
    expect(evidenceIpHashStrict('192.0.2.10')).not.toBe(evidenceIpHashStrict('192.0.2.11'))
    expect(evidenceIpHashStrict('192.0.2.10')).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('personal number on evidence and pages', () => {
  it.each([
    ['19800101-1234', '19800101-****'],
    ['198001011234', '19800101-****'],
    ['800101-1234', '800101-****'],
    ['8001011234', '800101-****'],
    [' 19800101 1234 ', '19800101-****'],
  ])('masks %s as %s', (input, expected) => {
    expect(maskPersonalNumber(input)).toBe(expected)
  })

  it.each([null, '', 'abc', '12345', '1980010112345'])('gives no value for %s', (input) => {
    expect(maskPersonalNumber(input)).toBeNull()
  })

  it('removes full personal and identity numbers from the identity snapshot and keeps the masked one', () => {
    const snapshot = { full_name: 'Test Testsson', personal_number: '19800101-1234', identity_number: '198001011234',
      email: 'kund@example.test', representative: { name: 'Ombud', personal_number: '19700101-5678' } }
    const safe = identitySnapshotWithoutPersonalNumber(snapshot)
    expect(safe).toEqual({ full_name: 'Test Testsson', email: 'kund@example.test', personal_number_masked: '19800101-****',
      representative: { name: 'Ombud', personal_number_masked: '19700101-****' } })
    expect(JSON.stringify(safe)).not.toMatch(/1234|5678/)
    expect(snapshot.personal_number).toBe('19800101-1234')
  })
})
