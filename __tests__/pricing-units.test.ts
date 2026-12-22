import { describe, expect, it } from 'vitest'
import {
  calculationTypeForPricingUnit,
  displayPricingUnit,
  normalizePricingUnit,
  normalizePricingUnitForComponent,
  sekPerKwhFromComponent,
} from '@/lib/pricing/unitConversion'
import { calculatePriceComponents } from '@/lib/pricing/priceComponentCalculator'
import type { BillingUnderlayInput, PriceComponent } from '@/lib/pricing/types'

describe('normalizePricingUnit', () => {
  it('normalizes öre/kWh spellings', () => {
    expect(normalizePricingUnit({ unit: 'ore_per_kwh' })).toBe('ore_per_kwh')
    expect(normalizePricingUnit({ unit: 'öre/kWh' })).toBe('ore_per_kwh')
    expect(normalizePricingUnit({ unit: 'ÖRE/KWH' })).toBe('ore_per_kwh')
  })

  it('normalizes SEK/kWh spellings', () => {
    expect(normalizePricingUnit({ unit: 'sek_per_kwh' })).toBe('sek_per_kwh')
    expect(normalizePricingUnit({ unit: 'kr/kWh' })).toBe('sek_per_kwh')
  })

  it('normalizes monthly and invoice units', () => {
    expect(normalizePricingUnit({ unit: 'kr/månad' })).toBe('sek_month')
    expect(normalizePricingUnit({ unit: 'sek_month' })).toBe('sek_month')
    expect(normalizePricingUnit({ unit: 'kr/faktura' })).toBe('sek_invoice')
  })

  it('falls back to calculationType and componentType for legacy rows', () => {
    expect(normalizePricingUnit({ unit: null, calculationType: 'fixed_monthly' })).toBe('sek_month')
    expect(normalizePricingUnit({ unit: null, calculationType: null, componentType: 'invoice_fee' })).toBe('sek_invoice')
  })

  it('returns unknown for unrecognized units', () => {
    expect(normalizePricingUnit({ unit: 'bananas' })).toBe('unknown')
  })
})

describe('normalizePricingUnitForComponent', () => {
  it('reinterprets legacy plain-SEK monthly fees as SEK per month', () => {
    expect(
      normalizePricingUnitForComponent({ unit: 'sek', componentType: 'fixed_monthly_fee', calculationType: 'fixed_once' })
    ).toBe('sek_month')
  })

  it('reinterprets legacy plain-SEK invoice fees as SEK per invoice', () => {
    expect(
      normalizePricingUnitForComponent({ unit: 'kr', componentType: 'invoice_fee', calculationType: 'fixed_once' })
    ).toBe('sek_invoice')
  })
})

describe('sekPerKwhFromComponent', () => {
  const base: PriceComponent = {
    componentType: 'markup_ore_per_kwh',
    name: 'Påslag',
    calculationType: 'per_kwh',
    amount: 5,
    unit: 'ore_per_kwh',
  }

  it('converts öre/kWh to SEK/kWh (divide by 100)', () => {
    expect(sekPerKwhFromComponent(base)).toBeCloseTo(0.05, 6)
  })

  it('keeps SEK/kWh unchanged', () => {
    expect(sekPerKwhFromComponent({ ...base, unit: 'sek_per_kwh', amount: 0.05 })).toBeCloseTo(0.05, 6)
  })
})

describe('display and calculation-type mapping', () => {
  it('maps normalized units to Swedish display units', () => {
    expect(displayPricingUnit('ore_per_kwh')).toBe('öre/kWh')
    expect(displayPricingUnit('sek_month')).toBe('kr/månad')
    expect(displayPricingUnit('unknown')).toBe('okänd enhet')
  })

  it('maps units to calculation types', () => {
    expect(calculationTypeForPricingUnit('ore_per_kwh')).toBe('per_kwh')
    expect(calculationTypeForPricingUnit('sek_month')).toBe('fixed_monthly')
    expect(calculationTypeForPricingUnit('%')).toBe('percentage')
    expect(calculationTypeForPricingUnit('sek')).toBe('fixed_once')
  })
})

// Contract plan row 4: an unreadable unit was guessed from the calculation type, so 50 kr/MWh was charged as 50 kr/kWh.
describe('unit guard in the price calculation', () => {
  const calculate = (patch: Partial<PriceComponent>) => calculatePriceComponents({
    underlay: { companyId: 'c', periodStart: '2026-09-01', periodEnd: '2026-10-01', quantityKwh: 100, priceArea: 'SE3' } as BillingUnderlayInput,
    components: [{ componentType: 'variable_fee', name: 'Påslag', calculationType: 'per_kwh', amount: 50, unit: 'ore_per_kwh', ...patch }],
    baseAmountExVat: 0, vatRate: 0.25,
  })

  it.each([
    ['okänd enhet', { unit: 'kr/MWh' }, 'känns inte igen'],
    ['pris per kWh i kronor per månad', { unit: 'sek_month' }, 'Priset per kWh har enheten "kr/månad"'],
    ['rabatt per kWh utan prisenhet', { calculationType: 'discount_per_kwh', unit: 'sek' }, 'Priset per kWh har enheten'],
    ['pris per kWh utan enhet', { unit: null }, 'saknar enhet'],
    ['rabatt i kronor med enheten öre/kWh', { calculationType: 'discount_fixed', unit: 'ore_per_kwh' }, 'En rabatt i kronor har enheten'],
  ])('stoppar %s i stället för att gissa', (_name, patch, message) => {
    const result = calculate(patch)
    expect(result.lines).toEqual([])
    expect(result.errors.join(' ')).toContain(message)
  })

  it.each([
    [{ unit: 'ore_per_kwh' }, 50], [{ unit: 'kr/kWh', amount: 0.5 }, 50], [{ calculationType: 'fixed_monthly', unit: 'sek_site_month' }, 50],
    [{ calculationType: 'discount_fixed', unit: 'sek_month' }, -50], [{ componentType: 'markup_ore_per_kwh', unit: null }, 50],
  ])('räknar %j som förut', (patch, amount) => {
    const result = calculate(patch)
    expect(result.errors).toEqual([])
    expect(result.lines[0].amountExVat).toBe(amount)
  })
})
