import { createHash, X509Certificate } from 'node:crypto'

/**
 * Pure, read-only X.509 inspection for the certificate CDP view. Node's
 * X509Certificate gives issuer/subject/validity/EKU but not the CRL Distribution
 * Points extension (2.5.29.31) nor keyUsage (2.5.29.15); both are decoded here
 * with a bounded DER walker. Only public certificate bytes are accepted.
 */
type Node = { tag: number; start: number; contentStart: number; end: number }

function read(buf: Buffer, offset: number, limit = buf.length): Node {
  if (offset + 2 > limit) throw new Error('cert_der_truncated')
  const tag = buf[offset]
  let length = buf[offset + 1], cursor = offset + 2
  if (length & 0x80) {
    const bytes = length & 0x7f
    if (bytes < 1 || bytes > 4 || cursor + bytes > limit) throw new Error('cert_der_length_invalid')
    length = 0
    for (let i = 0; i < bytes; i++) length = length * 256 + buf[cursor + i]
    cursor += bytes
  }
  if (cursor + length > limit) throw new Error('cert_der_truncated')
  return { tag, start: offset, contentStart: cursor, end: cursor + length }
}
function children(buf: Buffer, node: Node): Node[] {
  const out: Node[] = []
  for (let c = node.contentStart; c < node.end;) { const child = read(buf, c, node.end); out.push(child); c = child.end }
  return out
}
function oidText(buf: Buffer, node: Node): string {
  const bytes = buf.subarray(node.contentStart, node.end)
  const parts: number[] = []
  let value = 0
  bytes.forEach(b => {
    value = value * 128 + (b & 0x7f)
    if (!(b & 0x80)) {
      if (parts.length === 0) { const first = Math.min(2, Math.floor(value / 40)); parts.push(first, value - first * 40) } else parts.push(value)
      value = 0
    }
  })
  return parts.join('.')
}

const OID_CDP = '2.5.29.31'
const OID_KEY_USAGE = '2.5.29.15'
const KEY_USAGE_NAMES = ['digitalSignature', 'nonRepudiation', 'keyEncipherment', 'dataEncipherment', 'keyAgreement', 'keyCertSign', 'cRLSign', 'encipherOnly', 'decipherOnly']
const EKU_NAMES: Record<string, string> = {
  '1.3.6.1.5.5.7.3.1': 'serverAuth', '1.3.6.1.5.5.7.3.2': 'clientAuth', '1.3.6.1.5.5.7.3.3': 'codeSigning',
  '1.3.6.1.5.5.7.3.4': 'emailProtection', '1.3.6.1.5.5.7.3.8': 'timeStamping', '1.3.6.1.5.5.7.3.9': 'OCSPSigning',
}

/** Extensions SEQUENCE of a certificate DER as (oid, extnValue OCTET STRING content node). */
function extensions(der: Buffer): Array<{ oid: string; value: Node }> {
  const tbs = children(der, read(der, 0))[0]
  const ext = children(der, tbs).find(n => n.tag === 0xa3)
  if (!ext) return []
  const seq = children(der, ext)[0]
  if (!seq) return []
  return children(der, seq).map(e => {
    const parts = children(der, e)
    const octet = parts[parts.length - 1]
    return { oid: oidText(der, parts[0]), value: octet }
  })
}

/** All URIs (GeneralName [6]) in fullName of every DistributionPoint, in order. */
export function crlDistributionPointUris(der: Buffer): string[] {
  const ext = extensions(der).find(e => e.oid === OID_CDP)
  if (!ext) return []
  const seq = read(der, ext.value.contentStart, ext.value.end)
  const uris: string[] = []
  for (const dp of children(der, seq)) {
    const dpName = children(der, dp).find(n => n.tag === 0xa0) // distributionPoint [0]
    if (!dpName) continue
    const fullName = children(der, dpName).find(n => n.tag === 0xa0) // fullName [0] GeneralNames
    if (!fullName) continue
    for (const gn of children(der, fullName)) if (gn.tag === 0x86) uris.push(der.subarray(gn.contentStart, gn.end).toString('latin1'))
  }
  return uris
}

export function keyUsageNames(der: Buffer): string[] {
  const ext = extensions(der).find(e => e.oid === OID_KEY_USAGE)
  if (!ext) return []
  const bits = read(der, ext.value.contentStart, ext.value.end)
  const bytes = der.subarray(bits.contentStart + 1, bits.end)
  return KEY_USAGE_NAMES.filter((_, i) => i < bytes.length * 8 && (bytes[i >> 3] & (0x80 >> (i & 7))) !== 0)
}

export type CertificateValidity = 'valid' | 'expires_soon' | 'expired' | 'not_yet_valid'
export const EXPIRES_SOON_DAYS = 30

