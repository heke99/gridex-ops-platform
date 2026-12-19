export type PricingUnitOption = {
  value: string
  label: string
  description: string
  calculationType: string
}

// No "kr/faktura": an electricity contract may not charge for the invoice
// (9 kap. 27 § ellagen), and the invoice fee is removed (owner 2026-12-19).
export const PRICE_UNIT_OPTIONS: PricingUnitOption[] = [
  {
    value: 'ore_per_kwh',
    label: 'öre/kWh',
    description: 'Används för vanliga elpåslag, elcertifikat och grön el när priset anges i öre per kWh.',
    calculationType: 'per_kwh',
  },
  {
    value: 'sek_per_kwh',
    label: 'kr/kWh',
    description: 'Används när priset redan är angivet som kronor per kWh.',
    calculationType: 'per_kwh',
  },
  {
    value: 'sek_month',
    label: 'kr/månad',
    description: 'Fast månadsavgift som kan periodiseras vid delperiod.',
    calculationType: 'fixed_monthly',
  },
  {
    value: 'percentage',
    label: 'procent',
    description: 'Procentuell rad, till exempel rabatt eller procentpåslag på basbelopp.',
    calculationType: 'percentage',
  },
  {
    value: 'sek_once',
    label: 'engångsbelopp',
    description: 'Engångsavgift eller manuell justering i kronor.',
    calculationType: 'fixed_once',
  },
]

/**
 * The unit help on the price-engine page. It never names a per-invoice unit as
 * an example: electricity has no invoice fee (9 kap. 27 § ellagen (1997:857)).
 * A portfolio management fee per invoice is set on the portfolio offer.
 */
export const PRICE_UNIT_HELP_TEXT =
  '8 öre/kWh räknas som 0,08 kr/kWh. 0,08 kr/kWh används direkt. Fasta avgifter i kr/mån delas inte med 100. '
  + 'Elavtal har ingen fakturaavgift (9 kap. 27 § ellagen), så ingen avgift per faktura kan läggas till här. '
  + 'En förvaltningsavgift per faktura för portföljavtal anges på portföljerbjudandet.'

export function findPricingUnitOption(value: string | null | undefined): PricingUnitOption | null {
  const normalized = value?.trim()
  if (!normalized) return null
  return PRICE_UNIT_OPTIONS.find((option) => option.value === normalized) ?? null
}

export function defaultPricingUnitForComponent(componentType: string | null | undefined): string {
  const type = componentType?.trim().toLowerCase() ?? ''
  if (type.includes('monthly')) return 'sek_month'
  if (type.includes('discount') && type.includes('fixed')) return 'sek_once'
  if (type.includes('percent')) return 'percentage'
  if (type.includes('green') || type.includes('certificate') || type.includes('markup') || type.includes('fee')) return 'ore_per_kwh'
  return 'ore_per_kwh'
}
