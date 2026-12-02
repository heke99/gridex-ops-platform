import type { PriceComponent, UnfinalizedPricingLine } from "@/lib/pricing/types";
import { negateInvoiceDecimal } from "@/lib/pricing/exactInvoiceDecimal";

export function isConsumptionCorrectionVariableComponent(
  component: Pick<PriceComponent, "calculationType" | "unit">,
): boolean {
  const signature =
    `${component.calculationType ?? ""} ${component.unit ?? ""}`.toLowerCase();
  return (
    signature.includes("kwh") ||
    signature.includes("percentage") ||
    signature.includes("percent_of_spot")
  );
}

export function buildConsumptionCorrectionLines(
  lines: UnfinalizedPricingLine[],
): UnfinalizedPricingLine[] {
  return lines.map(({ unroundedAmountExVat, ...line }) => ({
    ...line,
    // The exact row amount is what finalization rounds; it must be credited too.
    ...(unroundedAmountExVat ? { unroundedAmountExVat: negateInvoiceDecimal(unroundedAmountExVat) } : {}),
    description: `Korrigering – ${line.description}`,
    unitPriceExVat: line.unitPriceExVat === null ? null : -line.unitPriceExVat,
    amountExVat: -line.amountExVat,
    vatAmount: -line.vatAmount,
    amountIncVat: -line.amountIncVat,
    metadata: {
      ...(line.metadata ?? {}),
      energy_direction: "consumption_correction",
      settlement_type: "credit_invoice",
      reversal_reason: "negative_consumption_metering_correction",
    },
  }));
}
