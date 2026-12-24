import { describeProdatCaseType, edielCodeLabel } from '@/lib/ediel/codeLabels'
import type { ProductDirection } from '@/lib/ediel/prodat/productDirection'

/** Texts and direction frozen in object plans that were locked before field 242 decided the direction.
 * They rebuild such a plan byte for byte so it can be recognised. Nothing new is written with them. */
const LEGACY_PRODUCT_LABELS: Record<string, string> = {
  L641Q: 'L641Q – mikroproduktion/produktion enligt PRODAT-testdata',
  L917: 'L917 – månadsavräknad förbrukning/andelstal enligt äldre testdata',
}
export function legacyProductCodeLabel(code: string): string {
  const normalized = code.trim().toUpperCase()
  if (!normalized) return edielCodeLabel('product_code', code)
  return LEGACY_PRODUCT_LABELS[normalized] ?? `${normalized} – okänd/ej mappad kod i Gridex`
}

type LegacyCase = { message_code: string; transaction_type: string | null; parsed_production: Record<string, unknown>; parsed_metering_point: Record<string, unknown> }
const text = (value: unknown): string | null => typeof value === 'string' ? value : null
export function legacyProdatCaseType(row: LegacyCase): string {
  const product = text(row.parsed_production.productCode)
  if (row.message_code === 'Z04' && product?.trim().toUpperCase() === 'L641Q') return 'Mottagningspliktig mikroproduktion / Z04D'
  return describeProdatCaseType({
    messageCode: row.message_code,
    reasonForTransaction: row.transaction_type === 'Z70' ? null : row.transaction_type,
    meteringMethod: text(row.parsed_metering_point.meteringMethod),
  })
}

export function legacyPlanDirection(parsed: { production: Record<string, unknown> }, messageCode: string | null): ProductDirection {
  return messageCode === 'Z04' && parsed.production.productCode === 'L641Q' ? 'production' : 'consumption'
}
