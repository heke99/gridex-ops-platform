// Server-side commercial sanity checks shared by the contract forms and the
// admin customer intake. Messages are Swedish and keyed by intake field name.

import { offerNoticeDays } from '@/lib/contracts/offerNotice'
import { priceNumber } from '@/lib/pricing/priceNumber'

export type ContractPricingField =
  | 'fixedPriceOrePerKwh'
  | 'spotMarkupOrePerKwh'
  | 'overrideReason'
  | 'contractStartDate'
  | 'contractEndDate'

export type ContractPricingErrors = Partial<Record<ContractPricingField, string>>

export type CatalogPrices = {
  fixed_price_ore_per_kwh?: number | null
  spot_markup_ore_per_kwh?: number | null
  variable_fee_ore_per_kwh?: number | null
  monthly_fee_sek?: number | null
  invoice_fee_sek?: number | null
  start_fee_sek?: number | null
  admin_fee_sek?: number | null
  break_fee_sek?: number | null
  green_fee_mode?: string | null
  green_fee_value?: number | null
  discount_value?: number | null
  discount_unit?: string | null
  discount_months?: number | null
  optional_fee_lines?: unknown[] | null
  default_binding_months?: number | null
  default_notice_months?: number | null
  /** Holds the notice period in days when the offer states it that way. */
  commercial_snapshot?: unknown
  automatic_renewal?: boolean | null
  automatic_renewal_term_months?: number | null
}

export type SubmittedPrices = {
  fixedPriceOrePerKwh?: number | null
  spotMarkupOrePerKwh?: number | null
  variableFeeOrePerKwh?: number | null
  monthlyFeeSek?: number | null
  invoiceFeeSek?: number | null
  startFeeSek?: number | null
  adminFeeSek?: number | null
  breakFeeSek?: number | null
  greenFeeMode?: string | null
  greenFeeValue?: number | null
  discountValue?: number | null
  discountUnit?: string | null
  discountMonths?: number | null
  /** Left out or empty: the catalog's add-ons are used unchanged. */
  optionalFeeLines?: unknown[] | null
  bindingMonths?: number | null
  noticeMonths?: number | null
  noticeDays?: number | null
  /** Left out: the form has no choice for it and the offer's own rule is used. */
  autoRenewEnabled?: boolean
  autoRenewTermMonths?: number | null
  /** A last day that staff have entered. An offer never states one. */
  endsAt?: string | null
}

const SPOT_CONTRACT_TYPES = new Set(['variable_hourly', 'variable_monthly', 'variable_quarterly'])

