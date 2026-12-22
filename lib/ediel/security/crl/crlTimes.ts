// SV.03, R26: spärrlistornas tider, bedömda per CA. En utgången lista är den föregående listan och
// används vidare. En lista utan läsbar tid eller från framtiden styrker ingenting.
import { createHash } from 'node:crypto'
import type { CrlInterval } from '@/lib/ediel/security/crl/crlFetch'
import { parseCrl } from '@/lib/ediel/security/crl/derCrl'

export type CrlTimes = CrlInterval & { der: Buffer; issuerDer: Buffer; sha256: string }

/** Every supplied list, or null when any of them is absent, unreadable or has no usable time. */
export function readCrlTimes(crls: unknown): CrlTimes[] | null {
  if (!Array.isArray(crls) || crls.length < 1) return null
  const lists: CrlTimes[] = []
  for (const pem of crls) {
    if (typeof pem !== 'string') return null
    try {
      const { der, issuerDer, thisUpdate, nextUpdate } = parseCrl(Buffer.from(pem, 'latin1'))
      if (!nextUpdate || nextUpdate.getTime() <= thisUpdate.getTime()) return null
      lists.push({ der, issuerDer, thisUpdate, nextUpdate, sha256: createHash('sha256').update(pem, 'utf8').digest('hex') })
    } catch { return null }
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
