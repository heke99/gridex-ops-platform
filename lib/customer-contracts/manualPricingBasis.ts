// Underlaget som ett avtal med handskrivet pris behöver för att kunna skickas för underskrift.
// Samma regler som prislistan: upplösningen följer av avtalstypen och priset gäller kundens elområde. Inget pris hittas på.
import type { MixedInterval } from '@/lib/customer-contracts/mixedInterval'
import { isSwedishPriceArea, type SwedishPriceArea } from '@/lib/pricing/fixedAreaPricing'

export const FIXED_PRICE_AREA_REQUIRED_MESSAGE = 'Välj elområde (SE1–SE4). Ett fast pris gäller i kundens elområde.'
export const CONTRACT_PRICE_AREA_REQUIRED_MESSAGE = 'Elområde saknas. Välj en anläggning eller mätpunkt som har elområde SE1–SE4. Ett fast pris gäller i kundens elområde.'
export const FIXED_PRICE_POSITIVE_MESSAGE = 'Det fasta priset måste vara större än 0 öre/kWh.'
export const SHARES_MISSING_MESSAGE = 'Ett eget portfölj- eller mixavtal kan inte skickas för underskrift, eftersom portföljens andelar saknas. Välj ett avtal från prislistan eller en annan avtalstyp.'
export const OWN_FEE_LINES_MESSAGE = 'Ett avtal med handskrivet pris kan inte skickas för underskrift med egna tillägg. Ta bort tilläggen eller välj ett avtal från prislistan där de ingår.'
export const OWN_FEE_LINES_DRAFT_MESSAGE = 'Avtalet har egna tillägg och kan inte skickas för underskrift. Det går inte att rätta i det här avtalet. Skapa ett nytt avtal utan tilläggen, eller välj ett avtal från prislistan där de ingår.'

const SPOT_TYPES = new Set(['spot', 'variable_monthly', 'variable_hourly', 'variable_quarterly'])

/** Null när uppgiften saknas, aldrig en gissning: mixavtal kräver ett uttryckligt val. */
export function contractIntervalResolution(contractType: string | null | undefined, mixedInterval?: MixedInterval | null): string | null {
  switch (contractType) {
    case 'variable_hourly': return 'hourly'
    case 'variable_quarterly': return 'quarterly'
    case 'variable_monthly': case 'spot': return 'monthly'
    case 'fixed': case 'portfolio': return contractType
    case 'mixed': return mixedInterval ?? null
    default: return null
  }
}

export function toPriceArea(value: unknown): SwedishPriceArea | null {
  const area = String(value ?? '').trim().toUpperCase()
  return isSwedishPriceArea(area) ? area : null
}

/** Prisraden har samma form som när ett redan undertecknat avtal läses in. */
export function manualBaseComponents(input: { contractType: string | null | undefined; fixedPriceOrePerKwh?: number | null; priceAreas: unknown[] }): Array<Record<string, unknown>> {
  const areas = [...new Set(input.priceAreas.map(toPriceArea).filter((area): area is SwedishPriceArea => area !== null))]
  if (input.contractType === 'fixed') {
    const price = input.fixedPriceOrePerKwh
    if (price == null || !Number.isFinite(price) || price <= 0) return []
    return areas.map(area => ({ source_type: 'fixed', label: 'Fast pris', weight_percent: 100, fixed_price_sek_per_kwh: Math.round(price * 1e6) / 1e8, price_area: area }))
  }
  if (!input.contractType || !SPOT_TYPES.has(input.contractType)) return []
  return areas.map(area => ({ source_type: 'spot', label: 'Spot', weight_percent: 100, price_area: area }))
}

type Amount = number | null | undefined
export type ManualFees = {
  monthlyFeeSek?: Amount; invoiceFeeSek?: Amount; spotMarkupOrePerKwh?: Amount; variableFeeOrePerKwh?: Amount
  greenFeeMode?: string | null; greenFeeValue?: Amount; startFeeSek?: Amount; adminFeeSek?: Amount; breakFeeSek?: Amount
}

