// Ren läsning av avtalets upplösning, utan databas.
export type MeteringResolution = 'month' | 'day' | 'hour' | 'quarter_hour'

export function normalizeMeteringResolution(value: unknown): MeteringResolution | null {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!normalized) return null
  if (['quarter_hour', 'quarter-hour', 'quarterly', 'quarter', 'pt15m', '15', 'kvart'].includes(normalized)) return 'quarter_hour'
  if (['hour', 'hourly', 'pt60m', 'pt1h', '60', 'tim'].includes(normalized)) return 'hour'
  if (['day', 'daily', 'p1d', '1440'].includes(normalized)) return 'day'
  if (['month', 'monthly', 'p1m', 'manad', 'månad'].includes(normalized)) return 'month'
  return null
}
