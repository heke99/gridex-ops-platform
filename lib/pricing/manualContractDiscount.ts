/**
 * Plan row 14 (owner decision 2026-12-19): a discount set for one customer on
 * the customer card's manual contract is frozen as a price row, like the
 * catalog offer's "Kampanjrabatt", so the resolver and calculator bill it.
 *
 * Length follows campaignCoversPeriod: N whole billing months from the month
 * delivery starts. A length is required, as for a catalog offer: the offer
 * save command refuses a discount without whole months
 * (invalid_discount_configuration) and readiness blocks it
 * (discount_months_missing).
 */
export const MANUAL_DISCOUNT_UNITS = ["sek_month", "ore_per_kwh", "percent"] as const;

export type ManualDiscountUnit = (typeof MANUAL_DISCOUNT_UNITS)[number];

function isManualDiscountUnit(value: unknown): value is ManualDiscountUnit {
  return (MANUAL_DISCOUNT_UNITS as readonly unknown[]).includes(value);
}

function text(value: string | null | undefined): string | null {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed ? trimmed : null;
}

export function manualContractDiscountComponent(input: {
  value: number | null | undefined;
  unit: string | null | undefined;
  months?: number | null;
  campaignName?: string | null;
  campaignCode?: string | null;
  campaignVersion?: string | null;
}): Record<string, unknown> | null {
  if (input.value === null || input.value === undefined || input.value === 0) return null;
  if (!Number.isFinite(input.value) || input.value < 0)
    throw new Error("Rabatten måste vara ett positivt tal.");
  if (!isManualDiscountUnit(input.unit))
    throw new Error("Rabatten kräver en enhet: kr/månad, öre/kWh eller procent.");
  if (input.unit === "percent" && input.value > 100)
    throw new Error("En procentrabatt kan vara högst 100 procent.");
  const months = input.months ?? null;
  if (months === null || !Number.isInteger(months) || months < 1)
    throw new Error("Rabattens längd anges i hela månader, minst 1.");
  const calculationBase = input.unit === "percent" ? "energy_cost_ex_vat" : null;
  const campaignName = text(input.campaignName);
  return {
    component_code: "customer_discount",
    component_type: "campaign_discount",
    name: campaignName ? `Rabatt ${campaignName}` : "Rabatt",
    amount: input.value,
    unit: input.unit,
    calculation_type:
      input.unit === "ore_per_kwh"
        ? "discount_per_kwh"
        : input.unit === "percent"
          ? "percentage"
          : "discount_fixed",
    calculation_base: calculationBase,
    vat_applicable: true,
    invoice_line_visible: true,
    periodization_mode: "none",
    priority: 300,
    metadata: {
      duration_months: months,
      campaign_name: campaignName,
      campaign_code: text(input.campaignCode),
      campaign_version: text(input.campaignVersion),
      calculation_base: calculationBase,
      percentage_representation: input.unit === "percent" ? "0_to_100" : null,
      starts_on: null,
      starts_on_mode: "contract_start",
      lifecycle: "limited_campaign",
    },
  };
}
