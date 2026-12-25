import type { ContractOfferRow } from '@/lib/customer-contracts/types'

// Send the form just the displayed area amounts, never the commercial snapshot.
// Null denotes an older flat price. A map with no match must not fall back to it.
export function intakeAreaPrices(offer: Pick<ContractOfferRow, 'contract_type' | 'commercial_snapshot'>) {
  const snapshot = offer.commercial_snapshot
  if (offer.contract_type !== 'fixed' || !snapshot) return null
  const bases = snapshot.base_price_components_snapshot ?? snapshot.base_components
  if (!Array.isArray(bases)) return null
  const prices: Record<string, number | null> = {}
  let scoped = false, flat = false
  for (const b of bases) {
    if (b?.source_type !== 'fixed') continue
    const code = String(b.price_area ?? '').toUpperCase()
    if (!code) { flat = true; continue }
    scoped = true
    if (!/^SE[1-4]$/.test(code)) continue
    const amount = String(b.fixed_price_sek_per_kwh)
    // Move the decimal point without making 1.15 SEK into 114.999... öre.
    const ore = /^-?\d+(\.\d+)?$/.test(amount) ? Number(amount + 'e2') : NaN
    prices[code] = Object.hasOwn(prices, code) || !Number.isFinite(ore) ? null : ore
  }
  if (!scoped) return null
  return flat ? {} : prices
}
