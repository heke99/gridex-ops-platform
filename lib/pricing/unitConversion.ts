import type { PriceComponent } from '@/lib/pricing/types'

export type NormalizedPricingUnit =
  | 'ore_per_kwh'
  | 'sek_per_kwh'
  | 'sek_month'
  | 'sek_invoice'
  | 'sek_once'
  | 'percentage'
  | 'unknown'

function normalizeText(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value
    .trim()
    .toLowerCase()
    .replace(/å/g, 'a')
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/\s+/g, '')
}

function normalizeSingleUnit(value: unknown): NormalizedPricingUnit | null {
  const normalized = normalizeText(value)
  if (!normalized) return null

  if (
    [
      'ore_per_kwh',
      'ore/kwh',
      'oreperkwh',
      'oere_per_kwh',
      'oere/kwh',
      'oereperkwh',
      'oreperkw',
    ].includes(normalized) ||
    normalized.includes('ore_per_kwh') ||
    normalized.includes('ore/kwh') ||
    normalized.includes('oere/kwh')
  ) {
    return 'ore_per_kwh'
  }

  if (
    [
      'sek_per_kwh',
      'sek/kwh',
      'kr/kwh',
      'krperkwh',
      'sekperkwh',
      'kronorperkwh',
    ].includes(normalized) ||
    normalized.includes('sek_per_kwh') ||
    normalized.includes('kr/kwh') ||
    normalized.includes('sek/kwh')
  ) {
    return 'sek_per_kwh'
  }

  if (
    [
      'sek_month',
      'sek_per_month',
      'kr/man',
      'kr/month',
      'kr/manad',
      'sek/manad',
      'sek/month',
      'fixed_monthly',
      'permonth',
    ].includes(normalized) ||
    normalized.includes('sek_month') ||
    normalized.includes('fixed_monthly') ||
    normalized.includes('kr/manad')
  ) {
    return 'sek_month'
  }

  if (
    [
      'sek_invoice',
      'sek_per_invoice',
      'kr/faktura',
      'kr/invoice',
      'invoice_fee',
      'perinvoice',
    ].includes(normalized) ||
    normalized.includes('sek_invoice') ||
    normalized.includes('kr/faktura') ||
    normalized.includes('invoice_fee')
  ) {
    return 'sek_invoice'
  }

  if ([
    'sek_once',
    'sek',
    'kr',
    'fixed_once',
    'one_time',
    'engangsbelopp',
  ].includes(normalized) || normalized.includes('fixed_once')) {
    return 'sek_once'
  }

  if (normalized === '%' || normalized === 'percent' || normalized === 'percentage' || normalized.includes('percent')) {
    return 'percentage'
  }

  return null
}

export function normalizePricingUnit(input: {
  unit?: string | null
  calculationType?: string | null
  componentType?: string | null
}): NormalizedPricingUnit {
  // Explicit unit from admin/customer price setup is source of truth.
  // calculationType and componentType are legacy fallbacks only.
  return (
    normalizeSingleUnit(input.unit) ??
    normalizeSingleUnit(input.calculationType) ??
    normalizeSingleUnit(input.componentType) ??
    'unknown'
  )
}

export function normalizePricingUnitForComponent(input: {
  unit?: string | null
  calculationType?: string | null
  componentType?: string | null
}): NormalizedPricingUnit {
  const unit = normalizePricingUnit(input)
  const componentType = normalizeText(input.componentType)
  const calculationType = normalizeText(input.calculationType)

  // Legacy rows often stored fixed monthly fees as plain SEK. For billing and customer-facing
  // copy, fixed monthly components must be interpreted as SEK per billing month.
  if (unit === 'sek_once' && (componentType.includes('monthly') || calculationType === 'fixed_monthly')) {
    return 'sek_month'
  }

  if (unit === 'sek_once' && (componentType.includes('invoice') || calculationType === 'fixed_invoice')) {
    return 'sek_invoice'
  }

  return unit
}

/** Units the price calculation handles by name although they have no normalized form of their own. */
const CALCULATED_UNITS = new Set(['sek_site_month', 'sek_year', 'sek_event', 'sek_contract', 'percent_of_spot'])

/**
 * Unit guard (contract plan row 4): why the amount cannot be priced in its stated unit, or null.
 * A unit is never guessed: 50 "kr/MWh" read as 50 kr/kWh would be charged a thousand times over.
 */
export function pricingUnitProblem(component: PriceComponent): string | null {
  const stated = component.unit?.trim() || null
  // Rows without a unit carry their calculation type in the unit field (snapshotComponents.ts).
  const explicit = stated && stated !== component.calculationType ? stated : null
  const unit = normalizePricingUnitForComponent(component)
  const perKwh = unit === 'ore_per_kwh' || unit === 'sek_per_kwh'
  const type = component.calculationType
  if (explicit && !normalizeSingleUnit(explicit) && !CALCULATED_UNITS.has(explicit.toLowerCase())) {
    return `Enheten "${explicit}" känns inte igen. Rätta enheten i prisversionen innan fakturan beräknas.`
  }
  if ((type === 'per_kwh' || type === 'discount_per_kwh') && !perKwh && !(unit === 'percentage' && type === 'per_kwh')) {
    return explicit
      ? `Priset per kWh har enheten "${displayPricingUnit(unit)}". Ange öre/kWh eller kr/kWh i prisversionen.`
      : 'Priset per kWh saknar enhet. Ange öre/kWh eller kr/kWh i prisversionen.'
  }
  if (type === 'discount_fixed' && explicit && (perKwh || unit === 'percentage')) {
    return `En rabatt i kronor har enheten "${displayPricingUnit(unit)}". Rätta enheten eller rabattypen i prisversionen.`
  }
  return null
}

export function sekPerKwhFromComponent(component: PriceComponent): number {
  const unit = normalizePricingUnitForComponent({
    unit: component.unit,
    calculationType: component.calculationType,
    componentType: component.componentType,
  })

  if (unit === 'ore_per_kwh') return component.amount / 100
  return component.amount
}

export function displayPricingUnit(unit: NormalizedPricingUnit): string {
  if (unit === 'ore_per_kwh') return 'öre/kWh'
  if (unit === 'sek_per_kwh') return 'kr/kWh'
  if (unit === 'sek_month') return 'kr/månad'
  if (unit === 'sek_invoice') return 'kr/faktura'
  if (unit === 'sek_once') return 'kr'
  if (unit === 'percentage') return '%'
  return 'okänd enhet'
}

export function calculationTypeForPricingUnit(unit: string | null | undefined): string {
  const normalized = normalizePricingUnit({ unit })
  if (normalized === 'ore_per_kwh' || normalized === 'sek_per_kwh') return 'per_kwh'
  if (normalized === 'sek_month') return 'fixed_monthly'
  if (normalized === 'percentage') return 'percentage'
  return 'fixed_once'
}
