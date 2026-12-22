import { mapWithConcurrency } from "@/lib/performance/mapWithConcurrency";
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { resolveContractStartDate } from '@/lib/customer-contracts/operationalDates'
import { isCanonicalUtiltsDecimal } from '@/lib/ediel/utilts/exactDecimal'
import { baseAmountsForComponents } from '@/lib/pricing/baseAmounts'
import { calculateBasePrice } from '@/lib/pricing/basePriceCalculator'
import { isConsumptionCorrectionVariableComponent } from '@/lib/pricing/consumptionCorrectionSettlement'
import { loadContractPriceSnapshot, normalizePricingSnapshot } from '@/lib/pricing/engine'
import { divideInvoiceDecimals, invoiceDecimal, invoiceSourceDecimal, roundInvoiceMoney } from '@/lib/pricing/exactInvoiceDecimal'
import { calculatePriceComponents } from '@/lib/pricing/priceComponentCalculator'
import { priceNumber } from '@/lib/pricing/priceNumber'
import { finalizePricingPreview } from '@/lib/pricing/pricePreviewBuilder'
import { resolveBasePriceSourceValues, resolvePricingConfiguration } from '@/lib/pricing/priceSourceResolver'
import { canonicalSwedishPriceArea, type BillingUnderlayInput } from '@/lib/pricing/types'

/** The agreed electricity price for the given months, without monthly, invoice or start fees. The same
 *  calculators as the invoice; a spot price is the month's mean and therefore approximate. Null when unknown. */
export async function previewEnergyOnlyCharge(input: {
  companyId: string
  contractId: string
  months: ReadonlyArray<{ month: string; kwh: string }>
}): Promise<{ incVat: number; approximate: boolean } | null> {
  if (input.months.length === 0) return null
  const { data, error } = await tenantSelect(input.companyId, 'customer_contracts',
    'id,customer_id,metering_point_id,contract_type,fixed_price_ore_per_kwh,contract_price_snapshot_id,price_area_used,actual_start_date,actual_start_at,starts_at').eq('id', input.contractId).maybeSingle()
  if (error) throw error
  const contract = data as unknown as Record<string, unknown> | null
  if (!contract) return null
  const pricingSnapshot = normalizePricingSnapshot({}, await loadContractPriceSnapshot(input.companyId, { contract_id: input.contractId, contract_price_snapshot_id: contract.contract_price_snapshot_id }))
  const priceArea = canonicalSwedishPriceArea(contract.price_area_used ?? pricingSnapshot?.price_area)
  if (!pricingSnapshot || !priceArea) return null
  const fixedOre = priceNumber(contract.fixed_price_ore_per_kwh)
  // A discount for a number of months and a price that starts with the supply need the start date, as on the invoice.
  const activeFrom = resolveContractStartDate(contract, 'pricing')
  const rounding = 'invoice_decimal_v1' as const

  const parts = await mapWithConcurrency([...input.months], 4, async ({ month, kwh }) => {
    const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10)
    const underlay: BillingUnderlayInput = {
      companyId: input.companyId, customerId: String(contract.customer_id), meteringPointId: String(contract.metering_point_id), contractId: input.contractId,
      pricePlanVersionId: typeof pricingSnapshot.price_plan_version_id === 'string' ? pricingSnapshot.price_plan_version_id : null,
      priceArea, quantityKwh: Number(kwh), exactQuantityKwh: isCanonicalUtiltsDecimal(kwh) ? kwh : undefined, activeFrom, energyDirection: 'consumption', settlementType: 'invoice', periodStart: activeFrom?.slice(0, 7) === month ? activeFrom : `${month}-01`, periodEnd: last, pricingSnapshot,
    }
    const config = await resolvePricingConfiguration({ companyId: input.companyId, underlay, contract, rounding })
    const approximate = config.baseComponents.some((component) => (component.sourceType === 'spot' || component.sourceType === 'portfolio') && component.weightPercent > 0)
    const sourceValues = await resolveBasePriceSourceValues({
      companyId: input.companyId, priceArea, billingMonth: month, pricePlanVersionId: underlay.pricePlanVersionId, fixedSekPerKwh: fixedOre === null ? null : fixedOre / 100, purpose: 'quote_preview', rounding,
    })
    if (fixedOre !== null) {
      sourceValues.exactFixedSekPerKwh = divideInvoiceDecimals(invoiceSourceDecimal(contract.fixed_price_ore_per_kwh, fixedOre), invoiceDecimal(100))
    }
    const base = calculateBasePrice({ underlay, components: config.baseComponents, sourceValues, rounding })
    const component = calculatePriceComponents({
      underlay, components: config.priceComponents.filter(isConsumptionCorrectionVariableComponent), ...baseAmountsForComponents(base.lines),
      rounding, vatRate: config.vatRate, startSortOrder: 100,
    })
    if (base.errors.length || component.errors.length) return null
    const { totalIncVat } = finalizePricingPreview({ billingUnderlayId: null, lines: [...base.lines, ...component.lines], warnings: [], errors: [], vatRate: config.vatRate, rounding })
    return { totalIncVat, approximate }
  })
  // One month that cannot be priced leaves the whole amount unknown.
  if (parts.some((part) => part === null)) return null
  const priced = parts.filter((part) => part !== null)
  const incVat = priced.reduce((sum, part) => sum + part.totalIncVat, 0)
  return { incVat: roundInvoiceMoney(incVat), approximate: priced.some((part) => part.approximate) }
}
