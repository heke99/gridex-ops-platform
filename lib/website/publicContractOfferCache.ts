import type { PublicContractOffer } from './publicContracts.part-1'

/**
 * Per-instance memo of the validated public contract offers, keyed by the
 * tenant-bound feed fingerprint ETag.
 *
 * Why: every full (non-304) feed read used to re-run the canonical feed,
 * delivery-readiness, publication-readiness, legal, portfolio and
 * price-option reads. Several of those are views whose query planning alone
 * costs tens of milliseconds of database CPU per call; under concurrent
 * website traffic that CPU saturated the database and queued every other
 * statement (authentication and the fingerprint read included), which is
 * what produced the long 200 and 304 tails.
 *
 * Safety:
 * - The key is the fingerprint ETag (company, customer type, channel,
 *   contract profile, schema/representation revision and the database
 *   publication fingerprint, which revision triggers bump in the same
 *   transaction when the catalogue tables they cover change, and which
 *   changes with the Stockholm date) plus the explicit tenant and customer
 *   type. The fingerprint does not move when a valid_from/valid_to instant
 *   passes within the day, and dependencies without a revision trigger do
 *   not move it either; for clients without If-None-Match the TTL below is
 *   then the only bound on staleness (the 304 path already shares these
 *   gaps for the whole day). The route already
 *   answers 304 on exactly this ETag, so serving the offers loaded for it is
 *   the representation the route declares unchanged.
 * - Authentication, rate limiting, the fingerprint read, the live company
 *   identity/status read, the revision read, per-offer DTO mapping,
 *   logging and usage events still run on every request.
 * - Only successful loads are retained; a rejected load is never reused.
 * - Entries expire after a short TTL (30 s), which bounds the staleness above, and the map is
 *   bounded, so it cannot grow without limit on a long-lived instance.
 */
export type PublicContractOfferCacheResult = {
  offers: PublicContractOffer[]
  cache: 'hit' | 'miss' | 'shared'
}

type Ready = {
  offers: PublicContractOffer[]
  expiresAt: number
  lastHitAt: number | null
}

type Entry = Ready | { pending: Promise<PublicContractOffer[]>; previous?: Ready }

export type PublicContractOfferCache = {
  load: (
    key: PublicContractOfferCacheKey,
    loader: () => Promise<PublicContractOffer[]>,
  ) => Promise<PublicContractOfferCacheResult>
  clear: () => void
  size: () => number
}

export type PublicContractOfferCacheKey = {
  companyId: string
  customerType: string | null
  feedEtag: string
}

export const PUBLIC_CONTRACT_OFFER_CACHE_TTL_MS = 30_000
export const PUBLIC_CONTRACT_OFFER_CACHE_MAX_ENTRIES = 256
const RENEW_AHEAD_MS = 7_000
const RECENT_HIT_MS = 1_000

export function createPublicContractOfferCache(options: {
  ttlMs?: number
  maxEntries?: number
  now?: () => number
} = {}): PublicContractOfferCache {
  const ttlMs = options.ttlMs ?? PUBLIC_CONTRACT_OFFER_CACHE_TTL_MS
  const maxEntries = options.maxEntries ?? PUBLIC_CONTRACT_OFFER_CACHE_MAX_ENTRIES
  const now = options.now ?? Date.now
  const entries = new Map<string, Entry>()

  const keyOf = (key: PublicContractOfferCacheKey) => {
    if (!key.companyId || !key.feedEtag) throw new Error('public_contract_offer_cache_key_invalid')
    return JSON.stringify([key.companyId, key.customerType ?? 'all', key.feedEtag])
  }

  const evict = (at: number) => {
    for (const [key, entry] of entries) {
      if ('expiresAt' in entry && entry.expiresAt <= at) entries.delete(key)
    }
    // Oldest-first (Map insertion order) once still over the bound.
    while (entries.size >= maxEntries) {
      const oldest = entries.keys().next()
      if (oldest.done) break
      entries.delete(oldest.value)
    }
  }

  return {
    async load(key, loader) {
      const mapKey = keyOf(key)
      const at = now()
      const existing = entries.get(mapKey)
      if (existing && 'pending' in existing) {
        // Only a still-valid previous result can bypass an in-flight load.
        if (existing.previous && existing.previous.expiresAt > at) {
          return { offers: existing.previous.offers, cache: 'hit' }
        }
        return { offers: await existing.pending, cache: 'shared' }
      }

      const previous = existing && existing.expiresAt > at ? existing : undefined
      if (previous) {
        // Only renew busy keys. The first caller in the final seven seconds
        // after another recent hit pays for and awaits the entire read.
        const busy = previous.lastHitAt !== null && at - previous.lastHitAt <= RECENT_HIT_MS
        previous.lastHitAt = at
        if (!busy || ttlMs <= RENEW_AHEAD_MS || previous.expiresAt - at > RENEW_AHEAD_MS) {
          return { offers: previous.offers, cache: 'hit' }
        }
      }

      if (existing) entries.delete(mapKey)
      evict(at)
      const entry = { pending: Promise.resolve().then(loader), previous }
      entries.set(mapKey, entry)
      try {
        const offers = await entry.pending
        // A clear or eviction may have replaced this key while we waited.
        if (entries.get(mapKey) === entry) {
          entries.set(mapKey, { offers, expiresAt: now() + ttlMs, lastHitAt: null })
        }
        return { offers, cache: 'miss' }
      } catch (error) {
        if (entries.get(mapKey) === entry) entries.delete(mapKey)
        throw error
      }
    },
    clear() {
      entries.clear()
    },
    size() {
      return entries.size
    },
  }
}

export const publicContractOfferCache = createPublicContractOfferCache()
