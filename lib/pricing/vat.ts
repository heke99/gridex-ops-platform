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

function normalizedProductionVatRate(raw: unknown, maximum: 1 | 100, percentageField: boolean) {
  if (typeof raw !== "number" && typeof raw !== "string") return null;
  const source = String(raw).trim().replace(",", ".");
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i.exec(source);
  if (!match) return null;

  const [, sign, whole = "", fractionWithWhole, fractionWithoutWhole, exponent = "0"] = match;
  const fraction = fractionWithWhole ?? fractionWithoutWhole ?? "";
  const digits = (whole + fraction).replace(/^0+/, "");
  if (digits.length === 0) return { rate: 0, legacyRate: 0, decimalKey: "0" };
  if (sign === "-") return null;

  // The bounds and the legacy percentage threshold are powers of ten.
  // Compare their decimal positions and significant digits before rounding.
  const position = digits.length - fraction.length + Number(exponent);
  const abovePowerOfTen = digits[0] !== "1" || /[1-9]/.test(digits.slice(1));
  const maximumPosition = maximum === 1 ? 1 : 3;
  if (position > maximumPosition || (position === maximumPosition && abovePowerOfTen)) return null;

  const exceedsOne = position > 1 || (position === 1 && abovePowerOfTen);
  // Historical vat_rate also accepts percentages above one.
  const percentage = percentageField || exceedsOne;
  // Shift percentage text before converting it. Rounding twice can make equal copies disagree.
  const rate = typeof raw === "string"
    ? Number(`${digits}e${position - digits.length - (percentage ? 2 : 0)}`)
    : percentage ? raw / 100 : raw;
  if (!Number.isFinite(rate) || rate <= 0) return null;
  // Significant digits plus the position of the decimal point, in fractional units.
  const decimalKey = `${digits.replace(/([1-9])0+$/, "$1")}:${position - (percentage ? 2 : 0)}`;
  // Older contract snapshots stored the numeric result of dividing an already parsed percentage.
  const legacyRate = percentage && typeof raw === "string" ? Number(source) / 100 : rate;
  return { rate, legacyRate, decimalKey };
}

/** Validate both the submitted percent and its stored numeric fraction. */
export function requiredProductionVatPercent(raw: unknown): number {
  if (raw == null || (typeof raw === "string" && !raw.trim())) {
    throw new Error("Moms på produktionsersättning krävs när produktionsavräkning är aktiverad.");
  }
  const normalized = normalizedProductionVatRate(raw, 100, true);
  if (!normalized || (normalized.rate > 0 && normalized.legacyRate === 0)) {
    throw new Error("Moms på produktionsersättning måste vara ett giltigt procenttal mellan 0 och 100.");
  }
  return Number(String(raw).trim().replace(",", "."));
}

/** Read the explicit rate in a frozen production price snapshot. */
export function readProductionVatRate(production: Record<string, unknown>): number {
  const fields = [
    ["vat_rate_decimal", 1],
    ["vat_rate", 100],
    ["vat_rate_percent", 100],
  ] as const;
  const textualRates = new Set<string>();
  const rates = fields.flatMap(([field, maximum]) => {
    const raw = production[field];
    if (raw === null || raw === undefined) return [];
    const normalized = normalizedProductionVatRate(raw, maximum, field === "vat_rate_percent");
    if (normalized === null) {
      throw new Error("Produktionsavräkningens momssats är ogiltig i det låsta prissnapshotet.");
    }
    if (typeof raw === "string") textualRates.add(normalized.decimalKey);
    return [normalized];
  });
  const [first, ...otherRates] = rates;
  if (first === undefined) {
    throw new Error("Produktionsavräkningens momssats saknas i det låsta prissnapshotet.");
  }
  // Decimal and percentage copies can differ by one floating-point rounding step.
  if (textualRates.size > 1 || otherRates.some(other => {
    if (first.legacyRate > 0 && first.legacyRate === other.legacyRate) return false;
    return Math.abs(first.rate - other.rate) > Number.EPSILON * Math.max(first.rate, other.rate);
  })) {
    throw new Error("Produktionsavräkningens momssats är motstridig i det låsta prissnapshotet.");
  }
  return first.rate;
}
