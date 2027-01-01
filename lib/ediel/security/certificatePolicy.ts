import { X509Certificate } from 'node:crypto'

/** CP-SVK v5 / T 24.A r7 Bil. A.3.7 (A-CERT-POLICY): RSA 2048 or 4096 bits and,
 * for production recipients, the Svk Ediel policy OID of the issuing CA. */
export const SVK_EDIEL_POLICY_OID = '1.2.752.54.9.2.16.1'
/** EDIEL CA v3 (Expisoft AB) states this policy in its own root and in every certificate it issues. */
export const SVK_EDIEL_POLICY_OID_V3 = '1.2.752.54.9.2.16.2'
// DER of the two OBJECT IDENTIFIERs above.
const POLICY_OID_DER = Buffer.from('06082a85703609021001', 'hex')
const POLICY_OID_V3_DER = Buffer.from('06082a85703609021002', 'hex')
const CA_V3_NAME = 'C=SE\nO=Expisoft AB\nCN=EDIEL CA v3'
// DER of OBJECT IDENTIFIER 2.5.29.32 (certificatePolicies)
const CERTIFICATE_POLICIES_OID_DER = Buffer.from('0603551d20', 'hex')

function readLength(der: Buffer, offset: number): { length: number; next: number } | null {
  if (offset >= der.length) return null
  const first = der[offset]
  if (first < 0x80) return { length: first, next: offset + 1 }
  const bytes = first & 0x7f
  if (bytes < 1 || bytes > 4 || offset + 1 + bytes > der.length) return null
  let length = 0
  for (let i = 0; i < bytes; i++) length = length * 256 + der[offset + 1 + i]
  return { length, next: offset + 1 + bytes }
}

/** Searches only inside the certificatePolicies extension value. */
export function certificateHasPolicy(certificate: X509Certificate, policyOidDer = POLICY_OID_DER): boolean {
  const der = certificate.raw
  for (let at = der.indexOf(CERTIFICATE_POLICIES_OID_DER); at >= 0; at = der.indexOf(CERTIFICATE_POLICIES_OID_DER, at + 1)) {
    let cursor = at + CERTIFICATE_POLICIES_OID_DER.length
    if (der[cursor] === 0x01) cursor += 3 // critical BOOLEAN
    if (der[cursor] !== 0x04) continue
    const len = readLength(der, cursor + 1)
    if (!len || len.next + len.length > der.length) continue
    if (der.subarray(len.next, len.next + len.length).includes(policyOidDer)) return true
  }
  return false
}

export type CertificatePolicyResult = { ok: true } | { ok: false; code: 'certificate_policy_key_not_rsa_2048_or_4096' | 'certificate_policy_oid_missing' | 'certificate_policy_certificate_invalid' }
export function checkSvkCertificatePolicy(leafPem: string, options: { requirePolicyOid: boolean }): CertificatePolicyResult {
  let certificate: X509Certificate
  try { certificate = new X509Certificate(leafPem) } catch { return { ok: false, code: 'certificate_policy_certificate_invalid' } }
  const key = certificate.publicKey
  const bits = key.asymmetricKeyDetails?.modulusLength
  if (key.asymmetricKeyType !== 'rsa' || (bits !== 2048 && bits !== 4096)) return { ok: false, code: 'certificate_policy_key_not_rsa_2048_or_4096' }
  if (options.requirePolicyOid && !certificateHasPolicy(certificate, certificate.issuer === CA_V3_NAME ? POLICY_OID_V3_DER : POLICY_OID_DER)) return { ok: false, code: 'certificate_policy_oid_missing' }
  return { ok: true }
}
