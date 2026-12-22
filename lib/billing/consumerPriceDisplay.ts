/**
 * How a consumer's invoice lines are shown: the price terms and their order in EIFS 2024:2 4 kap. 1 §, and prices per
 * kilowatt-hour in öre. Display only: amounts, quantities and stored descriptions are never changed.
 */
type Line = Record<string, unknown>

const ORDER = ['Fast elpris', 'Medelspotpris', 'Spotpris', 'Rörliga kostnader', 'Fasta påslag', 'Fast avgift'] as const
type PriceTerm = (typeof ORDER)[number]

const LINE_TERMS: Record<string, PriceTerm> = {
  fixed_price: 'Fast elpris',
  elcertificate_fee: 'Rörliga kostnader', balancing_fee: 'Rörliga kostnader', variable_fee: 'Rörliga kostnader',
  markup: 'Fasta påslag', markup_ore_per_kwh: 'Fasta påslag', spot_markup: 'Fasta påslag', fixed_markup: 'Fasta påslag',
  fixed_monthly_fee: 'Fast avgift', monthly_fee: 'Fast avgift', fixed_fee: 'Fast avgift',
}

/** The regulated term, or null for a line the rule does not name (e.g. a discount), which keeps its own description. */
export function regulatedPriceTerm(line: object): PriceTerm | null {
  const row = line as Line
  const type = String(row.line_type ?? '')
  if (type !== 'base_price' && type !== 'energy' && type !== 'spot') return Object.hasOwn(LINE_TERMS, type) ? LINE_TERMS[type] : null
  const metadata = (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as Line
  if (metadata.invoice_price_label === 'Spotpris' || metadata.invoice_price_label === 'Medelspotpris') return metadata.invoice_price_label
  return metadata.source_type === 'fixed' ? 'Fast elpris' : null
}

/** Lines in the regulated order; lines without a term come last, and equal lines keep their frozen order. */
export function consumerPriceLines<T extends object>(lines: readonly T[]): Array<{ line: T; term: PriceTerm | null }> {
  const rank = (term: PriceTerm | null) => term ? ORDER.indexOf(term) : ORDER.length
  return lines.map((line, index) => ({ line, index, term: regulatedPriceTerm(line) }))
    .sort((a, b) => rank(a.term) - rank(b.term) || a.index - b.index).map(({ line, term }) => ({ line, term }))
}

export function describedWithTerm(term: PriceTerm | null, description: string): string {
  return !term || description.toLowerCase().startsWith(term.toLowerCase()) ? description : `${term}: ${description}`
}

/** "47,25 öre/kWh" for a price in SEK per kilowatt-hour; null for any other unit or currency. */
export function orePerKwh(line: object, currency: unknown): string | null {
  const row = line as Line
  const raw = row.unit_price
  if (String(currency ?? 'SEK') !== 'SEK' || String(row.unit ?? '').toLowerCase() !== 'kwh' || raw === null || raw === undefined || raw === '') return null
  const price = Number(raw)
  return Number.isFinite(price) ? `${(Math.round(price * 1e8) / 1e6).toLocaleString('sv-SE', { maximumFractionDigits: 4 }).replace(/[\u00a0\u202f]/g, ' ').replace('\u2212', '-')} öre/kWh` : null
}
