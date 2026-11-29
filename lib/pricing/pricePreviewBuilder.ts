import type {
  PricingPreviewResult,
  UnfinalizedPricingLine,
} from "@/lib/pricing/types";
import {
  invoiceDecimal, invoiceMinorUnits, invoiceMinorUnitsToNumber,
  multiplyInvoiceDecimals,
} from "@/lib/pricing/exactInvoiceDecimal";

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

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
  if (input.rounding === "invoice_decimal_v1") {
    const zero = BigInt(0);
    const buckets = new Map<number, { net: bigint; tax: bigint }>();
    let totalNet = zero;
    let totalVat = zero;
    const lines = sorted.map(({ unroundedAmountExVat, ...line }) => {
      const vatRate = effectiveVatRate(line, defaultVatRate);
      const net = invoiceMinorUnits(unroundedAmountExVat ?? invoiceDecimal(line.amountExVat));
      const bucket = buckets.get(vatRate) ?? { net: zero, tax: zero };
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
      return {
        ...line, vatRate, amountExVat: invoiceMinorUnitsToNumber(net),
        vatAmount: invoiceMinorUnitsToNumber(vat), amountIncVat: invoiceMinorUnitsToNumber(net + vat),
      };
    });
    return {
      status: input.errors?.length ? "failed" : "success",
      billingUnderlayId: input.billingUnderlayId ?? null,
      roundingPolicy: input.rounding,
      totalExVat: invoiceMinorUnitsToNumber(totalNet),
      vatAmount: invoiceMinorUnitsToNumber(totalVat),
      totalIncVat: invoiceMinorUnitsToNumber(totalNet + totalVat),
      lines, warnings: input.warnings ?? [], errors: input.errors ?? [],
    };
  }
  const normalized = sorted.map((line) => {
    const vatRate = effectiveVatRate(line, defaultVatRate);
    const vatAmount = vatRate !== line.vatRate
      ? roundMoney(line.amountExVat * defaultVatRate)
      : roundMoney(line.vatAmount);
    return {
      ...line,
      vatRate,
      vatAmount,
      amountIncVat: roundMoney(line.amountExVat + vatAmount),
    };
  });

  const totalExVat = roundMoney(
    normalized.reduce((sum, line) => sum + line.amountExVat, 0),
  );
  const vatAmount = roundMoney(
    normalized.reduce((sum, line) => sum + line.vatAmount, 0),
  );
  const errors = input.errors ?? [];

  return {
    status: errors.length > 0 ? "failed" : "success",
    billingUnderlayId: input.billingUnderlayId ?? null,
    totalExVat,
    vatAmount,
    totalIncVat: roundMoney(totalExVat + vatAmount),
    lines: normalized,
    warnings: input.warnings ?? [],
    errors,
  };
}

function effectiveVatRate(line: UnfinalizedPricingLine, defaultVatRate: number): number {
  return line.metadata?.vat_rate_explicit !== true && line.vatRate === 0 && line.vatAmount === 0
    ? defaultVatRate : line.vatRate;
}