export type ParsedPublicCertificate = {
  issuer: string; subject: string; serialNumber: string
  fingerprintSha256: string; notBefore: string; notAfter: string
  validity: CertificateValidity; crlDistributionPoints: string[]
  keyUsage: string[]; extendedKeyUsage: string[]; isCa: boolean
}

const dn = (value: string) => value.split('\n').filter(Boolean).join(', ')
export const normalizeFingerprint = (value: string | null | undefined) => (value ?? '').replaceAll(':', '').trim().toLowerCase()

/** Decode PEM (CERTIFICATE only) or base64/DER into DER. Rejects private-key PEM blocks. */
export function publicCertificateDer(input: string | Buffer): Buffer {
  if (Buffer.isBuffer(input)) return input
  if (/PRIVATE KEY|BEGIN PKCS|ENCRYPTED/.test(input)) throw new Error('cert_not_public')
  const match = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(input)
  const body = match ? match[1] : input
  return Buffer.from(body.replace(/\s+/g, ''), 'base64')
}

export function parsePublicCertificate(input: string | Buffer, now: Date = new Date()): ParsedPublicCertificate {
  const der = publicCertificateDer(input)
  const cert = new X509Certificate(der)
  const notBefore = new Date(cert.validFrom), notAfter = new Date(cert.validTo)
  const soon = now.getTime() + EXPIRES_SOON_DAYS * 86_400_000
  const validity: CertificateValidity = now < notBefore ? 'not_yet_valid' : now >= notAfter ? 'expired' : notAfter.getTime() <= soon ? 'expires_soon' : 'valid'
  return {
    issuer: dn(cert.issuer), subject: dn(cert.subject), serialNumber: cert.serialNumber.toLowerCase(),
    fingerprintSha256: createHash('sha256').update(cert.raw).digest('hex'),
    notBefore: notBefore.toISOString(), notAfter: notAfter.toISOString(), validity,
    crlDistributionPoints: crlDistributionPointUris(cert.raw), keyUsage: keyUsageNames(cert.raw),
    extendedKeyUsage: (cert.keyUsage ?? []).map(oid => EKU_NAMES[oid] ?? oid), isCa: cert.ca,
  }
}

export type IssuerSummaryInput = { issuer: string; environment: string; crlDistributionPoints: readonly string[] }
export type IssuerCrlSource = { issuer: string; url: string; certificateCount: number; environments: string[] }
export type IssuerSummary = { issuer: string; certificateCount: number; environments: string[]; sources: IssuerCrlSource[] }

/** Percent-decodes printable ASCII except the URL structure characters / ? # % (a decoded DN never gains a new path or query). */
const decodeLdapPart = (value: string) => value.replace(/%([0-9A-Fa-f]{2})/g, (escape, hex: string) => {
  const code = parseInt(hex, 16)
  return code >= 0x20 && code < 0x7f && !'/?#%'.includes(String.fromCharCode(code)) ? String.fromCharCode(code) : escape
})

/**
 * Canonical CRL source: scheme and host (authority) lowercased, path/query otherwise unchanged. LDAP CDPs also get
 * the implicit default port :389 and a percent-decoded DN (e.g. %20), so the same directory entry has one form; the
 * strict CDP form and the host allowlist are still checked on this canonical form.
 */
export function crlSourceKey(url: string): string {
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([\s\S]*)$/.exec(url)
  if (!m) return url
  const scheme = m[1].toLowerCase()
  let authority = m[2].toLowerCase()
  let rest = m[3]
  if (scheme === 'ldap') {
    if (!authority.includes(':') && !authority.includes('@')) authority += ':389'
    rest = decodeLdapPart(rest)
  }
  return `${scheme}://${authority}${rest}`
}

/** Unique CRL sources per issuer DN (scheme/host case-insensitive), with certificate count and environments per source. */
export function summarizeIssuers(rows: readonly IssuerSummaryInput[]): IssuerSummary[] {
  const byIssuer = new Map<string, { count: number; envs: Set<string>; sources: Map<string, { count: number; envs: Set<string> }> }>()
  for (const row of rows) {
    const issuer = byIssuer.get(row.issuer) ?? { count: 0, envs: new Set<string>(), sources: new Map() }
    byIssuer.set(row.issuer, issuer)
    issuer.count++; issuer.envs.add(row.environment)
    for (const url of new Set(row.crlDistributionPoints.map(crlSourceKey))) {
      const source = issuer.sources.get(url) ?? { count: 0, envs: new Set<string>() }
      issuer.sources.set(url, source)
      source.count++; source.envs.add(row.environment)
    }
  }
  return [...byIssuer.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([issuer, v]) => ({
    issuer, certificateCount: v.count, environments: [...v.envs].sort(),
    sources: [...v.sources.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([url, s]) => ({ issuer, url, certificateCount: s.count, environments: [...s.envs].sort() })),
  }))
}
