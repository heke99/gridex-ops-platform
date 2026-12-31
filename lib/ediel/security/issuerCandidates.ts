import 'server-only'
import { createHash, X509Certificate } from 'node:crypto'
import { Client } from 'ldapts'
import forge from 'node-forge'
import { CRL_DEFAULT_MAX_BYTES, CRL_DEFAULT_TIMEOUT_MS, CRL_LDAP_ATTRIBUTE, crlIsCurrent, ldapCdpDn } from './crl/crlFetch'
import { crlDerToPem, parseCrl, verifyCrlSignature } from './crl/derCrl'

// Svenska kraftnät, Generella tekniska regler 24.A rev 7, bilaga A.3.4.
// Anonymous LDAP is a source of candidates only. A matching self-signature
// and CRL do not replace independent fingerprint verification or approval.
const directory = 'ldap://sodir01.expisoft.se:389'
const issuers = [
  { version: 'v2', organization: 'Steria AB', bits: 2048, signature: '1.2.840.113549.1.1.5' },
  { version: 'v3', organization: 'Expisoft AB', bits: 4096, signature: '1.2.840.113549.1.1.11' },
] as const
const unavailable = 'ediel_issuer_candidate_unavailable'
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
type Issuer = typeof issuers[number]
export type EdielIssuerVersion = Issuer['version']

/** For internal server use only. Project the review fields before rendering. */
export type EdielIssuerCandidate = {
  version: EdielIssuerVersion
  subject: string
  issuer: string
  validFrom: string
  validTo: string
  sha256: string
  rootDerBase64: string
  certificatePem: string
  source: string
  crlUrl: string
  crlSha256: string
  crlThisUpdate: string
  crlNextUpdate: string
}
export type EdielIssuerRead =
  | { version: EdielIssuerVersion; ok: true; candidate: EdielIssuerCandidate }
  | { version: EdielIssuerVersion; ok: false; code: typeof unavailable }

// ldapts supplies [] for an absent requested attribute. Accept a binary
// value under either spelling, never a choice between two values.
function singleDer(entry: Record<string, unknown>, attribute: string, limit: number) {
  let der: Buffer | undefined
  for (const [key, values] of Object.entries(entry)) {
    if (key.toLowerCase() !== attribute && key.toLowerCase() !== attribute + ';binary') continue
    for (const value of Array.isArray(values) ? values : [values]) {
      if (der || !Buffer.isBuffer(value) || !value.length || value.length > limit) throw Error(unavailable)
      der = value
    }
  }
  if (!der) throw Error(unavailable)
  return der
}

async function readEntry(dn: string) {
  const client = new Client({ url: directory, timeout: CRL_DEFAULT_TIMEOUT_MS, connectTimeout: CRL_DEFAULT_TIMEOUT_MS })
  try {
    const attributes = ['cACertificate;binary', 'cACertificate', CRL_LDAP_ATTRIBUTE, 'certificateRevocationList']
    const { searchEntries, searchReferences } = await client.search(dn, {
      scope: 'base', derefAliases: 'never', filter: '(objectClass=*)', sizeLimit: 1, attributes,
      explicitBufferAttributes: [...attributes, ...attributes.map(name => name.toLowerCase())],
    })
    const entry = searchEntries[0]
    if (searchReferences.length || searchEntries.length !== 1 ||
        entry.dn.replace(/,\s*/g, ',').toLowerCase() !== dn.toLowerCase()) throw Error(unavailable)
    return {
      der: singleDer(entry, 'cacertificate', 64 * 1024),
      list: singleDer(entry, 'certificaterevocationlist', CRL_DEFAULT_MAX_BYTES),
    }
  } finally {
    await client.unbind().catch(() => undefined)
  }
}

