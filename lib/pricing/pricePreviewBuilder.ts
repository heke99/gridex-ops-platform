import type {
  PricingPreviewResult,
  UnfinalizedPricingLine,
} from "@/lib/pricing/types";
import {
  invoiceDecimal, invoiceMinorUnits, invoiceMinorUnitsToNumber,
  multiplyInvoiceDecimals,
} from "@/lib/pricing/exactInvoiceDecimal";

export function finalizePricingPreview(input: {
  billingUnderlayId?: string | null;
  lines: UnfinalizedPricingLine[];
  warnings?: string[];
  errors?: string[];
  vatRate?: number;
  rounding?: "invoice_decimal_v1";
}): PricingPreviewResult {
  const defaultVatRate = input.vatRate ?? 0.25;
  const sorted = [...input.lines].sort((a, b) => a.sortOrder - b.sortOrder);
  // OPS-1811C-08: one rule for preview, invoicing and rebilling. Each row net
  // is rounded once (half away from zero); VAT is computed once per rate group.
  const prepared: PreparedLine[] = sorted.map(({ unroundedAmountExVat, ...line }) => ({
    line,
    vatRate: effectiveVatRate(line, defaultVatRate),
    net: invoiceMinorUnits(unroundedAmountExVat ?? invoiceDecimal(line.amountExVat)),
  }));
  capDiscountsAtZero(prepared);
  const { totalNet, totalVat, vats } = roundedTotals(prepared);
  const lines = prepared.map(({ line, vatRate, net }, index) => ({
    ...line, vatRate, amountExVat: invoiceMinorUnitsToNumber(net),
    vatAmount: invoiceMinorUnitsToNumber(vats[index]),
    amountIncVat: invoiceMinorUnitsToNumber(net + vats[index]),
  }));
  return {
    status: input.errors?.length ? "failed" : "success",
    billingUnderlayId: input.billingUnderlayId ?? null,
    ...(input.rounding ? { roundingPolicy: input.rounding } : {}),
    totalExVat: invoiceMinorUnitsToNumber(totalNet),
    vatAmount: invoiceMinorUnitsToNumber(totalVat),
    totalIncVat: invoiceMinorUnitsToNumber(totalNet + totalVat),
    lines, warnings: input.warnings ?? [], errors: input.errors ?? [],
  };
}

function effectiveVatRate(line: UnfinalizedPricingLine, defaultVatRate: number): number {
  return line.metadata?.vat_rate_explicit !== true && line.vatRate === 0 && line.vatAmount === 0
    ? defaultVatRate : line.vatRate;
}

type PreparedLine = {
  line: Omit<UnfinalizedPricingLine, "unroundedAmountExVat">;
  vatRate: number;
  net: bigint;
};

const ZERO = BigInt(0);
const ONE = BigInt(1);

function roundedTotals(prepared: PreparedLine[]) {
  const buckets = new Map<number, { net: bigint; tax: bigint }>();
  let totalNet = ZERO;
  let totalVat = ZERO;
  const vats = prepared.map(({ vatRate, net }) => {
    const bucket = buckets.get(vatRate) ?? { net: ZERO, tax: ZERO };
    const nextNet = bucket.net + net;
    // Allocate the difference between successive rounded bucket totals.
    // Each bucket then reconciles exactly, even for mixed-sign rows.
    const nextTax = invoiceMinorUnits(multiplyInvoiceDecimals(
      { numerator: nextNet, denominator: BigInt(100) }, invoiceDecimal(vatRate),
    ));
    const vat = nextTax - bucket.tax;
    buckets.set(vatRate, { net: nextNet, tax: nextTax });
    totalNet += net;
    totalVat += vat;
    return vat;
  });
  return { totalNet, totalVat, vats };
}

function belowZero(prepared: PreparedLine[]): { net: bigint; gross: bigint } | null {
  const { totalNet, totalVat } = roundedTotals(prepared);
  return totalNet < ZERO || totalNet + totalVat < ZERO
    ? { net: totalNet, gross: totalNet + totalVat }
    : null;
}

/**
 * Owner rule: a discount stops at 0 kr. On the rounded invoice amounts, both
 * ex and inc VAT, the period never becomes a credit because of a discount.
 * The last discounts are reduced first; a reduced discount is shown as one
 * amount. Only lines the calculator marked as discounts are touched.
 */
function capDiscountsAtZero(prepared: PreparedLine[]) {
  const discounts = prepared
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.line.metadata?.discount_line === true && entry.net < ZERO)
    .reverse();
  for (const { entry } of discounts) {
    const deficit = belowZero(prepared);
    if (!deficit) return;
    const original = entry.net;
    const room = -entry.net;
    const factor = invoiceDecimal(1 + entry.vatRate);
    const needNet = deficit.net < ZERO ? -deficit.net : ZERO;
    const needGross = deficit.gross < ZERO
      ? (-deficit.gross * factor.denominator + factor.numerator - ONE) / factor.numerator
      : ZERO;
    const wanted = needNet > needGross ? needNet : needGross;
    entry.net += wanted < room ? wanted : room;
    // Per-rate VAT rounding can leave one öre; settle it on the same line.
    while (entry.net < ZERO && belowZero(prepared)) entry.net += ONE;
    // The gross estimate can overshoot by an öre: keep as much discount as
    // still leaves the period at or above 0 kr.
    while (entry.net > original) {
      entry.net -= ONE;
      if (belowZero(prepared)) {
        entry.net += ONE;
        break;
      }
    }
    if (entry.net === original) continue;
    const amount = invoiceMinorUnitsToNumber(entry.net);
    entry.line = {
      ...entry.line,
      quantity: 1,
      unit: "st",
      unitPriceExVat: amount,
      metadata: { ...(entry.line.metadata ?? {}), discount_capped_at_zero: true },
    };
  }
}
