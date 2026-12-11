import { createHash } from 'node:crypto'
import { crlDerToPem, parseCrl, verifyCrlSignature } from '@/lib/ediel/security/crl/derCrl'

export type CrlFetchPort = (url: string, init: { signal: AbortSignal; redirect: 'manual'; headers: Record<string, string> }) => Promise<Response>
export type CrlSnapshot = { pem: string; sha256: string; thisUpdate: string; nextUpdate: string; fetchedAt: string; sourceUrl: string }
export type CrlFetchFailureCode = 'crl_host_not_allowed' | 'crl_fetch_failed' | 'crl_http_status' | 'crl_too_large' | 'crl_parse_failed' | 'crl_signature_invalid' | 'crl_not_current'
export type CrlFetchResult = { ok: true; snapshot: CrlSnapshot } | { ok: false; code: CrlFetchFailureCode }

export const CRL_DEFAULT_MAX_BYTES = 4 * 1024 * 1024
export const CRL_DEFAULT_TIMEOUT_MS = 10_000
const CLOCK_SKEW_MS = 5 * 60_000

/** Only https on the default port, no credentials, host exactly on the list. */
export function crlUrlAllowed(url: string, allowedHosts: readonly string[]): boolean {
  let parsed: URL
  try { parsed = new URL(url) } catch { return false }
  return parsed.protocol === 'https:' && parsed.port === '' && !parsed.username && !parsed.password
    && allowedHosts.map(host => host.trim().toLowerCase()).filter(Boolean).includes(parsed.hostname.toLowerCase())
}

/** Allowlisted host, size and time bounded fetch of one CDP, followed by a pure
 * JS check of the CA signature and freshness. Failures never throw. */
export async function fetchVerifiedCrl(input: {
  url: string; allowedHosts: readonly string[]; caPems: readonly string[]; fetch: CrlFetchPort; now?: Date; maxBytes?: number; timeoutMs?: number
}): Promise<CrlFetchResult> {
  const now = input.now ?? new Date(), maxBytes = input.maxBytes ?? CRL_DEFAULT_MAX_BYTES
  if (!crlUrlAllowed(input.url, input.allowedHosts)) return { ok: false, code: 'crl_host_not_allowed' }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? CRL_DEFAULT_TIMEOUT_MS)
  let bytes: Buffer
  try {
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
