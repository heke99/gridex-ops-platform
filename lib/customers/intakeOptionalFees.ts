import { ELECTRICITY_INVOICE_FEE_FORBIDDEN } from '@/lib/pricing/electricityInvoiceFee'

// The extra fees of a customer registration. Three cases are kept apart:
//   null  the entry did not send the field        -> the catalog's fees apply
//   []    staff removed every fee                  -> no fee, never the catalog's
//   [...] the fees staff kept, changed or added    -> exactly those
type JsonRecord = Record<string, unknown>

const UNIT_ALIASES: Record<string, string> = {
  // A fee without a stated unit is charged once, like the catalog's own default.
  '': 'sek_contract', sek: 'sek_contract', kr: 'sek_contract', sek_contract: 'sek_contract', 'kr engång': 'sek_contract', engång: 'sek_contract',
  sek_once: 'sek_once',
  sek_month: 'sek_month', 'kr/mån': 'sek_month', 'kr/månad': 'sek_month',
  ore_per_kwh: 'ore_per_kwh', 'öre/kwh': 'ore_per_kwh',
  sek_invoice: 'sek_invoice',
}

export const OPTIONAL_FEE_LINE_MESSAGE = 'Skriv en avgift per rad: namn | belopp | enhet. Enheten är kr (engångsavgift), kr/mån eller öre/kWh.'

export function parseIntakeOptionalFeeLines(value: string): JsonRecord[] {
  return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const [label, amountRaw, unitRaw] = line.split('|').map((part) => part.trim())
    const amount = amountRaw ? Number(amountRaw.replace(/\s/g, '').replace(',', '.')) : NaN
    const unit = (unitRaw ?? '').toLowerCase()
    return {
      label: label ?? '',
      amount: Number.isFinite(amount) ? amount : null,
      unit: Object.hasOwn(UNIT_ALIASES, unit) ? UNIT_ALIASES[unit] : unitRaw,
    }
  })
}

/** A fee that cannot be read is refused; it must never disappear without a trace. */
export function optionalFeeLinesError(lines: readonly JsonRecord[] | null | undefined): string | null {
  for (const line of lines ?? []) {
    const label = String(line.label ?? line.name ?? '').trim()
    const amount = line.amount
    if (!label || typeof amount !== 'number' || amount < 0 || !Object.values(UNIT_ALIASES).includes(String(line.unit))) {
      return `Extra avgift${label ? ` "${label}"` : ''} kan inte läsas. ${OPTIONAL_FEE_LINE_MESSAGE}`
    }
    // 9 kap. 27 § ellagen: a fee charged per invoice is an invoice fee.
    if (line.unit === 'sek_invoice' && amount > 0) return `${label}: ${ELECTRICITY_INVOICE_FEE_FORBIDDEN}`
  }
  return null
}

/**
 * A field that was sent empty means that staff removed the fees, but only when
 * the form had filled in the chosen offer's fees first. Otherwise an empty
 * field says nothing and the catalog's fees apply.
 */
export function submittedOptionalFeeLines(input: { value: string | null; prefilledFromOfferId: string | null; offerId: string | null }): JsonRecord[] | null {
  if (input.value?.trim()) return parseIntakeOptionalFeeLines(input.value)
  return input.offerId && input.prefilledFromOfferId === input.offerId ? [] : null
}

const unitOf = (line: JsonRecord) => UNIT_ALIASES[String(line.unit ?? '').toLowerCase()] ?? String(line.unit)
const sameFee = (a: JsonRecord, b: JsonRecord) =>
  String(a.label ?? a.name ?? '').trim() === String(b.label ?? b.name ?? '').trim()
  && Number(a.amount) === Number(b.amount) && unitOf(a) === unitOf(b)

/** An unchanged catalog fee keeps the catalog's own row (id, VAT, order); the rest is what staff wrote. */
export function resolveIntakeOptionalFeeLines(chosen: readonly unknown[] | null | undefined, catalog: readonly unknown[] | null | undefined): JsonRecord[] {
  const catalogRows = (catalog ?? []) as JsonRecord[]
  if (chosen === null || chosen === undefined) return [...catalogRows]
  return (chosen as JsonRecord[]).map((line) => catalogRows.find((row) => sameFee(row, line)) ?? line)
}

function feeComponent(line: JsonRecord, index: number): JsonRecord {
  const unit = unitOf(line)
  const priority = Number(line.sort_order ?? 900 + index)
  return {
    component_code: String(line.component_code ?? line.id ?? `optional_${index + 1}`),
    component_type: 'optional_fee',
    name: String(line.label ?? line.name),
    amount: Number(line.amount),
    unit,
    calculation_type: unit === 'ore_per_kwh' ? 'per_kwh' : unit === 'sek_month' ? 'per_month' : unit === 'sek_invoice' ? 'per_invoice' : 'fixed_once',
    vat_applicable: line.vat_treatment !== 'exempt',
    invoice_line_visible: true,
    website_card_visible: true,
    calculation_inclusion: 'included',
    priority: Number.isFinite(priority) ? priority : 900 + index,
    metadata: { lifecycle: unit === 'sek_contract' || unit === 'sek_once' ? 'once_per_contract' : 'recurring' },
  }
}

