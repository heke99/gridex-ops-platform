// Owner decision 2026-12-19: the electricity invoice fee is removed (9 kap.
// 27 § ellagen). Customer-facing price text never mentions it.
import { describe, expect, it } from "vitest";

import {
  frozenPriceLines,
  frozenPriceSummary,
  pricingFacts,
} from "@/lib/customer-contracts/customerPriceText";
import { snapshotWithoutInvoiceFee } from "@/lib/pricing/electricityInvoiceFee";

function snapshot(invoiceFee: number) {
  return {
    invoice_fee_sek: invoiceFee,
    price_components_snapshot: [
      {
        component_code: "monthly_fee",
        component_type: "monthly_fee",
        name: "Månadsavgift",
        amount: 39,
        unit: "sek_month",
        calculation_type: "per_month",
      },
      {
        component_code: "invoice_fee",
        component_type: "invoice_fee",
        name: "Fakturaavgift",
        amount: invoiceFee,
        unit: "sek_invoice",
        calculation_type: "per_invoice",
      },
      {
        code: "paper_invoice_fee",
        name: "Pappersfaktura",
        amount: invoiceFee,
        unit: "sek_invoice",
      },
    ],
  };
}

describe("customer-facing price text", () => {
  it.each([0, 19])("leaves out an invoice fee of %s kr and keeps the monthly fee", (fee) => {
    const lines = frozenPriceLines(snapshot(fee));
    expect(lines.join(" ")).toMatch(/Månadsavgift: 39 kr\/mån/);
    expect(lines.join(" ")).not.toMatch(/faktura/i);
    expect(frozenPriceSummary(snapshot(fee))).not.toMatch(/faktura/i);
    expect(pricingFacts(snapshot(fee))).not.toHaveProperty("invoiceFeeSek");
    expect(pricingFacts(snapshot(fee)).monthlyFeeSek).toBe(39);
  });

  it("leaves out the invoice fee from a legacy snapshot without rows", () => {
    expect(frozenPriceLines({ monthly_fee_sek: 39, invoice_fee_sek: 19 })).toEqual([
      "39 kr/mån",
    ]);
  });

  it("never changes the stored snapshot", () => {
    const stored = snapshot(0);
    const before = structuredClone(stored);
    snapshotWithoutInvoiceFee(stored);
    expect(stored).toEqual(before);
  });
});
