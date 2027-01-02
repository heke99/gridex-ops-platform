// Samma bedömning i partnerfilen och i Capways fakturatext.
export type ConsumptionBasis = 'measured' | 'estimated' | 'measured_with_estimate' | 'reconciliation'

export function consumptionBasis(underlay: Record<string, unknown>): ConsumptionBasis {
  const source = typeof underlay.source_system === 'string' ? underlay.source_system.trim() : ''
  if (source === 'consumption_estimate_reconciliation') return 'reconciliation'
  if (source === 'consumption_estimate') return 'estimated'
  if (source.includes('consumption_estimate')) return 'measured_with_estimate'
  return 'measured'
}

export function consumptionLabel(basis: ConsumptionBasis, role: unknown): string {
  if (basis === 'estimated') return 'Uppskattad förbrukning'
  if (basis === 'measured_with_estimate') return 'Delvis uppskattad förbrukning'
  if (basis === 'reconciliation') {
    if (role === 'credit_preliminary') return 'Kredit av preliminär debitering'
    if (role === 'charge_final') return 'Slutlig debitering efter rättelse'
    return 'Rättelse av preliminär debitering'
  }
  return 'Uppmätt förbrukning'
}
