import { RENEWAL_PRICE_SNAPSHOT_SOURCE, OLD_PRICE_CONTINUED_SNAPSHOT_SOURCE } from '@/lib/contract-renewals/renewalPrice'
import { priceNumber } from '@/lib/pricing/priceNumber'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

// A renewed contract keeps its signed row unchanged: the price after the binding end is its own price version
// (contract_price_snapshots, 20261222820000 and 20261222880000). Whatever shows the contract's price or type reads the
// version that applies: an invoice the one its underlay was priced with, My pages the one that applies today.

type Row = Record<string, unknown>
const SOURCES = [RENEWAL_PRICE_SNAPSHOT_SOURCE, OLD_PRICE_CONTINUED_SNAPSHOT_SOURCE]
const isRow = (value: unknown): value is Row => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null

/** The contract row with the price and type of a renewal's price version. Any other price version leaves it as signed. */
export function contractWithPeriodPrice<T extends object>(contract: T, pricing: unknown): T {
  if (!isRow(pricing) || !SOURCES.includes(String(pricing.source)) || !text(pricing.renewal_decision_id)) return contract
  const type = text(pricing.contract_type)
  if (!type) return contract
  // A continued price and a mix carry on the contract's own fees, kept as price components in the version.
  const keepsFees = pricing.source === OLD_PRICE_CONTINUED_SNAPSHOT_SOURCE || type === 'mixed'
  const terms: Row = { contract_type: type, fixed_price_ore_per_kwh: priceNumber(pricing.fixed_price_ore_per_kwh) }
  for (const [column, value] of Object.entries({
    monthly_fee_sek: priceNumber(pricing.monthly_fee_sek), spot_markup_ore_per_kwh: priceNumber(pricing.spot_markup_ore_per_kwh),
    markup_ore_per_kwh: null, variable_fee_ore_per_kwh: null,
  })) if (value !== null || !keepsFees) terms[column] = value
  // Only columns the row was read with: a missing column stays missing.
  return { ...contract, ...Object.fromEntries(Object.entries(terms).filter(([column]) => Object.hasOwn(contract, column))) }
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

/** Contracts of one company as they apply today: a renewal whose price has taken effect shows that price. */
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
    // The later version; on the same day a continued old price replaced the decided one.
    if (!earlier || from > String(earlier.effective_on)
      || (from === earlier.effective_on && pricing.source === OLD_PRICE_CONTINUED_SNAPSHOT_SOURCE)) current.set(id, pricing)
  }
  return contracts.map(row => contractWithPeriodPrice(row, current.get(String((row as Row).id))))
}
