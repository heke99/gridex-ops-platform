/**
 * FK-03: an issued single invoice stores the locked pricing lines as its invoice lines
 * (`customer_invoice_lines`). The database copies them when the invoice leaves draft
 * (migration 20261219280000) and refuses the issue when they do not reconcile on the öre.
 * This check applies the same rule before anything is sent, so a partner never accepts an
 * invoice whose lines cannot be stored.
 *
 * Rule: every line in whole öre with gross = net + VAT, VAT per rate computed once on the
 * rate's net total (half away from zero), and the line totals equal to the invoice totals.
 */
type Row = Record<string, unknown>

export class InvoiceLinesNotReconciledError extends Error {
  readonly code = 'single_invoice_lines_not_reconciled'
  constructor() {
    super('Fakturaraderna summerar inte exakt till fakturans belopp. Omförbered fakturan.')
    this.name = 'InvoiceLinesNotReconciledError'
  }
}

/** Exact öre for a value with at most two decimals; null otherwise. */
function ore(value: unknown): bigint | null {
  const raw = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : typeof value === 'string' ? value.trim() : ''
  const match = /^(-)?(\d+)(?:\.(\d{1,2})0*)?$/.exec(raw)
  if (!match) return null
  const minor = BigInt(match[2]) * BigInt(100) + BigInt((match[3] ?? '').padEnd(2, '0') || '0')
  return match[1] ? -minor : minor
}

/** Rate as an exact fraction numerator/10^scale. */
function rate(value: unknown): { numerator: bigint; scale: bigint } | null {
  const raw = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : typeof value === 'string' ? value.trim() : ''
  const match = /^(\d+)(?:\.(\d{1,8}))?$/.exec(raw)
  if (!match) return null
  const decimals = match[2] ?? ''
  const numerator = BigInt(match[1] + decimals)
  const scale = BigInt(10) ** BigInt(decimals.length)
  return numerator <= scale ? { numerator, scale } : null
}

/** round(net * rate) in öre, half away from zero. */
function vatFor(netOre: bigint, vatRate: { numerator: bigint; scale: bigint }): bigint {
  const product = netOre * vatRate.numerator
  const negative = product < BigInt(0)
  const magnitude = negative ? -product : product
  const rounded = (magnitude * BigInt(2) + vatRate.scale) / (vatRate.scale * BigInt(2))
  return negative ? -rounded : rounded
}

export function assertInvoiceLinesReconcile(input: {
  lines: Row[]
  amountExVat: unknown
  vatAmount: unknown
  amountIncVat: unknown
}) {
  if (input.lines.length === 0) throw new InvoiceLinesNotReconciledError()
  const perRate = new Map<string, { rate: { numerator: bigint; scale: bigint }; net: bigint; vat: bigint }>()
  let net = BigInt(0)
  let vat = BigInt(0)
  let gross = BigInt(0)
  for (const line of input.lines) {
    const lineNet = ore(line.amount_ex_vat)
    const lineVat = ore(line.vat_amount)
    const lineGross = ore(line.amount_inc_vat)
    const lineRate = rate(line.vat_rate)
    if (lineNet === null || lineVat === null || lineGross === null || !lineRate || lineGross !== lineNet + lineVat) {
      throw new InvoiceLinesNotReconciledError()
    }
    const key = `${lineRate.numerator}/${lineRate.scale}`
    const bucket = perRate.get(key) ?? { rate: lineRate, net: BigInt(0), vat: BigInt(0) }
    bucket.net += lineNet
    bucket.vat += lineVat
    perRate.set(key, bucket)
    net += lineNet
    vat += lineVat
    gross += lineGross
  }
  for (const bucket of perRate.values()) {
    if (vatFor(bucket.net, bucket.rate) !== bucket.vat) throw new InvoiceLinesNotReconciledError()
  }
  const expectedGross = ore(input.amountIncVat)
  if (expectedGross === null || expectedGross !== gross) throw new InvoiceLinesNotReconciledError()
  for (const [expected, actual] of [[input.amountExVat, net], [input.vatAmount, vat]] as const) {
    if (expected === null || expected === undefined) continue
    if (ore(expected) !== actual) throw new InvoiceLinesNotReconciledError()
  }
}
