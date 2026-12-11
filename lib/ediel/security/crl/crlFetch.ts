import { createHash } from 'node:crypto'
import { Client } from 'ldapts'
import { crlDerToPem, parseCrl, verifyCrlSignature } from '@/lib/ediel/security/crl/derCrl'

export type CrlFetchPort = (url: string, init: { signal: AbortSignal; redirect: 'manual'; headers: Record<string, string> }) => Promise<Response>
/** Anonymous bind plus base-scope search on exactly `dn`; returns the raw values of `attribute`. */
export type CrlLdapPort = (input: { host: string; port: number; dn: string; attribute: typeof CRL_LDAP_ATTRIBUTE; timeoutMs: number; signal: AbortSignal }) => Promise<Buffer[]>
export type CrlSnapshot = { pem: string; sha256: string; thisUpdate: string; nextUpdate: string; fetchedAt: string; sourceUrl: string }
export type CrlFetchFailureCode = 'crl_host_not_allowed' | 'crl_fetch_failed' | 'crl_http_status' | 'crl_too_large' | 'crl_parse_failed' | 'crl_signature_invalid' | 'crl_not_current'
export type CrlFetchResult = { ok: true; snapshot: CrlSnapshot } | { ok: false; code: CrlFetchFailureCode }

export const CRL_DEFAULT_MAX_BYTES = 4 * 1024 * 1024
export const CRL_DEFAULT_TIMEOUT_MS = 10_000
const CLOCK_SKEW_MS = 5 * 60_000

export const CRL_LDAP_ATTRIBUTE = 'certificateRevocationList;binary'
// Same shape as the crl_sources.url CHECK (20261213310000): explicit port, no userinfo, raw DN
// without '?', '%', '@' or control characters, exactly the binary CRL attribute and nothing after it.
// eslint-disable-next-line no-control-regex
const LDAP_CDP = /^ldap:\/\/([A-Za-z0-9.-]+):([0-9]{1,5})\/([^?%@\u0000-\u001f\u007f]+)\?certificateRevocationList;binary\?$/
export type CrlTarget = { kind: 'https'; url: string } | { kind: 'ldap'; host: string; port: number; dn: string }

const allowList = (hosts: readonly string[]) => hosts.map(host => host.trim().toLowerCase()).filter(Boolean)

/** https on the default port with the host exactly on the list, or ldap with an explicit port where
 * `host:port` is exactly on the list. Anything else (ldaps, userinfo, other attribute) is refused. */
export function parseAllowedCrlUrl(url: string, allowedHosts: readonly string[]): CrlTarget | null {
  if (url.length > 2048) return null
  const allowed = allowList(allowedHosts)
  const ldap = LDAP_CDP.exec(url)
  if (ldap) {
    const host = ldap[1].toLowerCase(), port = Number(ldap[2])
    if (port < 1 || port > 65535 || String(port) !== ldap[2]) return null
    return allowed.includes(`${host}:${port}`) ? { kind: 'ldap', host, port, dn: ldap[3] } : null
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
    await client.bind('', '')
    const { searchEntries } = await client.search(dn, { scope: 'base', filter: '(objectClass=*)', attributes: [attribute], explicitBufferAttributes: [attribute], sizeLimit: 1 })
    if (searchEntries.length !== 1) return []
    const value = (searchEntries[0] as Record<string, unknown>)[attribute]
    return (Array.isArray(value) ? value : [value]).filter((v): v is Buffer => Buffer.isBuffer(v))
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
  const now = input.now ?? new Date(), maxBytes = input.maxBytes ?? CRL_DEFAULT_MAX_BYTES, timeoutMs = input.timeoutMs ?? CRL_DEFAULT_TIMEOUT_MS
  const target = parseAllowedCrlUrl(input.url, input.allowedHosts)
  if (!target) return { ok: false, code: 'crl_host_not_allowed' }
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
  if (!verifyCrlSignature(crl, input.caPems)) return { ok: false, code: 'crl_signature_invalid' }
  if (!crl.nextUpdate || crl.thisUpdate.getTime() > now.getTime() + CLOCK_SKEW_MS || crl.nextUpdate.getTime() <= now.getTime()) return { ok: false, code: 'crl_not_current' }
  const pem = crlDerToPem(crl.der)
  return { ok: true, snapshot: { pem, sha256: createHash('sha256').update(pem, 'utf8').digest('hex'), thisUpdate: crl.thisUpdate.toISOString(),
    nextUpdate: crl.nextUpdate.toISOString(), fetchedAt: now.toISOString(), sourceUrl: input.url } }
}
