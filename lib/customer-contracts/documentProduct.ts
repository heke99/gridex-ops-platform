/**
 * Plan 20261219 avtalsmallar, step D: which contract template product a customer
 * contract is printed with. The template catalogue (step A) has one template per
 * company product key and customer kind; this module decides the product key from
 * the contract type and the price snapshot the contract was bound to.
 *
 * Single-type contracts map directly. A mixed or portfolio contract maps on the
 * mix weights in the snapshot (the agreed shares), never on live offer fields:
 *   - spot + fixed            → mixpris_fast
 *   - spot + portfolio        → mixpris_forvaltat
 *   - 100 % portfolio         → portfoljpris (owner request 2026-12-20)
 *   - spot + fixed + portfolio, or any other mix without a spot share → no template.
 * A contract without a template returns `key: null` and a Swedish reason that the
 * sending step shows instead of sending.
 *
 * The product keys are the template registry's (lib/contract-documents/registry.ts), so the
 * key decided here is always one the template catalogue and its CHECK constraint accept.
 */
import type { ContractDocumentProductKey } from '@/lib/contract-documents/registry'

export { CONTRACT_DOCUMENT_PRODUCT_KEYS, type ContractDocumentProductKey } from '@/lib/contract-documents/registry'

export type ContractDocumentProduct =
  | { key: ContractDocumentProductKey; reason: null }
  | { key: null; reason: string }

/** Mix weights in percent (0..100) as agreed in the price snapshot; null when not stated. */
export type ContractDocumentMixShares = {
  spotPercent: number | null
  portfolioPercent: number | null
  fixedPercent: number | null
  /** Where the shares were read: the snapshot's mix object, the snapshot row columns or the base components. */
  source: 'portfolio_method' | 'mix' | 'snapshot_columns' | 'base_components' | null
}

