// Hur den rörliga delen i ett manuellt mixavtal räknas. Värdena är de som mätning och fakturering läser i prisbilden.
export const MIXED_INTERVAL_FIELD = 'mixed_interval_resolution'
export const MIXED_INTERVALS = [
  { value: 'monthly', label: 'Per månad' },
  { value: 'hourly', label: 'Per timme' },
  { value: 'quarterly', label: 'Per kvart' },
] as const
export type MixedInterval = (typeof MIXED_INTERVALS)[number]['value']
export const MIXED_INTERVAL_REQUIRED_MESSAGE = 'Välj hur den rörliga delen i mixavtalet räknas: per månad, timme eller kvart.'

export const parseMixedInterval = (value: unknown): MixedInterval | null => MIXED_INTERVALS.find((interval) => interval.value === value)?.value ?? null
