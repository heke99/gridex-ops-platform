import { describe, expect, it } from "vitest";

import {
  ELECTRICITY_INVOICE_FEE_FORBIDDEN,
  ELECTRICITY_INVOICE_FEE_INVALID,
  ELECTRICITY_PER_INVOICE_UNIT_FORBIDDEN,
  isElectricityInvoiceFeeRow,
  newPriceRowInvoiceFeeProblem,
  removedElectricityInvoiceFee,
} from "@/lib/pricing/electricityInvoiceFee";
import { PRICE_UNIT_OPTIONS } from "@/lib/pricing/unitOptions";

// Owner decision 2026-12-19: the electricity invoice fee is removed entirely
// (9 kap. 27 § ellagen (1997:857)). The fixed monthly fee stays.

describe("the removed invoice fee input", () => {
  it("accepts nothing or 0 from older forms and partners", () => {
    for (const value of [undefined, null, "", "  ", 0, "0", "0,00", "0.0"])
      expect(removedElectricityInvoiceFee(value)).toBe(0);
  });

  it("refuses a positive fee with the Swedish legal reason", () => {
    for (const value of [19, "19", "0,01"])
      expect(() => removedElectricityInvoiceFee(value)).toThrow(
        ELECTRICITY_INVOICE_FEE_FORBIDDEN,
      );
    expect(ELECTRICITY_INVOICE_FEE_FORBIDDEN).toMatch(/avgift för fakturan enligt lag/);
    expect(ELECTRICITY_INVOICE_FEE_FORBIDDEN).toMatch(/månadsavgift/);
  });

  it("refuses a negative or unreadable fee", () => {
    for (const value of [-1, "abc", Number.NaN, {}])
      expect(() => removedElectricityInvoiceFee(value)).toThrow(
        ELECTRICITY_INVOICE_FEE_INVALID,
      );
  });
});

describe("rows that are the invoice fee", () => {
  it("recognises the invoice fee by code or type only", () => {
    expect(isElectricityInvoiceFeeRow({ componentCode: "invoice_fee" })).toBe(true);
    expect(isElectricityInvoiceFeeRow({ componentType: "Paper_Invoice_Fee" })).toBe(true);
    expect(isElectricityInvoiceFeeRow({ componentCode: "monthly_fee" })).toBe(false);
    expect(
      isElectricityInvoiceFeeRow({ componentCode: "portfolio_management_fee" }),
    ).toBe(false);
  });
});

describe("the price engine cannot create an invoice fee", () => {
  it("refuses an invoice fee row of any amount", () => {
    expect(
      newPriceRowInvoiceFeeProblem({ componentCode: "x", componentType: "invoice_fee", unit: "sek_month" }),
    ).toBe(ELECTRICITY_INVOICE_FEE_FORBIDDEN);
  });

  it("refuses kr per faktura for a fee but keeps it for portfolio management and discounts", () => {
    expect(
      newPriceRowInvoiceFeeProblem({ componentCode: "paper", componentType: "custom_addon", unit: "sek_invoice" }),
    ).toBe(ELECTRICITY_PER_INVOICE_UNIT_FORBIDDEN);
    expect(
      newPriceRowInvoiceFeeProblem({
        componentCode: "portfolio_management_fee",
        componentType: "portfolio_management_fee",
        unit: "sek_invoice",
      }),
    ).toBeNull();
    expect(
      newPriceRowInvoiceFeeProblem({ componentCode: "rabatt", componentType: "campaign_discount", unit: "sek_invoice" }),
    ).toBeNull();
    expect(
      newPriceRowInvoiceFeeProblem({ componentCode: "monthly_fee_49", componentType: "fixed_monthly_fee", unit: "sek_month" }),
    ).toBeNull();
  });

  it("no longer offers kr/faktura as a unit", () => {
    expect(PRICE_UNIT_OPTIONS.map((option) => option.value)).not.toContain("sek_invoice");
    expect(PRICE_UNIT_OPTIONS.map((option) => option.label)).not.toContain("kr/faktura");
  });
});
