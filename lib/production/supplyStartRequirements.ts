import { supabaseService } from '@/lib/supabase/service'

/** PB.03, PB.04, NY.53: a supplier must be able to receive a customer's production from the first
 * supply, also when it sells no production contracts. */
export type ProductionGap = { code: string; gridArea: string | null }

const LABELS: Record<string, string> = {
  receipt_terms_missing: 'Mottagningsvillkor för kundens elproduktion saknas.',
  receipt_price_model_missing: 'Prismodell för mottagen elproduktion saknas.',
  production_brp_undecided: 'Balansansvarig för produktion är inte fastställd',
  contract_template_missing: 'Godkänd avtalsmall för elproduktion saknas.',
  contract_terms_missing: 'Villkor för produktionsavtal saknas.',
  price_model_missing: 'Prismodell för produktionsavtal saknas.',
  self_billing_terms_missing: 'Villkor för självfakturering saknas.',
}

export function parseProductionGaps(value: unknown): ProductionGap[] {
  if (!Array.isArray(value)) throw new Error('production_gaps_invalid')
  return value.map(gap => {
    if (typeof gap?.code !== 'string') throw new Error('production_gaps_invalid')
    return { code: gap.code, gridArea: typeof gap.gridArea === 'string' ? gap.gridArea : null }
  })
}

export function productionGapText(gap: ProductionGap): string {
  const label = LABELS[gap.code] ?? `Uppgift saknas (${gap.code}).`
  return gap.code === 'production_brp_undecided' ? `${label}${gap.gridArea ? ` i nätområde ${gap.gridArea}` : ''}.` : label
}

export async function readProductionSupplyStartGaps(companyId: string): Promise<ProductionGap[]> {
  const { data, error } = await supabaseService.rpc('ediel_production_supply_start_gaps_v1' as never, { p_company_id: companyId } as never)
  if (error) throw error
  return parseProductionGaps(data)
}

export type SupplyStartIssue = { code: string; label: string; message: string }

/** Blocks a company that has not started. One that already supplies customers is warned, never stopped. */
export async function productionSupplyStartIssues(companyId: string, alreadyLive: boolean): Promise<{ blocking: SupplyStartIssue[]; warnings: SupplyStartIssue[] }> {
  let issues: SupplyStartIssue[]
  try {
    issues = (await readProductionSupplyStartGaps(companyId)).map(gap => ({
      code: gap.gridArea ? `${gap.code}:${gap.gridArea}` : gap.code,
      label: 'Kundens elproduktion kan inte tas emot', message: productionGapText(gap),
    }))
  } catch {
    issues = [{ code: 'production_supply_start_unreadable', label: 'Kraven för kundens elproduktion kunde inte läsas',
      message: 'Försök igen. Bolaget räknas inte som klart förrän kraven har kunnat läsas.' }]
  }
  return alreadyLive ? { blocking: [], warnings: issues } : { blocking: issues, warnings: [] }
}
