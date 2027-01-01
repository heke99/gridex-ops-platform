// The first immutable price snapshot an admin customer intake writes for its contract (extracted unchanged from
// app/admin/customers/actions.part-2.ts), plus OPS-1811B-16: the explicit invoice delivery method for a consolidated choice.
import type { MixedInterval } from '@/lib/customer-contracts/mixedInterval'
import { manualPricingBasis } from '@/lib/customer-contracts/manualPricingBasis'
import { mixedPriceInterval } from '@/lib/customer-legal/obligations'
import { chosenFeeLines } from '@/lib/customer-contracts/pricingValidation'
import { SWEDISH_STANDARD_VAT_RATE } from '@/lib/pricing/vat'
import { consolidatedIntakePriceSnapshotFields } from '@/lib/customers/consolidatedInvoiceDelivery'

type Amount = number | null | undefined
export type IntakePriceSnapshotParams = {
  consolidatedInvoice: boolean
  invoiceDeliveryMethod?: string | null
  fixedPriceOrePerKwh?: Amount; spotMarkupOrePerKwh?: Amount; variableFeeOrePerKwh?: Amount
  monthlyFeeSek?: Amount; invoiceFeeSek?: Amount; startFeeSek?: Amount; adminFeeSek?: Amount; breakFeeSek?: Amount
  greenFeeMode?: string | null; greenFeeValue?: Amount
  optionalFeeLines: unknown[] | null
  /** Kundspecifikt mixavtal: hur den rörliga delen räknas. */
  mixedIntervalResolution?: MixedInterval | null
  /** Kundens elområde. Ett handskrivet pris gäller där. */
  priceAreaCode?: string | null
  contractStartDate?: string | null; confirmedStartDate?: string | null; expectedStartDate?: string | null
}
export type IntakePriceSnapshotOffer = {
  contract_type?: string | null; version_snapshot?: unknown; commercial_snapshot?: unknown
  id?: string | null; price_version?: string | null; terms_version?: string | null
  fixed_price_ore_per_kwh?: Amount; spot_markup_ore_per_kwh?: Amount; variable_fee_ore_per_kwh?: Amount
  monthly_fee_sek?: Amount; invoice_fee_sek?: Amount; start_fee_sek?: Amount; admin_fee_sek?: Amount; break_fee_sek?: Amount
  discount_value?: Amount; discount_unit?: string | null; green_fee_mode?: string | null; green_fee_value?: Amount
  vat_rate?: Amount; optional_fee_lines?: unknown[] | null
} | null

const optional = (value: string | null | undefined) => (typeof value === 'string' && value.trim() ? value.trim() : null)

/** Mixavtalets rörliga del: avtalsmallens uppgift, annars det egna valet. Null för övriga avtal och när uppgiften saknas. */
export function intakeMixedInterval(params: Pick<IntakePriceSnapshotParams, 'mixedIntervalResolution'>, offer: IntakePriceSnapshotOffer, contractType: string): MixedInterval | null {
  if (contractType !== 'mixed') return null
  // Avtalsmallens uppgift gäller före ett eget val, så att valet aldrig tar bort kundens samtycke.
  return (offer?.contract_type === 'mixed' ? mixedPriceInterval(offer.version_snapshot, offer.commercial_snapshot) : null) ?? params.mixedIntervalResolution ?? null
}

export function buildIntakePriceSnapshot(params: IntakePriceSnapshotParams, offer: IntakePriceSnapshotOffer, contractType: string) {
  // OPS-1811B-16: the explicit delivery choice, stored once in the immutable snapshot (never a default). It is also kept in
  // snapshot_json, which a deferred manual-PDF contract carries as price_snapshot until the signed-document import
  // (gridex_finalize_admin_imported_signed_agreement_v1) reads invoice_delivery_method from it for the first receipt.
  const delivery = consolidatedIntakePriceSnapshotFields({ consolidatedInvoice: params.consolidatedInvoice, invoiceDeliveryMethod: params.invoiceDeliveryMethod })
  const mixedInterval = intakeMixedInterval(params, offer, contractType)
  return {
    pricing_model: contractType,
    ...delivery,
    snapshot_json: {
      ...delivery,
      ...(mixedInterval ? { interval_resolution: mixedInterval } : {}),
      // Utan avtalsmall måste prisbilden själv säga hur priset räknas och var det gäller. Annars kan avtalet inte skickas för underskrift.
      ...(offer ? {} : manualPricingBasis({ ...params, contractType, mixedInterval, priceArea: params.priceAreaCode })),
      offerId: offer?.id ?? null,
      priceVersion: offer?.price_version ?? 'v1',
      termsVersion: offer?.terms_version ?? 'v1',
      fixedPriceOrePerKwh: params.fixedPriceOrePerKwh ?? offer?.fixed_price_ore_per_kwh ?? null,
      spotMarkupOrePerKwh: params.spotMarkupOrePerKwh ?? offer?.spot_markup_ore_per_kwh ?? null,
      variableFeeOrePerKwh: params.variableFeeOrePerKwh ?? offer?.variable_fee_ore_per_kwh ?? null,
      monthlyFeeSek: params.monthlyFeeSek ?? offer?.monthly_fee_sek ?? null,
      invoiceFeeSek: params.invoiceFeeSek ?? offer?.invoice_fee_sek ?? null,
      startFeeSek: params.startFeeSek ?? offer?.start_fee_sek ?? null,
      adminFeeSek: params.adminFeeSek ?? offer?.admin_fee_sek ?? null,
      breakFeeSek: params.breakFeeSek ?? offer?.break_fee_sek ?? null,
      discountValue: offer?.discount_value ?? null,
      discountUnit: offer?.discount_unit ?? null,
      greenFeeMode: params.greenFeeMode ?? offer?.green_fee_mode ?? 'none',
      greenFeeValue: params.greenFeeValue ?? offer?.green_fee_value ?? null,
      vatRate: offer?.vat_rate ?? SWEDISH_STANDARD_VAT_RATE,
      optionalFeeLines: chosenFeeLines(params.optionalFeeLines, offer?.optional_fee_lines),
    },
    valid_from: optional(params.contractStartDate) ?? optional(params.confirmedStartDate) ?? optional(params.expectedStartDate),
  }
}
