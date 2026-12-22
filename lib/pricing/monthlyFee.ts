import { explicitMonthlyProrationEnabled } from "@/lib/pricing/priceComponentCalculator";
import type { PriceComponent } from "@/lib/pricing/types";
import { normalizePricingUnitForComponent } from "@/lib/pricing/unitConversion";

// Owner decision B2 (2026-12-19): the monthly fee is one full fee per month, never per day. When a
// month is billed in two parts because the price changed inside it (binding end), the fee is
// charged on one part: the first, or the part with the lower fee when the fees differ. The billing
// engine marks the other parts and pricing leaves the fee out there.

const MONTHLY_FEE_CODES = new Set(["monthly_fee", "fixed_monthly_fee"]);

/** The customer's ordinary monthly fee: per month, not per site and without an explicit proration policy. */
export function isFullMonthFee(component: PriceComponent): boolean {
  return (MONTHLY_FEE_CODES.has(component.componentType) || MONTHLY_FEE_CODES.has(component.componentCode ?? "")) &&
    component.unit !== "sek_site_month" &&
    normalizePricingUnitForComponent(component) === "sek_month" &&
    !explicitMonthlyProrationEnabled(component);
}

export type MonthlyFeeBasis = { rule: "full_month_once"; charged_in_period_from: string };

/** True when the month's fee is charged on another part of the same month. */
export function monthlyFeeChargedInEarlierPart(payload: unknown): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const basis = (payload as Record<string, unknown>).monthly_fee_basis as Partial<MonthlyFeeBasis> | null | undefined;
  return basis?.rule === "full_month_once" && typeof basis.charged_in_period_from === "string";
}
