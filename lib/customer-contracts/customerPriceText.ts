import {
  frozenPriceLines as frozenPriceLinesWithInvoiceFee,
  frozenPriceSummary as frozenPriceSummaryWithInvoiceFee,
  pricingFacts as pricingFactsWithInvoiceFee,
  type FrozenPriceTextOptions,
} from "./frozenPriceDisplay";
import { snapshotWithoutInvoiceFee } from "@/lib/pricing/electricityInvoiceFee";

// Owner decision 2026-12-19: the electricity invoice fee is removed (9 kap.
// 27 § ellagen). Customer-facing price text (signing page, agreement PDF,
// confirmation e-mail) never mentions it: not the hidden 0 kr marker the
// database keeps for publication, and not an older stored amount.

export type { FrozenPriceTextOptions };

export function frozenPriceSummary(
  snapshot: Record<string, unknown>,
  options: FrozenPriceTextOptions = {},
): string {
  return frozenPriceSummaryWithInvoiceFee(snapshotWithoutInvoiceFee(snapshot), options);
}

export function frozenPriceLines(
  snapshot: Record<string, unknown>,
  options: FrozenPriceTextOptions = {},
): string[] {
  return frozenPriceLinesWithInvoiceFee(snapshotWithoutInvoiceFee(snapshot), options);
}

export function pricingFacts(snapshot: Record<string, unknown>) {
  const { invoiceFeeSek: _removed, ...facts } = pricingFactsWithInvoiceFee(
    snapshotWithoutInvoiceFee(snapshot),
  );
  void _removed;
  return facts;
}