function present(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** An add-on row as comparable text: name, amount and unit, never row order. */
function optionalLineKeys(lines: unknown[]): string[] {
  return lines.map((line) => {
    const row = line && typeof line === 'object' ? line as Record<string, unknown> : {}
    return JSON.stringify([
      String(row.name ?? row.label ?? '').trim().toLowerCase(),
      priceNumber(row.amount) ?? priceNumber(row.value),
      String(row.unit ?? 'sek_month'),
    ])
  }).sort()
}

function textChanged(next: string | null | undefined, current: string | null | undefined, empty: string): boolean {
  const value = (next ?? '').trim()
  return Boolean(value) && value !== ((current ?? '').trim() || empty)
}

/** Binding, notice and renewal that differ from the offer. Zero and nothing stated are the same term. */
function termsOverridden(catalog: CatalogPrices, submitted: SubmittedPrices): boolean {
  const differs = (next: number | null | undefined, current: number | null | undefined) => present(next) && next !== (current ?? 0)
  const offerDays = offerNoticeDays(catalog as Parameters<typeof offerNoticeDays>[0])
  const offerMonths = offerDays === null ? catalog.default_notice_months : 0
  if (differs(submitted.bindingMonths, catalog.default_binding_months)) return true
  if (present(submitted.noticeDays)) {
    if (offerDays === null ? submitted.noticeDays !== 0 || (offerMonths ?? 0) !== 0 : submitted.noticeDays !== offerDays) return true
  } else if (differs(submitted.noticeMonths, offerMonths)) return true
  if (submitted.autoRenewEnabled !== undefined) {
    if (submitted.autoRenewEnabled !== (catalog.automatic_renewal === true)) return true
    if (submitted.autoRenewEnabled && differs(submitted.autoRenewTermMonths, catalog.automatic_renewal_term_months ?? catalog.default_binding_months)) return true
  }
  return Boolean(submitted.endsAt?.trim())
}

/**
 * True when a submitted price or term differs from the catalog value it replaces
 * (AVT-012: every price field and the add-ons; binding, notice and renewal are
 * terms of the same offer). A field that was not submitted keeps the catalog
 * value and is no change.
 */
export function catalogPricesOverridden(catalog: CatalogPrices | null | undefined, submitted: SubmittedPrices): boolean {
  if (!catalog) return false
  if (termsOverridden(catalog, submitted)) return true
  const pairs: Array<[number | null | undefined, number | null | undefined]> = [
    [submitted.fixedPriceOrePerKwh, catalog.fixed_price_ore_per_kwh],
    [submitted.spotMarkupOrePerKwh, catalog.spot_markup_ore_per_kwh],
    [submitted.variableFeeOrePerKwh, catalog.variable_fee_ore_per_kwh],
    [submitted.monthlyFeeSek, catalog.monthly_fee_sek],
    [submitted.startFeeSek, catalog.start_fee_sek],
    [submitted.adminFeeSek, catalog.admin_fee_sek],
    [submitted.breakFeeSek, catalog.break_fee_sek],
    [submitted.greenFeeValue, catalog.green_fee_value],
    [submitted.discountValue, catalog.discount_value],
    [submitted.discountMonths, catalog.discount_months],
    // The invoice fee is removed (owner 2026-12-19); the server refuses any
    // positive value, so it never counts as a catalog price change.
  ]
  if (pairs.some(([next, current]) => present(next) && (!present(current) || Math.abs(next - current) > 1e-9))) return true
  // A unit or mode only matters together with an amount.
  if ((present(submitted.greenFeeValue) || present(catalog.green_fee_value))
    && textChanged(submitted.greenFeeMode, catalog.green_fee_mode, 'none')) return true
  if ((present(submitted.discountValue) || present(catalog.discount_value))
    && textChanged(submitted.discountUnit, catalog.discount_unit, 'sek_month')) return true
  if (!submitted.optionalFeeLines?.length) return false
  const next = optionalLineKeys(submitted.optionalFeeLines)
  const current = optionalLineKeys(catalog.optional_fee_lines ?? [])
  return JSON.stringify(next) !== JSON.stringify(current)
}

function dateOnly(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim()
  return trimmed ? trimmed.slice(0, 10) : null
}

export function validateContractPricing(input: {
  contractType: string | null | undefined
  /** Prices are entered manually (no catalog offer backs them). */
  customPricing: boolean
  catalogOverridden: boolean
  fixedPriceOrePerKwh?: number | null
  spotMarkupOrePerKwh?: number | null
  overrideReason?: string | null
  startsAt?: string | null
  endsAt?: string | null
}): ContractPricingErrors {
  const errors: ContractPricingErrors = {}
  if (input.customPricing) {
    if (input.contractType === 'fixed' && !present(input.fixedPriceOrePerKwh)) {
      errors.fixedPriceOrePerKwh = 'Fastprisavtal kräver ett fast pris (öre/kWh).'
    }
    if (input.contractType && SPOT_CONTRACT_TYPES.has(input.contractType) && !present(input.spotMarkupOrePerKwh)) {
      errors.spotMarkupOrePerKwh = 'Rörligt avtal (spot) kräver ett påslag (öre/kWh).'
    }
  }
  if (input.catalogOverridden && !(input.overrideReason ?? '').trim()) {
    errors.overrideReason = 'Ange orsak när pris eller villkor ändras.'
  }
  const start = dateOnly(input.startsAt)
  const end = dateOnly(input.endsAt)
  if (start && end && start > end) {
    errors.contractEndDate = 'Slutdatum kan inte vara före startdatum.'
  }
  return errors
}

export function firstContractPricingError(errors: ContractPricingErrors): string | null {
  const values = Object.values(errors).filter(Boolean)
  return values.length ? values.join(' ') : null
}
