export const SWEDISH_STANDARD_VAT_RATE = 0.25;
export const SWEDISH_STANDARD_VAT_PERCENT = 25;

/** Future consumption authoring accepts the canonical rate or its percentage. */
export function standardConsumptionVatPercent(value: unknown): number {
  if (value === null || value === undefined ||
    (typeof value === "string" && value.trim() === "")) {
    return SWEDISH_STANDARD_VAT_PERCENT;
  }
  const parsed = typeof value === "number"
    ? value
    : typeof value === "string"
      ? Number(value.trim().replace(",", "."))
      : Number.NaN;
  if (!Number.isFinite(parsed) ||
    (parsed !== SWEDISH_STANDARD_VAT_RATE && parsed !== SWEDISH_STANDARD_VAT_PERCENT)) {
    throw new Error("Moms för nya konsumtionspriser måste vara 25 procent.");
  }
  return SWEDISH_STANDARD_VAT_PERCENT;
}

/** Read the explicit rate in a frozen production price snapshot. */
export function readProductionVatRate(production: Record<string, unknown>): number {
  const fields = [
    ["vat_rate_decimal", 1],
    ["vat_rate", 100],
    ["vat_rate_percent", 100],
  ] as const;
  const rates = fields.flatMap(([field, maximum]) => {
    const raw = production[field];
    if (raw === null || raw === undefined) return [];
    const parsed = typeof raw === "number" ? raw
      : typeof raw === "string" && /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?$/.test(raw.trim())
        ? Number(raw.trim().replace(",", ".")) : Number.NaN;
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > maximum) {
      throw new Error("Produktionsavräkningens momssats är ogiltig i det låsta prissnapshotet.");
    }
    // Historical vat_rate also accepts percentages above one.
    return [field === "vat_rate_percent" || parsed > 1 ? parsed / 100 : parsed];
  });
  const [rate, ...otherRates] = rates;
  if (rate === undefined) {
    throw new Error("Produktionsavräkningens momssats saknas i det låsta prissnapshotet.");
  }
  // Decimal and percentage copies can differ by one floating-point rounding step.
  if (otherRates.some(other => Math.abs(rate - other) > Number.EPSILON * Math.max(rate, other))) {
    throw new Error("Produktionsavräkningens momssats är motstridig i det låsta prissnapshotet.");
  }
  return rate;
}
