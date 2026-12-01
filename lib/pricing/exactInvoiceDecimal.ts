import { isCanonicalUtiltsDecimal } from "@/lib/ediel/utilts/exactDecimal";

/** Finite decimals and proration ratios stay exact until money is finalized. */
export type ExactInvoiceDecimal = { numerator: bigint; denominator: bigint };

const zero = BigInt(0);
const one = BigInt(1);
const ten = BigInt(10);
const hundred = BigInt(100);

function reduced(numerator: bigint, denominator: bigint): ExactInvoiceDecimal {
  if (denominator === zero) throw new Error("invoice_decimal_division_by_zero");
  if (denominator < zero) return reduced(-numerator, -denominator);
  let a = numerator < zero ? -numerator : numerator;
  let b = denominator;
  while (b !== zero) [a, b] = [b, a % b];
  return { numerator: numerator / a, denominator: denominator / a };
}

export function invoiceDecimal(value: number | string): ExactInvoiceDecimal {
  const parsed = /^(-?)([0-9]+)(?:\.([0-9]+))?(?:e([+-]?[0-9]+))?$/i.exec(String(value));
  if (!parsed) throw new Error("invoice_decimal_invalid");
  const [, sign, whole, fraction = "", exponent = "0"] = parsed;
  const places = fraction.length - Number(exponent);
  if (!Number.isSafeInteger(places) || Math.abs(places) > 400) throw new Error("invoice_decimal_invalid");
  const units = BigInt(sign + whole + fraction);
  return places >= 0
    ? reduced(units, ten ** BigInt(places))
    : reduced(units * ten ** BigInt(-places), one);
}

/** Use the original source spelling when it retained a canonical decimal. */
export function invoiceSourceDecimal(raw: unknown, fallback: number): ExactInvoiceDecimal {
  return invoiceDecimal(isCanonicalUtiltsDecimal(raw) ? raw : fallback);
}

export function addInvoiceDecimals(a: ExactInvoiceDecimal, b: ExactInvoiceDecimal): ExactInvoiceDecimal {
  return reduced(a.numerator * b.denominator + b.numerator * a.denominator, a.denominator * b.denominator);
}

export function multiplyInvoiceDecimals(a: ExactInvoiceDecimal, b: ExactInvoiceDecimal): ExactInvoiceDecimal {
  return reduced(a.numerator * b.numerator, a.denominator * b.denominator);
}

export function divideInvoiceDecimals(a: ExactInvoiceDecimal, b: ExactInvoiceDecimal): ExactInvoiceDecimal {
  return reduced(a.numerator * b.denominator, a.denominator * b.numerator);
}

export function negateInvoiceDecimal(value: ExactInvoiceDecimal): ExactInvoiceDecimal {
  return { ...value, numerator: -value.numerator };
}

export function subtractInvoiceDecimals(a: ExactInvoiceDecimal, b: ExactInvoiceDecimal): ExactInvoiceDecimal {
  return addInvoiceDecimals(a, negateInvoiceDecimal(b));
}

export function invoiceDecimalToNumber(value: ExactInvoiceDecimal): number {
  return Number(value.numerator) / Number(value.denominator);
}

function roundToInteger(value: ExactInvoiceDecimal, scale: bigint): bigint {
  const units = value.numerator * scale;
  const absolute = units < zero ? -units : units;
  const rounded = absolute / value.denominator +
    (absolute % value.denominator * BigInt(2) >= value.denominator ? one : zero);
  return units < zero ? -rounded : rounded;
}

/** Explicit whole-krona adjustment preserves the configured legacy tie rule. */
export function roundConfiguredWholeKrona(value: ExactInvoiceDecimal): ExactInvoiceDecimal {
  const { numerator, denominator } = value;
  const halfShifted = numerator * BigInt(2) + denominator;
  const divisor = denominator * BigInt(2);
  const floor = halfShifted / divisor -
    (halfShifted < zero && halfShifted % divisor !== zero ? one : zero);
  return { numerator: floor, denominator: one };
}

export function invoiceMinorUnits(value: ExactInvoiceDecimal): bigint {
  return roundToInteger(value, hundred);
}

export function invoiceMinorUnitsToNumber(value: bigint): number {
  const cents = Number(value);
  if (!Number.isSafeInteger(cents)) throw new Error("invoice_minor_units_unsafe");
  const result = cents / 100;
  // The existing JSON DTO is numeric. Fail rather than publish a value whose
  // JSON decimal spelling cannot reproduce the exact minor-unit amount.
  if (invoiceMinorUnits(invoiceDecimal(result)) !== value) throw new Error("invoice_minor_units_unsafe");
  return result;
}

/**
 * OPS-1811C-08: round a decimal money value to whole öre, exact and half away
 * from zero (docs/billing/rounding-policy.md). Numbers are read through their
 * shortest decimal spelling, never scaled as binary floats. Never returns -0.
 */
export function roundInvoiceMoney(value: number | string | ExactInvoiceDecimal): number {
  const exact = typeof value === "object" ? value : invoiceDecimal(value);
  const rounded = invoiceMinorUnitsToNumber(invoiceMinorUnits(exact));
  return rounded === 0 ? 0 : rounded;
}

/** Presentation estimate: exact amount × exact factor, rounded once to öre. */
export function scaleInvoiceMoney(amount: number | string, factor: ExactInvoiceDecimal): number {
  return roundInvoiceMoney(multiplyInvoiceDecimals(invoiceDecimal(amount), factor));
}
