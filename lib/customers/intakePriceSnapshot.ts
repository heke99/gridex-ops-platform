// The first immutable price snapshot an admin customer intake writes for its contract (extracted unchanged from
// app/admin/customers/actions.part-2.ts), plus OPS-1811B-16: the explicit invoice delivery method for a consolidated choice.
import { intakeFrozenPriceRows } from '@/lib/customers/intakeFrozenPrices'
import { resolveIntakeOptionalFeeLines } from '@/lib/customers/intakeOptionalFees'
import { SWEDISH_STANDARD_VAT_RATE } from '@/lib/pricing/vat'
import { consolidatedIntakePriceSnapshotFields } from '@/lib/customers/consolidatedInvoiceDelivery'
import { removedElectricityInvoiceFee } from '@/lib/pricing/electricityInvoiceFee'

type Amount = number | null | undefined
export type IntakePriceSnapshotParams = {
  consolidatedInvoice: boolean
  invoiceDeliveryMethod?: string | null
  fixedPriceOrePerKwh?: Amount; spotMarkupOrePerKwh?: Amount; variableFeeOrePerKwh?: Amount
  monthlyFeeSek?: Amount; invoiceFeeSek?: Amount; startFeeSek?: Amount; adminFeeSek?: Amount; breakFeeSek?: Amount
  greenFeeMode?: string | null; greenFeeValue?: Amount
  /** null = the field was not sent (catalog applies); [] = staff removed every fee. */
  optionalFeeLines: unknown[] | null
  contractStartDate?: string | null; confirmedStartDate?: string | null; expectedStartDate?: string | null
}
export type IntakePriceSnapshotOffer = {
  id?: string | null; price_version?: string | null; terms_version?: string | null
  fixed_price_ore_per_kwh?: Amount; spot_markup_ore_per_kwh?: Amount; variable_fee_ore_per_kwh?: Amount
  monthly_fee_sek?: Amount; invoice_fee_sek?: Amount; start_fee_sek?: Amount; admin_fee_sek?: Amount; break_fee_sek?: Amount
  discount_value?: Amount; discount_unit?: string | null; green_fee_mode?: string | null; green_fee_value?: Amount
  vat_rate?: Amount; optional_fee_lines?: unknown[] | null
  commercial_snapshot?: unknown; version_snapshot?: unknown
} | null

const INTAKE_SNAPSHOT_SCHEMA = 'gridex_contract_pricing_v8_area_bound'

const optional = (value: string | null | undefined) => (typeof value === 'string' && value.trim() ? value.trim() : null)

export function buildIntakePriceSnapshot(params: IntakePriceSnapshotParams, offer: IntakePriceSnapshotOffer, contractType: string) {
  // OPS-1811B-16: the explicit delivery choice, stored once in the immutable snapshot (never a default). It is also kept in
  // snapshot_json, which a deferred manual-PDF contract carries as price_snapshot until the signed-document import
  // (gridex_finalize_admin_imported_signed_agreement_v1) reads invoice_delivery_method from it for the first receipt.
  // Owner decision 2026-12-19: no invoice fee (9 kap. 27 § ellagen). The
  // intake form may still send the removed field; only nothing or 0 is
  // accepted, and an offer that still stores a positive fee cannot be sold.
  removedElectricityInvoiceFee(params.invoiceFeeSek)
  removedElectricityInvoiceFee(offer?.invoice_fee_sek)
  const { components, base } = intakeFrozenPriceRows({ chosen: params, optionalFeeLines: params.optionalFeeLines, offer, contractType })
  const delivery = consolidatedIntakePriceSnapshotFields({ consolidatedInvoice: params.consolidatedInvoice, invoiceDeliveryMethod: params.invoiceDeliveryMethod })
  return {
    pricing_model: contractType,
    // A catalog contract is bound to the offer's locked versions, and these are its exact prices. Without
    // the mark the import of the signed agreement refuses the receipt and the contract stays unsigned.
    ...(offer?.id ? { snapshot_quality: 'canonical', snapshot_schema_version: INTAKE_SNAPSHOT_SCHEMA } : {}),
    ...delivery,
    ...(components ? { price_components_snapshot: components } : {}),
    ...(base ? { base_price_components_snapshot: base } : {}),
    snapshot_json: {
      ...(offer?.id ? { snapshot_schema: INTAKE_SNAPSHOT_SCHEMA } : {}),
      ...delivery,
      offerId: offer?.id ?? null,
      priceVersion: offer?.price_version ?? 'v1',
      termsVersion: offer?.terms_version ?? 'v1',
      fixedPriceOrePerKwh: params.fixedPriceOrePerKwh ?? offer?.fixed_price_ore_per_kwh ?? null,
      spotMarkupOrePerKwh: params.spotMarkupOrePerKwh ?? offer?.spot_markup_ore_per_kwh ?? null,
      variableFeeOrePerKwh: params.variableFeeOrePerKwh ?? offer?.variable_fee_ore_per_kwh ?? null,
      monthlyFeeSek: params.monthlyFeeSek ?? offer?.monthly_fee_sek ?? null,
      startFeeSek: params.startFeeSek ?? offer?.start_fee_sek ?? null,
      adminFeeSek: params.adminFeeSek ?? offer?.admin_fee_sek ?? null,
      breakFeeSek: params.breakFeeSek ?? offer?.break_fee_sek ?? null,
      discountValue: offer?.discount_value ?? null,
      discountUnit: offer?.discount_unit ?? null,
      greenFeeMode: params.greenFeeMode ?? offer?.green_fee_mode ?? 'none',
      greenFeeValue: params.greenFeeValue ?? offer?.green_fee_value ?? null,
      vatRate: offer?.vat_rate ?? SWEDISH_STANDARD_VAT_RATE,
      optionalFeeLines: resolveIntakeOptionalFeeLines(params.optionalFeeLines, offer?.optional_fee_lines),
      ...(components ? { price_components: components } : {}),
      // The database reads the energy price rows from here and keeps the site's price area.
      ...(base ? { base_price_components_snapshot: base } : {}),
    },
    valid_from: optional(params.contractStartDate) ?? optional(params.confirmedStartDate) ?? optional(params.expectedStartDate),
  }
}
