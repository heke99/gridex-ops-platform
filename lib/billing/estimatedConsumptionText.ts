/** N26: the words that mark estimated consumption. They are frozen on the invoice's own lines when it is priced. */
export const ESTIMATED_LINE_PREFIX = 'Preliminär – uppskattad förbrukning'

export const ESTIMATED_INVOICE_TITLE = 'Preliminär faktura – uppskattad förbrukning'
export const ESTIMATED_INVOICE_NOTICE =
  'Mätvärden saknades för hela eller delar av perioden. Förbrukningen är därför uppskattad. När mätvärdena har kommit krediterar vi den här fakturan och fakturerar den uppmätta förbrukningen.'

export function hasEstimatedConsumption(lines: ReadonlyArray<{ description?: unknown }> | null | undefined): boolean {
  return (lines ?? []).some(line => typeof line.description === 'string' && line.description.startsWith(ESTIMATED_LINE_PREFIX))
}

export const ESTIMATE_METHOD_LABEL: Record<string, string> = {
  same_period_last_year: 'kundens uppmätta förbrukning samma period förra året',
  recent_four_weeks: 'kundens uppmätta förbrukning de senaste fyra hela veckorna',
  annual_consumption_profile: 'kundens angivna årsförbrukning, fördelad per månad',
}