/** Avgifterna som skrevs in, rad för rad som när ett undertecknat avtal läses in. Annars saknas de i det kunden skriver under. */
export function manualPriceComponents(fees: ManualFees): Array<Record<string, unknown>> {
  const greenMonthly = fees.greenFeeMode === 'sek_month'
  const rows: Array<[string, Amount, string, string, string, number, Record<string, string>?]> = [
    ['monthly_fee', fees.monthlyFeeSek, 'sek_month', 'per_month', 'Månadsavgift', 100],
    ['invoice_fee', fees.invoiceFeeSek, 'sek_invoice', 'per_invoice', 'Fakturaavgift', 110],
    ['spot_markup', fees.spotMarkupOrePerKwh, 'ore_per_kwh', 'per_kwh', 'Påslag', 130],
    ['variable_fee', fees.variableFeeOrePerKwh, 'ore_per_kwh', 'per_kwh', 'Rörlig avgift', 140],
    ['green_energy_fee', (fees.greenFeeMode ?? 'none') === 'none' ? null : fees.greenFeeValue, greenMonthly ? 'sek_month' : 'ore_per_kwh', greenMonthly ? 'per_month' : 'per_kwh', 'Grönt el-tillägg', 150],
    ['start_fee', fees.startFeeSek, 'sek_contract', 'fixed_once', 'Startavgift', 170, { lifecycle: 'once_per_contract', event: 'contract_started' }],
    ['administration_fee', fees.adminFeeSek, 'sek_contract', 'fixed_once', 'Administrativ avgift', 180, { lifecycle: 'once_per_contract', event: 'contract_started' }],
    ['break_fee', fees.breakFeeSek, 'sek_event', 'event_only', 'Brytavgift', 190, { lifecycle: 'event_only', event: 'early_termination' }],
  ]
  return rows.filter(([, amount]) => amount != null).map(([code, amount, unit, calculation, name, priority, metadata]) => ({
    component_code: code, component_type: 'fee', name, unit, amount, calculation_type: calculation, vat_applicable: true, invoice_line_visible: true,
    website_card_visible: true, calculation_inclusion: 'included', priority, metadata: metadata ?? {},
  }))
}

/**
 * Egna tillägg är fri text utan säker enhet. Med sådana, eller utan prisrad, lämnas underlaget tomt, så att avtalet inte kan skickas utan dem.
 */
export function manualPricingBasis(input: ManualFees & { contractType: string | null | undefined; mixedInterval?: MixedInterval | null; fixedPriceOrePerKwh?: number | null; priceArea: unknown; optionalFeeLines?: unknown[] | null }) {
  const resolution = contractIntervalResolution(input.contractType, input.mixedInterval)
  const components = manualBaseComponents({ ...input, priceAreas: [input.priceArea] })
  const { contractType } = input
  // Utan prisrad får underlaget inte se färdigt ut. Då nekas avtalet tills elområdet finns. Mixavtalets val behålls.
  if (!contractType || !components.length || input.optionalFeeLines?.length) return contractType === 'mixed' && resolution ? { interval_resolution: resolution } : {}
  return {
    pricing_model: SPOT_TYPES.has(contractType) ? 'spot' : contractType,
    ...(resolution ? { interval_resolution: resolution } : {}),
    base_components: components,
    price_components: manualPriceComponents(input),
  }
}

/** Det som måste finnas innan ett avtal med handskrivet pris sparas. */
export function manualPricingGaps(input: { contractType: string | null | undefined; fixedPriceOrePerKwh?: number | null; priceArea: unknown; sendForSigning: boolean; optionalFeeLines?: unknown[] | null }) {
  const fixed = input.contractType === 'fixed'
  return {
    ...(fixed && !toPriceArea(input.priceArea) ? { priceArea: true as const } : {}),
    ...(fixed && input.fixedPriceOrePerKwh != null && input.fixedPriceOrePerKwh <= 0 ? { fixedPrice: FIXED_PRICE_POSITIVE_MESSAGE } : {}),
    ...(input.sendForSigning && (input.contractType === 'portfolio' || input.contractType === 'mixed') ? { contractType: SHARES_MISSING_MESSAGE } : {}),
    ...(input.sendForSigning && input.optionalFeeLines?.length ? { optionalFeeLines: OWN_FEE_LINES_MESSAGE } : {}),
  }
}
