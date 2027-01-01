import { createHash, X509Certificate } from 'node:crypto'
import { Client } from 'ldapts'
import { crlDerToPem, parseCrl, verifyCrlSignature } from '@/lib/ediel/security/crl/derCrl'

export type CrlFetchPort = (url: string, init: { signal: AbortSignal; redirect: 'manual'; headers: Record<string, string> }) => Promise<Response>
/** Anonymous base-scope search on exactly `dn` for the public binary CRL. */
export type CrlLdapPort = (input: { host: string; port: number; dn: string; attribute: typeof CRL_LDAP_ATTRIBUTE; timeoutMs: number; signal: AbortSignal }) => Promise<Buffer[]>
export type CrlSnapshot = { pem: string; sha256: string; thisUpdate: string; nextUpdate: string; fetchedAt: string; sourceUrl: string }
export type CrlFetchFailureCode = 'crl_host_not_allowed' | 'crl_ca_not_bound' | 'crl_fetch_failed' | 'crl_http_status' | 'crl_too_large' | 'crl_parse_failed' | 'crl_signature_invalid' | 'crl_not_current'
export type CrlFetchResult = { ok: true; snapshot: CrlSnapshot } | { ok: false; code: CrlFetchFailureCode }

/** The PEM text of a list this large still fits the database limit of 5 592 406 characters. */
export const CRL_DEFAULT_MAX_BYTES = 4_000_000
export const CRL_DEFAULT_TIMEOUT_MS = 10_000

/** R44.3 C05. A snapshot is usable only inside its half-open interval. */
export type CrlInterval = { thisUpdate: Date; nextUpdate: Date }
export function crlIsCurrent(interval: CrlInterval, now: Date): boolean {
  const at = now.getTime()
  return interval.thisUpdate?.getTime() <= at && at < interval.nextUpdate?.getTime()
}

export const CRL_LDAP_ATTRIBUTE = 'certificateRevocationList;binary'
/** The only LDAP CDPs accepted: the approved Ediel CAs (Svenska kraftnät, Ediel-anvisning bilaga A.3.4). */
// Same shape as gridex_certificate_trust.crl_url_valid_v1 (20261213310000): fixed port 389 written out,
// no userinfo, one of the approved DNs, exactly the binary CRL attribute and nothing after it.
const LDAP_CDP = /^ldap:\/\/([A-Za-z0-9.-]+):389\/(cn=EDIEL CA v2,o=Steria AB,c=SE|cn=EDIEL CA v3,o=Expisoft AB,c=SE)\?certificateRevocationList;binary\?$/
const HTTPS_CDP = /^https:\/\/[^/@:]+(\/\S*)?$/
/** Shape check shared by the trust admin form and the fetcher (host allowlist is separate). */
export function crlDistributionPointValid(url: string): boolean {
  return url.length <= 2048 && (LDAP_CDP.test(url) || HTTPS_CDP.test(url))
}
/** DN of an accepted LDAP CDP, otherwise null. */
export function ldapCdpDn(url: string): string | null {
  return LDAP_CDP.exec(url)?.[2] ?? null
}
const rdns = (parts: string[]) => parts.map(part => { const i = part.indexOf('='); return `${part.slice(0, i).trim().toLowerCase()}=${part.slice(i + 1).trim()}` }).sort().join('\n')
/** True when the certificate's subject is exactly the (escape-free) DN, RDN order ignored. */
export function pemSubjectMatchesDn(pem: string, dn: string): boolean {
  try { return rdns(new X509Certificate(pem).subject.split('\n')) === rdns(dn.split(',')) } catch { return false }
}
export type CrlTarget = { kind: 'https'; url: string } | { kind: 'ldap'; host: string; port: number; dn: string }

const allowList = (hosts: readonly string[]) => hosts.map(host => host.trim().toLowerCase()).filter(Boolean)

/** https on the default port, or ldap on the fixed port 389 written in the approved CDP; in both cases
 * the host name exactly on EDIEL_CRL_ALLOWED_HOSTS (e.g. `sodir01.expisoft.se`). The full LDAP URL lives
 * in the four-eyes-approved source. Anything else (ldaps, userinfo, other DN/attribute/port) is refused. */
export function parseAllowedCrlUrl(url: string, allowedHosts: readonly string[]): CrlTarget | null {
  if (url.length > 2048) return null
  const allowed = allowList(allowedHosts)
  const ldap = LDAP_CDP.exec(url)
  if (ldap) {
    const host = ldap[1].toLowerCase(), port = 389
    return allowed.includes(host) ? { kind: 'ldap', host, port, dn: ldap[2] } : null
  }
  let parsed: URL
  try { parsed = new URL(url) } catch { return null }
  return parsed.protocol === 'https:' && parsed.port === '' && !parsed.username && !parsed.password
    && allowed.includes(parsed.hostname.toLowerCase()) ? { kind: 'https', url } : null
}
export function crlUrlAllowed(url: string, allowedHosts: readonly string[]): boolean {
  return parseAllowedCrlUrl(url, allowedHosts) !== null
}

