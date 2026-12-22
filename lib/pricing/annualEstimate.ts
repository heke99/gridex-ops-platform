import { invoiceDecimal, multiplyInvoiceDecimals, roundInvoiceMoney } from "@/lib/pricing/exactInvoiceDecimal";
import { priceNumber } from "@/lib/pricing/priceNumber";
import type { PricingPreviewResult } from "@/lib/pricing/types";

const MONTHS = 12;

/** How many of the first twelve months a priced row of the first month returns. */
export function chargesInFirstYear(metadata: Record<string, unknown> | undefined): number {
  const lifecycle = metadata?.lifecycle;
  if (
    lifecycle === "once_per_contract" || lifecycle === "once_per_site" ||
    lifecycle === "one_time" || lifecycle === "annual" || metadata?.input_unit === "sek_once"
  )
    return 1;
  if (lifecycle === "limited_campaign") {
    const months = priceNumber(metadata?.duration_months);
    if (months !== null && months > 0) return Math.min(Math.floor(months), MONTHS);
  }
  return MONTHS;
}

/**
 * The first year's estimate from the first month. A start fee is paid once and
 * a six month discount is granted six times, so neither is multiplied by 12.
 */
export function firstYearEstimate(preview: Pick<PricingPreviewResult, "lines" | "totalExVat" | "vatAmount">): {
  annual_ex_vat: number;
  annual_vat: number;
  annual_inc_vat: number;
} {
  const ore = (value: number) => Math.round(roundInvoiceMoney(value) * 100);
  let exVat = ore(preview.totalExVat) * MONTHS;
  let vat = ore(preview.vatAmount) * MONTHS;
  for (const line of preview.lines) {
    const missing = MONTHS - chargesInFirstYear(line.metadata);
    exVat -= ore(line.amountExVat) * missing;
    vat -= ore(line.vatAmount) * missing;
  }
  const kr = (value: number) =>
    roundInvoiceMoney(multiplyInvoiceDecimals(invoiceDecimal(value), invoiceDecimal("0.01")));
  return { annual_ex_vat: kr(exVat), annual_vat: kr(vat), annual_inc_vat: kr(exVat + vat) };
}
