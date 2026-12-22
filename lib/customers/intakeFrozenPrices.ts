import { intakeOptionalFeeComponents, resolveIntakeOptionalFeeLines, scalarComponents, type IntakeScalarPrices } from '@/lib/customers/intakeOptionalFees'
import { missingFrozenFees } from '@/lib/pricing/frozenFeeCompleteness'
import { priceNumber } from '@/lib/pricing/priceNumber'

// The contract's shown prices, its frozen price rows and the invoice must be the
// same. The database fills rows that are left out from the catalog offer, so a
// price staff changed in the registration must be stated in the rows as well.
type JsonRecord = Record<string, unknown>
type Amount = number | null | undefined

export type IntakePrices = IntakeScalarPrices & { fixedPriceOrePerKwh?: Amount }
export type IntakePriceOffer = {
  fixed_price_ore_per_kwh?: Amount; spot_markup_ore_per_kwh?: Amount; variable_fee_ore_per_kwh?: Amount
  monthly_fee_sek?: Amount; start_fee_sek?: Amount; admin_fee_sek?: Amount; break_fee_sek?: Amount
  green_fee_mode?: string | null; green_fee_value?: Amount
  optional_fee_lines?: unknown[] | null; commercial_snapshot?: unknown; version_snapshot?: unknown
} | null

const record = (value: unknown): JsonRecord => value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
const same = (a: Amount, b: Amount) => (a ?? null) === (b ?? null) || (a != null && b != null && Math.abs(Number(a) - Number(b)) < 1e-9)

/** What the contract row states: a price that was not submitted keeps the catalog's. */
export function effectiveIntakePrices(chosen: IntakePrices, offer: IntakePriceOffer): Required<IntakePrices> {
  return {
    fixedPriceOrePerKwh: chosen.fixedPriceOrePerKwh ?? offer?.fixed_price_ore_per_kwh ?? null,
    spotMarkupOrePerKwh: chosen.spotMarkupOrePerKwh ?? offer?.spot_markup_ore_per_kwh ?? null,
    variableFeeOrePerKwh: chosen.variableFeeOrePerKwh ?? offer?.variable_fee_ore_per_kwh ?? null,
    monthlyFeeSek: chosen.monthlyFeeSek ?? offer?.monthly_fee_sek ?? null,
    startFeeSek: chosen.startFeeSek ?? offer?.start_fee_sek ?? null,
    adminFeeSek: chosen.adminFeeSek ?? offer?.admin_fee_sek ?? null,
    breakFeeSek: chosen.breakFeeSek ?? offer?.break_fee_sek ?? null,
    greenFeeMode: chosen.greenFeeMode ?? offer?.green_fee_mode ?? 'none',
    greenFeeValue: chosen.greenFeeValue ?? offer?.green_fee_value ?? null,
  }
}

function catalogRows(offer: IntakePriceOffer, keys: readonly string[]): JsonRecord[] | null {
  for (const source of [record(offer?.commercial_snapshot), record(record(offer?.version_snapshot).pricing_snapshot)]) {
    for (const key of keys) {
      const rows = source[key]
      if (Array.isArray(rows) && rows.length > 0) return rows as JsonRecord[]
    }
  }
  return null
}

const ROW_CODES: Record<string, readonly string[]> = {
  monthly_fee: ['monthly_fee', 'fixed_monthly_fee'],
  spot_markup: ['spot_markup', 'markup', 'markup_ore_per_kwh'],
  variable_fee: ['variable_fee'],
  green_energy_fee: ['green_energy_fee', 'green_fee'],
  start_fee: ['start_fee'],
  administration_fee: ['administration_fee', 'admin_fee'],
  break_fee: ['break_fee'],
}

function isFee(row: JsonRecord, code: string): boolean {
  const own = row.component_code ?? row.componentCode ?? record(row.metadata).component_code ?? row.code ?? row.component_type ?? row.componentType
  return ROW_CODES[code].includes(String(own ?? '').toLowerCase())
}

/** The fees whose price in the registration differs from the catalog. */
function changedFees(prices: Required<IntakePrices>, offer: NonNullable<IntakePriceOffer>): string[] {
  const green = (mode: string | null | undefined, value: Amount) => mode && mode !== 'none' ? { mode, value: value ?? null } : { mode: 'none', value: null }
  const next = green(prices.greenFeeMode, prices.greenFeeValue), current = green(offer.green_fee_mode, offer.green_fee_value)
  const pairs: Array<[string, boolean]> = [
    ['monthly_fee', !same(prices.monthlyFeeSek, offer.monthly_fee_sek)],
    ['spot_markup', !same(prices.spotMarkupOrePerKwh, offer.spot_markup_ore_per_kwh)],
    ['variable_fee', !same(prices.variableFeeOrePerKwh, offer.variable_fee_ore_per_kwh)],
    ['green_energy_fee', next.mode !== current.mode || !same(next.value, current.value)],
    ['start_fee', !same(prices.startFeeSek, offer.start_fee_sek)],
    ['administration_fee', !same(prices.adminFeeSek, offer.admin_fee_sek)],
    ['break_fee', !same(prices.breakFeeSek, offer.break_fee_sek)],
  ]
  return pairs.filter(([, changed]) => changed).map(([code]) => code)
}

