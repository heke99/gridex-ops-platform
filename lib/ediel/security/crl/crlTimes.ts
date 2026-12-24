// SV.03, R26: spärrlistornas tider, bedömda per CA. En utgången lista är den föregående listan och
// används vidare. En lista utan läsbar tid eller från framtiden styrker ingenting.
import { createHash } from 'node:crypto'
import type { CrlInterval } from '@/lib/ediel/security/crl/crlFetch'
import { parseCrl } from '@/lib/ediel/security/crl/derCrl'

/** sha256 is the hash of the stored text, which may hold several lists. */
export type CrlTimes = CrlInterval & { der: Buffer; issuerDer: Buffer; sha256: string }

const CRL_BEGIN = '-----BEGIN X509 CRL-----', CRL_BLOCK = /-----BEGIN X509 CRL-----[\s\S]*?-----END X509 CRL-----/g

/** Every list in one stored text. OpenSSL reads all of them, so none may be left unread. */
function crlBlocks(text: string): string[] | null {
  const blocks = text.match(CRL_BLOCK) ?? []
  if (blocks.length !== text.split(CRL_BEGIN).length - 1) return null
  return blocks.length ? blocks : [text]
}

/** Every supplied list, or null when any of them is absent, unreadable or has no usable time. */
export function readCrlTimes(crls: unknown): CrlTimes[] | null {
  if (!Array.isArray(crls) || crls.length < 1) return null
  const lists: CrlTimes[] = []
  for (const pem of crls) {
    const blocks = typeof pem === 'string' ? crlBlocks(pem) : null
    if (!blocks) return null
    const sha256 = createHash('sha256').update(pem, 'utf8').digest('hex')
    for (const block of blocks) {
      try {
        const { der, issuerDer, thisUpdate, nextUpdate } = parseCrl(Buffer.from(block, 'latin1'))
        if (!nextUpdate || nextUpdate.getTime() <= thisUpdate.getTime()) return null
        lists.push({ der, issuerDer, thisUpdate, nextUpdate, sha256 })
      } catch { return null }
    }
  }
  return lists
}

/** The newest list from each CA decides; OpenSSL makes the same choice. */
export function newestCrlPerIssuer(lists: readonly CrlTimes[]): CrlTimes[] {
  const newest = new Map<string, CrlTimes>()
  for (const list of lists) {
    const issuer = list.issuerDer.toString('hex'), held = newest.get(issuer)
    if (!held || list.thisUpdate.getTime() > held.thisUpdate.getTime()) newest.set(issuer, list)
  }
  return [...newest.values()]
}
