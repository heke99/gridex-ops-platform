import { RENEWAL_PRICE_SNAPSHOT_SOURCE, OLD_PRICE_CONTINUED_SNAPSHOT_SOURCE, TERMS_CHANGE_PRICE_SNAPSHOT_SOURCE } from '@/lib/contract-renewals/renewalPrice'
import { priceNumber } from '@/lib/pricing/priceNumber'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

// A renewed contract keeps its signed row unchanged: the price after the binding end is its own price version
// (contract_price_snapshots, 20261231820000 and 20261231880000), and so is the price after a notice about changed terms
// (20261231996400). Whatever shows the contract's price or type reads the
// version that applies: an invoice the one its underlay was priced with, My pages the one that applies today.

type Row = Record<string, unknown>
// On the same day a continued old price replaced the decided one, and a terms change is built on either.
const SOURCES = [RENEWAL_PRICE_SNAPSHOT_SOURCE, OLD_PRICE_CONTINUED_SNAPSHOT_SOURCE, TERMS_CHANGE_PRICE_SNAPSHOT_SOURCE]
const isRow = (value: unknown): value is Row => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null

/** The amount the version's one active price row of a kind holds (the same rows as terms_change_price_part_v1). */
function componentAmount(rows: unknown, unit: string, codes: string[]): number | null {
  const found = (Array.isArray(rows) ? rows.filter(isRow) : []).filter(row => row.unit === unit && (row.status ?? 'active') === 'active'
    && (codes.includes(String(row.component_code)) || codes.includes(String(row.component_type))))
  return found.length === 1 ? priceNumber(found[0].amount) : null
}

/** Only columns the row was read with: a missing column stays missing. */
const withTerms = <T extends object>(contract: T, terms: Row): T =>
  ({ ...contract, ...Object.fromEntries(Object.entries(terms).filter(([column]) => Object.hasOwn(contract, column))) })

/** The price after a changed-terms notice: every price row stands in the version, but only the changed amounts as scalars. */
function withChangedTerms<T extends object>(contract: T, pricing: Row): T {
  const fixed = (Array.isArray(pricing.base_price_components_snapshot) ? pricing.base_price_components_snapshot.filter(isRow) : [])
    .filter(row => row.source_type === 'fixed').map(row => priceNumber(row.fixed_price_sek_per_kwh))
  const markup = componentAmount(pricing.price_components_snapshot, 'ore_per_kwh', ['spot_markup', 'markup', 'markup_ore_per_kwh']) ?? priceNumber(pricing.spot_markup_ore_per_kwh)
  const terms: Row = {
    fixed_price_ore_per_kwh: fixed.length === 1 && fixed[0] !== null ? Math.round(fixed[0] * 1_000_000) / 10_000 : priceNumber(pricing.fixed_price_ore_per_kwh),
    monthly_fee_sek: componentAmount(pricing.price_components_snapshot, 'sek_month', ['monthly_fee', 'fixed_monthly_fee']) ?? priceNumber(pricing.monthly_fee_sek),
    spot_markup_ore_per_kwh: markup,
  }
  const type = text(pricing.contract_type)
  if (pricing.after_binding_price === true) {
    // The price after the binding period stated its own complete prices: what it does not have, the contract no longer has.
    if (type && type !== 'fixed' && type !== 'mixed') terms.fixed_price_ore_per_kwh = null
    return withTerms(contract, { ...terms, markup_ore_per_kwh: null,
      variable_fee_ore_per_kwh: componentAmount(pricing.price_components_snapshot, 'ore_per_kwh', ['variable_fee']), ...(type ? { contract_type: type } : {}) })
  }
  return withTerms(contract, { ...Object.fromEntries(Object.entries(terms).filter(([, value]) => value !== null)), ...(markup === null ? {} : { markup_ore_per_kwh: null }) })
}

/** The contract row with the price and type of a later price version. Any other price version leaves it as signed. */
export function contractWithPeriodPrice<T extends object>(contract: T, pricing: unknown): T {
  if (isRow(pricing) && pricing.source === TERMS_CHANGE_PRICE_SNAPSHOT_SOURCE && text(pricing.terms_change_price_id)) return withChangedTerms(contract, pricing)
  if (!isRow(pricing) || ![RENEWAL_PRICE_SNAPSHOT_SOURCE, OLD_PRICE_CONTINUED_SNAPSHOT_SOURCE].includes(String(pricing.source)) || !text(pricing.renewal_decision_id)) return contract
  const type = text(pricing.contract_type)
  if (!type) return contract
  // A continued price and a mix carry on the contract's own fees, kept as price components in the version.
  const keepsFees = pricing.source === OLD_PRICE_CONTINUED_SNAPSHOT_SOURCE || type === 'mixed'
  const terms: Row = { contract_type: type, fixed_price_ore_per_kwh: priceNumber(pricing.fixed_price_ore_per_kwh) }
  for (const [column, value] of Object.entries({
    monthly_fee_sek: priceNumber(pricing.monthly_fee_sek), spot_markup_ore_per_kwh: priceNumber(pricing.spot_markup_ore_per_kwh),
    markup_ore_per_kwh: null, variable_fee_ore_per_kwh: null,
  })) if (value !== null || !keepsFees) terms[column] = value
  return withTerms(contract, terms)
}

/** The price version an issued invoice's underlay was priced with. */
export async function readInvoicePeriodPricing(companyId: string, invoiceId: string): Promise<Row | null> {
  const invoice = await tenantSelect(companyId, 'customer_invoices', 'billing_underlay_id').eq('id', invoiceId).maybeSingle()
  if (invoice.error) throw invoice.error
  const underlayId = text((invoice.data as Row | null)?.billing_underlay_id)
  if (!underlayId) return null
  const underlay = await tenantSelect(companyId, 'billing_underlays', 'pricing_snapshot').eq('id', underlayId).maybeSingle()
  if (underlay.error) throw underlay.error
  const pricing = (underlay.data as Row | null)?.pricing_snapshot
  return isRow(pricing) ? pricing : null
}

/** Contracts of one company as they apply today: a renewal or changed price that has taken effect is shown. */
export async function withCurrentRenewalPrice<T extends object>(companyId: string, contracts: T[], now = new Date()): Promise<T[]> {
  const ids = [...new Set(contracts.map(row => text((row as Row).id)).filter((id): id is string => id !== null))]
  if (!ids.length) return contracts
  const { data, error } = await tenantSelect(companyId, 'contract_price_snapshots', 'contract_id,source,snapshot_json')
    .in('contract_id', ids).in('source', SOURCES)
  if (error) throw error
  const today = stockholmDateForInstant(now.toISOString())
  const current = new Map<string, Row>()
  for (const row of (data ?? []) as unknown as Row[]) {
    const id = text(row.contract_id), pricing = isRow(row.snapshot_json) ? row.snapshot_json : null
    const from = text(pricing?.effective_on)
    if (!id || !pricing || !from || from > today) continue
    const earlier = current.get(id)
    if (!earlier || from > String(earlier.effective_on)
      || (from === earlier.effective_on && SOURCES.indexOf(String(pricing.source)) > SOURCES.indexOf(String(earlier.source)))) current.set(id, pricing)
  }
  return contracts.map(row => contractWithPeriodPrice(row, current.get(String((row as Row).id))))
}
