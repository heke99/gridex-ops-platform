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

function normalizedProductionVatRate(raw: unknown, maximum: 1 | 100, percentageField: boolean): number | null {
  if (typeof raw !== "number" && typeof raw !== "string") return null;
  const source = String(raw).trim().replace(",", ".");
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i.exec(source);
  if (!match) return null;

  const [, sign, whole = "", fractionWithWhole, fractionWithoutWhole, exponent = "0"] = match;
  const fraction = fractionWithWhole ?? fractionWithoutWhole ?? "";
  const digits = (whole + fraction).replace(/^0+/, "");
  if (digits.length === 0) return 0;
  if (sign === "-") return null;

  // The bounds and the legacy percentage threshold are powers of ten.
  // Compare their decimal positions and significant digits before rounding.
  const position = digits.length - fraction.length + Number(exponent);
  const abovePowerOfTen = digits[0] !== "1" || /[1-9]/.test(digits.slice(1));
  const maximumPosition = maximum === 1 ? 1 : 3;
  if (position > maximumPosition || (position === maximumPosition && abovePowerOfTen)) return null;

  const exceedsOne = position > 1 || (position === 1 && abovePowerOfTen);
  const parsed = Number(source);
  // Historical vat_rate also accepts percentages above one.
  const rate = percentageField || exceedsOne ? parsed / 100 : parsed;
  return Number.isFinite(rate) && rate > 0 ? rate : null;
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
    const rate = normalizedProductionVatRate(raw, maximum, field === "vat_rate_percent");
    if (rate === null) {
      throw new Error("Produktionsavräkningens momssats är ogiltig i det låsta prissnapshotet.");
    }
    return [rate];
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