/** Production LDAP port on the same client as expisoftCertificateDirectory.ts. */
export const ldaptsCrlPort: CrlLdapPort = async ({ host, port, dn, attribute, timeoutMs, signal }) => {
  const client = new Client({ url: `ldap://${host}:${port}`, timeout: timeoutMs, connectTimeout: timeoutMs })
  const abort = () => { void client.unbind().catch(() => undefined) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    // Public read on a new anonymous connection, as for the certificate directory.
    // The approved CDP still requires ;binary. The directory can omit it on the response.
    const attributes = [attribute, 'certificateRevocationList']
    const names = attributes.map(name => name.toLowerCase())
    const { searchEntries } = await client.search(dn, {
      scope: 'base', filter: '(objectClass=*)', sizeLimit: 1, attributes,
      // ldapts compares explicitBufferAttributes case-sensitively.
      explicitBufferAttributes: [...attributes, ...names],
    })
    if (searchEntries.length !== 1) return []
    let crl: Buffer | undefined
    for (const [key, value] of Object.entries(searchEntries[0])) {
      if (!names.includes(key.toLowerCase())) continue
      // ldapts supplies [] for a requested attribute that was absent.
      for (const item of Array.isArray(value) ? value : [value]) {
        if (crl || !Buffer.isBuffer(item) || !item.length) return []
        crl = item
      }
    }
    return crl ? [crl] : []
  } finally {
    signal.removeEventListener('abort', abort)
    await client.unbind().catch(() => undefined)
  }
}

/** Allowlisted host, size and time bounded fetch of one CDP, followed by a pure
 * JS check of the CA signature and freshness. Failures never throw. */
export async function fetchVerifiedCrl(input: {
  url: string; allowedHosts: readonly string[]; caPems: readonly string[]; fetch: CrlFetchPort; ldap?: CrlLdapPort; now?: Date; maxBytes?: number; timeoutMs?: number
}): Promise<CrlFetchResult> {
  const maxBytes = input.maxBytes ?? CRL_DEFAULT_MAX_BYTES, timeoutMs = input.timeoutMs ?? CRL_DEFAULT_TIMEOUT_MS
  const target = parseAllowedCrlUrl(input.url, input.allowedHosts)
  if (!target) return { ok: false, code: 'crl_host_not_allowed' }
  // An LDAP CDP names its CA: only that certificate of the edition may have signed the CRL.
  const caPems = target.kind === 'ldap' ? input.caPems.filter(pem => pemSubjectMatchesDn(pem, target.dn)) : input.caPems
  if (caPems.length === 0) return { ok: false, code: 'crl_ca_not_bound' }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let bytes: Buffer
  try {
    if (target.kind === 'ldap') {
      const ldap = input.ldap ?? ldaptsCrlPort
      const timedOut = new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(new Error('crl_ldap_timeout')), { once: true }))
      const values = await Promise.race([ldap({ host: target.host, port: target.port, dn: target.dn, attribute: CRL_LDAP_ATTRIBUTE, timeoutMs, signal: controller.signal }), timedOut])
      if (values.length !== 1) return { ok: false, code: 'crl_fetch_failed' }
      if (values[0].byteLength > maxBytes) return { ok: false, code: 'crl_too_large' }
      bytes = Buffer.from(values[0])
    } else {
      const response = await input.fetch(input.url, { signal: controller.signal, redirect: 'manual', headers: { accept: 'application/pkix-crl, application/x-pkcs7-crl' } })
      if (response.status !== 200 || !response.body) { await response.body?.cancel().catch(() => undefined); return { ok: false, code: 'crl_http_status' } }
      const declared = Number(response.headers.get('content-length') ?? '0')
      if (declared > maxBytes) { await response.body.cancel().catch(() => undefined); return { ok: false, code: 'crl_too_large' } }
      const reader = response.body.getReader(), parts: Uint8Array[] = []
      let total = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > maxBytes) { await reader.cancel().catch(() => undefined); return { ok: false, code: 'crl_too_large' } }
        parts.push(value)
      }
      bytes = Buffer.concat(parts)
    }
  } catch { return { ok: false, code: 'crl_fetch_failed' } }
  finally { clearTimeout(timer) }
  let crl
  try { crl = parseCrl(bytes) } catch { return { ok: false, code: 'crl_parse_failed' } }
  if (!verifyCrlSignature(crl, caPems)) return { ok: false, code: 'crl_signature_invalid' }
  const now = input.now ?? new Date()
  if (!crl.nextUpdate || !crlIsCurrent({ thisUpdate: crl.thisUpdate, nextUpdate: crl.nextUpdate }, now)) return { ok: false, code: 'crl_not_current' }
  const pem = crlDerToPem(crl.der)
  return { ok: true, snapshot: { pem, sha256: createHash('sha256').update(pem, 'utf8').digest('hex'), thisUpdate: crl.thisUpdate.toISOString(),
    nextUpdate: crl.nextUpdate.toISOString(), fetchedAt: now.toISOString(), sourceUrl: input.url } }
}