function inspectRoot(profile: Issuer, der: Buffer) {
  const root = new X509Certificate(der)
  const name = `C=SE\nO=${profile.organization}\nCN=EDIEL CA ${profile.version}`
  if (!der.equals(root.raw) || !root.ca || root.subject !== name || root.issuer !== name ||
      root.publicKey.asymmetricKeyType !== 'rsa' || root.publicKey.asymmetricKeyDetails?.modulusLength !== profile.bits ||
      !root.checkIssued(root) || !root.verify(root.publicKey)) throw Error(unavailable)

  const certificatePem = root.toString()
  const cert = forge.pki.certificateFromPem(certificatePem)
  const constraints = cert.getExtension('basicConstraints') as { cA?: boolean } | undefined
  const usage = cert.getExtension('keyUsage') as { critical?: boolean; keyCertSign?: boolean; cRLSign?: boolean } | undefined
  const extensions = cert.extensions as { id: string; critical?: boolean }[]
  if (cert.version !== 2 || cert.signatureOid !== profile.signature || cert.siginfo.algorithmOid !== profile.signature ||
      constraints?.cA !== true || usage?.critical !== true || !usage.keyCertSign || !usage.cRLSign ||
      new Set(extensions.map(ext => ext.id)).size !== extensions.length ||
      extensions.some(ext => ext.critical && ext.id !== '2.5.29.19' && ext.id !== '2.5.29.15')) throw Error(unavailable)
  const fingerprint = sha256(der)
  if (root.fingerprint256.replace(/:/g, '').toLowerCase() !== fingerprint) throw Error(unavailable)
  return { root, certificatePem, fingerprint }
}

/** Server verification only. The CRL is deliberately outside the candidate returned for review. */
export async function readEdielIssuerEvidence(version: EdielIssuerVersion) {
  try {
    const profile = issuers.find(item => item.version === version)
    if (!profile) throw Error(unavailable)
    const dn = `cn=EDIEL CA ${profile.version},o=${profile.organization},c=SE`
    const crlUrl = `${directory}/${dn}?${CRL_LDAP_ATTRIBUTE}?`
    if (ldapCdpDn(crlUrl) !== dn) throw Error(unavailable)
    const { der, list } = await readEntry(dn)
    const { root, certificatePem, fingerprint } = inspectRoot(profile, der)
    const crl = parseCrl(list)
    if (!list.equals(crl.der) || !crl.nextUpdate || !verifyCrlSignature(crl, [certificatePem])) throw Error(unavailable)
    const now = new Date()
    const from = new Date(root.validFrom), to = new Date(root.validTo)
    if (!(from <= crl.thisUpdate && crl.nextUpdate <= to) ||
        !crlIsCurrent({ thisUpdate: crl.thisUpdate, nextUpdate: crl.nextUpdate }, now)) throw Error(unavailable)
    const candidate: EdielIssuerCandidate = {
      version: profile.version, subject: root.subject, issuer: root.issuer,
      validFrom: from.toISOString(), validTo: to.toISOString(), sha256: fingerprint,
      rootDerBase64: der.toString('base64'), certificatePem, source: `${directory}/${dn}?cACertificate;binary?`,
      crlUrl, crlSha256: sha256(list), crlThisUpdate: crl.thisUpdate.toISOString(), crlNextUpdate: crl.nextUpdate.toISOString(),
    }
    return { candidate, crlPem: crlDerToPem(list) }
  } catch {
    // No directory payload, exception or certificate content in logs/UI.
    throw Error(unavailable)
  }
}

export async function readEdielIssuerCandidate(version: EdielIssuerVersion): Promise<EdielIssuerCandidate> {
  return (await readEdielIssuerEvidence(version)).candidate
}

export async function readEdielIssuerCandidates(): Promise<EdielIssuerRead[]> {
  return Promise.all(issuers.map(async ({ version }): Promise<EdielIssuerRead> => {
    try {
      return { version, ok: true, candidate: await readEdielIssuerCandidate(version) }
    } catch {
      return { version, ok: false, code: unavailable }
    }
  }))
}