/** The catalog's own row with the new amount; a new row only when the catalog has none. */
function withChangedFees(rows: JsonRecord[], codes: readonly string[], prices: Required<IntakePrices>, greenModeChanged: boolean): JsonRecord[] {
  let result = rows
  const own = scalarComponents(prices)
  for (const code of codes) {
    const next = own.find((row) => row.component_code === code)
    const index = result.findIndex((row) => isFee(row, code))
    if (!next) { result = result.filter((row) => !isFee(row, code)); continue }
    if (index < 0) { result = [...result, next]; continue }
    const catalog = result[index]
    const changed: JsonRecord = {
      ...catalog, amount: next.amount,
      ...('value_amount' in catalog ? { value_amount: next.amount } : {}),
      // A price staff stated is part of the contract also when the catalog lets the customer choose.
      ...(catalog.selected === false ? { selected: true } : {}),
      ...(code === 'green_energy_fee' && greenModeChanged ? { unit: next.unit, calculation_type: next.calculation_type } : {}),
    }
    result = result.filter((row, at) => at === index || !isFee(row, code)).map((row) => row === catalog ? changed : row)
  }
  return result
}

/**
 * The rows to freeze when the registration differs from the catalog. Null means
 * that the database's own copy of the catalog rows is already right.
 */
export function intakeFrozenPriceRows(input: { chosen: IntakePrices; optionalFeeLines: unknown[] | null | undefined; offer: IntakePriceOffer; contractType: string }): {
  components: JsonRecord[] | null
  base: JsonRecord[] | null
} {
  const { offer } = input
  const prices = effectiveIntakePrices(input.chosen, offer)
  const optional = intakeOptionalFeeComponents({ chosen: input.optionalFeeLines, offer, prices })
  if (!offer) return { components: optional, base: null }

  const codes = changedFees(prices, offer)
  const greenModeChanged = (prices.greenFeeMode ?? 'none') !== (offer.green_fee_mode ?? 'none')
  const keys = ['price_components_snapshot', 'price_components']
  // The database can only copy rows from the commercial snapshot. An offer
  // without rows there is completed from its other snapshot or the contract's prices.
  const copied = catalogRows({ commercial_snapshot: offer.commercial_snapshot }, keys)
  let rows = optional ?? (codes.length > 0 ? copied : null)
  let changed: readonly string[] = codes
  if (!rows && !copied) {
    rows = catalogRows(offer, keys)
    if (!rows) {
      const kept = resolveIntakeOptionalFeeLines(input.optionalFeeLines, offer.optional_fee_lines)
      const own = intakeOptionalFeeComponents({ chosen: kept, offer: null, prices }) ?? scalarComponents(prices)
      rows = own.length > 0 ? own : null
      changed = []
    }
  }
  const components = rows && changed.length > 0 ? withChangedFees(rows, changed, prices, greenModeChanged) : rows

  let base: JsonRecord[] | null = null
  if (prices.fixedPriceOrePerKwh !== null && !same(prices.fixedPriceOrePerKwh, offer.fixed_price_ore_per_kwh)) {
    const fixed = Math.round((Number(prices.fixedPriceOrePerKwh) / 100) * 100_000_000) / 100_000_000
    const catalog = catalogRows(offer, ['base_price_components_snapshot', 'base_components'])
    const isFixed = (row: JsonRecord) => (row.source_type ?? row.sourceType) === 'fixed'
    if (catalog?.some(isFixed)) {
      base = catalog.map((row) => isFixed(row) ? { ...row, ...('fixedPriceSekPerKwh' in row ? { fixedPriceSekPerKwh: fixed } : {}), fixed_price_sek_per_kwh: fixed } : row)
    } else if (input.contractType === 'fixed') {
      base = [{ source_type: 'fixed', label: 'Fast pris', weight_percent: 100, fixed_price_sek_per_kwh: fixed, price_area: null }]
    }
  }
  return { components, base }
}

/**
 * AVT-009 for a registration: the fees the contract states but its frozen rows
 * lack, including the extra fees it keeps. A one-off contract without rows gets
 * them from the same prices in the database.
 */
export function missingIntakeFrozenFees(input: { chosen: IntakePrices; optionalFeeLines: unknown[] | null | undefined; offer: IntakePriceOffer; contractType: string; discountValue?: Amount }): string[] {
  const { components } = intakeFrozenPriceRows(input)
  const prices = effectiveIntakePrices(input.chosen, input.offer)
  const rows = components ?? (input.offer ? catalogRows(input.offer, ['price_components_snapshot', 'price_components']) ?? [] : scalarComponents(prices))
  return missingFrozenFees({
    contract: {
      monthly_fee_sek: prices.monthlyFeeSek, spot_markup_ore_per_kwh: prices.spotMarkupOrePerKwh, variable_fee_ore_per_kwh: prices.variableFeeOrePerKwh,
      start_fee_sek: prices.startFeeSek, admin_fee_sek: prices.adminFeeSek, break_fee_sek: prices.breakFeeSek,
      green_fee_mode: prices.greenFeeMode, green_fee_value: prices.greenFeeValue, discount_value: priceNumber(input.discountValue),
      optional_fee_lines: resolveIntakeOptionalFeeLines(input.optionalFeeLines, input.offer?.optional_fee_lines),
    },
    snapshot: { price_components: rows },
  })
}