const SINGLE_TYPE_PRODUCTS: Readonly<Record<string, ContractDocumentProductKey>> = {
  fixed: 'fastpris',
  variable_hourly: 'timpris',
  hourly_spot: 'timpris',
  variable_quarterly: 'kvartspris',
  variable_monthly: 'rorligt_manadspris',
  variable: 'rorligt_manadspris',
  variable_spot: 'rorligt_manadspris',
  spot: 'rorligt_manadspris',
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function percent(value: unknown): number | null {
  const number = typeof value === 'string' && value.trim() ? Number(value.replace(',', '.')) : value
  return typeof number === 'number' && Number.isFinite(number) && number >= 0 && number <= 100 ? number : null
}

function sharesFrom(record: Record<string, unknown> | null): Omit<ContractDocumentMixShares, 'source'> | null {
  if (!record) return null
  const shares = {
    spotPercent: percent(record.spot_weight_percent),
    portfolioPercent: percent(record.portfolio_weight_percent),
    fixedPercent: percent(record.fixed_weight_percent),
  }
  return shares.spotPercent === null && shares.portfolioPercent === null && shares.fixedPercent === null ? null : shares
}

function sharesFromBaseComponents(components: unknown): Omit<ContractDocumentMixShares, 'source'> | null {
  if (!Array.isArray(components)) return null
  const weights: Record<'spot' | 'portfolio' | 'fixed', number | null> = { spot: null, portfolio: null, fixed: null }
  for (const component of components) {
    if (!isObject(component)) continue
    const type = component.source_type ?? component.sourceType
    if (type !== 'spot' && type !== 'portfolio' && type !== 'fixed') continue
    const weight = percent(component.weight_percent ?? component.weightPercent)
    if (weight === null) continue
    // A fixed share is stored once per price area with the same weight: never add areas up.
    weights[type] = Math.max(weights[type] ?? 0, weight)
  }
  if (weights.spot === null && weights.portfolio === null && weights.fixed === null) return null
  return { spotPercent: weights.spot ?? 0, portfolioPercent: weights.portfolio ?? 0, fixedPercent: weights.fixed ?? 0 }
}

/**
 * The agreed mix weights. `snapshot` is a contract_price_snapshots row (its typed
 * weight columns and snapshot_json) or a snapshot JSON object. Read order: the
 * portfolio method's mix_shares, a legacy `mix` object, the typed weight columns,
 * then the base components (the billing resolver's own source).
 */
export function contractDocumentMixShares(snapshot: Record<string, unknown> | null | undefined): ContractDocumentMixShares {
  const json = isObject(snapshot?.snapshot_json) ? snapshot.snapshot_json : null
  const layers = [json, snapshot ?? null].filter(isObject)
  for (const layer of layers) {
    const method = isObject(layer.portfolio_method) ? layer.portfolio_method : null
    const fromMethod = sharesFrom(isObject(method?.mix_shares) ? method.mix_shares : null)
    if (fromMethod) return { ...fromMethod, source: 'portfolio_method' }
    const fromMix = sharesFrom(isObject(layer.mix) ? layer.mix : null)
    if (fromMix) return { ...fromMix, source: 'mix' }
  }
  for (const layer of layers) {
    const fromColumns = sharesFrom(layer)
    if (fromColumns) return { ...fromColumns, source: 'snapshot_columns' }
  }
  for (const layer of layers) {
    const fromBase = sharesFromBaseComponents(layer.base_price_components_snapshot ?? layer.base_price_components ?? layer.base_components)
    if (fromBase) return { ...fromBase, source: 'base_components' }
  }
  return { spotPercent: null, portfolioPercent: null, fixedPercent: null, source: null }
}

function positive(value: number | null): boolean {
  return value !== null && value > 0
}

function mixProduct(contractType: 'mixed' | 'portfolio', shares: ContractDocumentMixShares): ContractDocumentProduct {
  if (shares.source === null) {
    return { key: null, reason: 'Prissnapshoten saknar andelar för rörligt, fast och förvaltat pris.' }
  }
  const spot = positive(shares.spotPercent)
  const fixed = positive(shares.fixedPercent)
  const portfolio = positive(shares.portfolioPercent)
  if (spot && fixed && portfolio) {
    return { key: null, reason: 'Avtalet blandar rörligt, fast och förvaltat pris; blandningen stöds inte av mallarna.' }
  }
  if (!spot) {
    // The whole consumption is priced through the managed portfolio (Portföljpris).
    if (portfolio && !fixed) {
      if (shares.portfolioPercent === 100) return { key: 'portfoljpris', reason: null }
      return {
        key: null,
        reason: `Den förvaltade andelen är ${String(shares.portfolioPercent).replace('.', ',')} %, inte 100 %, och avtalet saknar rörlig och fast andel; andelarna stöds inte av mallarna.`,
      }
    }
    return {
      key: null,
      reason: contractType === 'portfolio'
        ? 'Förvaltat pris utan rörlig andel har ingen avtalsmall.'
        : 'Ett mixavtal utan rörlig andel har ingen avtalsmall.',
    }
  }
  if (contractType === 'portfolio') {
    if (fixed) return { key: null, reason: 'Ett förvaltat avtal med fast andel har ingen avtalsmall.' }
    if (!portfolio) return { key: null, reason: 'Ett förvaltat avtal utan förvaltad andel har ingen avtalsmall.' }
    return { key: 'mixpris_forvaltat', reason: null }
  }
  if (fixed) return { key: 'mixpris_fast', reason: null }
  if (portfolio) return { key: 'mixpris_forvaltat', reason: null }
  return { key: null, reason: 'Ett mixavtal med bara rörlig andel har ingen avtalsmall; använd rörligt månadspris.' }
}

/** The template product for a contract, from its stored type and bound price snapshot. */
export function contractDocumentProductKey(
  contract: { contract_type?: string | null } | null | undefined,
  snapshot: Record<string, unknown> | null | undefined,
): ContractDocumentProduct {
  const contractType = typeof contract?.contract_type === 'string' ? contract.contract_type.trim() : ''
  if (!contractType) return { key: null, reason: 'Avtalet saknar avtalstyp.' }
  const single = SINGLE_TYPE_PRODUCTS[contractType]
  if (single) return { key: single, reason: null }
  if (contractType === 'mixed' || contractType === 'portfolio') {
    return mixProduct(contractType, contractDocumentMixShares(snapshot))
  }
  if (contractType === 'manual_override') {
    return { key: null, reason: 'Ett manuellt avtal utan prismodell har ingen avtalsmall.' }
  }
  return { key: null, reason: `Avtalstypen ${contractType} har ingen avtalsmall.` }
}