function catalogComponents(offer: { commercial_snapshot?: unknown; version_snapshot?: unknown } | null): JsonRecord[] | null {
  const record = (value: unknown): JsonRecord => value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
  for (const source of [record(offer?.commercial_snapshot), record(record(offer?.version_snapshot).pricing_snapshot)]) {
    for (const key of ['price_components_snapshot', 'price_components']) {
      const rows = source[key]
      if (Array.isArray(rows) && rows.length > 0) return rows as JsonRecord[]
    }
  }
  return null
}

export type IntakeScalarPrices = {
  monthlyFeeSek?: number | null; spotMarkupOrePerKwh?: number | null; variableFeeOrePerKwh?: number | null
  greenFeeMode?: string | null; greenFeeValue?: number | null
  startFeeSek?: number | null; adminFeeSek?: number | null; breakFeeSek?: number | null
}

/** The scalar mapping of gridex_finalize_admin_imported_signed_agreement_v1, so both paths freeze the same rows. */
export function scalarComponents(prices: IntakeScalarPrices): JsonRecord[] {
  const green = prices.greenFeeMode && prices.greenFeeMode !== 'none' ? prices.greenFeeValue : null
  const monthlyGreen = prices.greenFeeMode === 'sek_month'
  const rows: Array<[string, number | null | undefined, string, string, string, number, JsonRecord]> = [
    ['monthly_fee', prices.monthlyFeeSek, 'sek_month', 'per_month', 'Månadsavgift', 100, {}],
    ['spot_markup', prices.spotMarkupOrePerKwh, 'ore_per_kwh', 'per_kwh', 'Påslag', 130, {}],
    ['variable_fee', prices.variableFeeOrePerKwh, 'ore_per_kwh', 'per_kwh', 'Rörlig avgift', 140, {}],
    ['green_energy_fee', green, monthlyGreen ? 'sek_month' : 'ore_per_kwh', monthlyGreen ? 'per_month' : 'per_kwh', 'Grönt el-tillägg', 150, {}],
    ['start_fee', prices.startFeeSek, 'sek_contract', 'fixed_once', 'Startavgift', 170, { lifecycle: 'once_per_contract', event: 'contract_started' }],
    ['administration_fee', prices.adminFeeSek, 'sek_contract', 'fixed_once', 'Administrativ avgift', 180, { lifecycle: 'once_per_contract', event: 'contract_started' }],
    ['break_fee', prices.breakFeeSek, 'sek_event', 'event_only', 'Brytavgift', 190, { lifecycle: 'event_only', event: 'early_termination' }],
  ]
  return rows.filter(([, amount]) => amount !== null && amount !== undefined).map(([code, amount, unit, calculation, name, priority, metadata]) => ({
    component_code: code, component_type: 'fee', name, unit, amount, calculation_type: calculation, vat_applicable: true,
    invoice_line_visible: true, website_card_visible: true, calculation_inclusion: 'included', priority, metadata,
  }))
}

/**
 * The frozen price rows when the extra fees differ from the catalog, or a
 * one-off contract has extra fees. Without them the database fills the rows
 * from the catalog: a removed fee returns and an added one is never charged.
 * Null means that the existing derivation is already right.
 */
export function intakeOptionalFeeComponents(input: {
  chosen: readonly unknown[] | null | undefined
  offer: { optional_fee_lines?: unknown[] | null; commercial_snapshot?: unknown; version_snapshot?: unknown } | null
  prices: IntakeScalarPrices
}): JsonRecord[] | null {
  if (input.chosen === null || input.chosen === undefined) return null
  const catalog = (input.offer?.optional_fee_lines ?? []) as JsonRecord[]
  const lines = resolveIntakeOptionalFeeLines(input.chosen, catalog)
  if (input.offer) {
    const unchanged = lines.length === catalog.length && lines.every((line) => catalog.includes(line))
    if (unchanged) return null
  } else if (lines.length === 0) return null
  const base = input.offer
    ? catalogComponents(input.offer)?.filter((row) => row.component_type !== 'optional_fee') ?? null
    : scalarComponents(input.prices)
  if (!base) return null
  const components = [...base, ...lines.map(feeComponent)]
  // An empty list would be refilled from the catalog, so state the zero fee.
  return components.length > 0 ? components : scalarComponents({ monthlyFeeSek: 0 })
}
