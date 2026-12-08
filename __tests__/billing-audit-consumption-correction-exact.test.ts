// finding: OPS-1811C-08 (avrundningspolicy, en beräkning även för kreditrader)
// Audit 2026-12-02: en negativ konsumtionskorrigering (kreditfaktura) prissätts med samma
// exakta beräkning som en vanlig faktura. Policyn: "rounding: invoice_decimal_v1 styr bara
// taggning/kvitto mot SQL"; beloppen får inte bero på taggen.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { calculatePricingPreviewForUnderlay } from "@/lib/pricing/engine";
import { calculateBasePrice } from "@/lib/pricing/basePriceCalculator";
import { calculatePriceComponents } from "@/lib/pricing/priceComponentCalculator";
import { buildConsumptionCorrectionLines } from "@/lib/pricing/consumptionCorrectionSettlement";
import { finalizePricingPreview } from "@/lib/pricing/pricePreviewBuilder";
import { invoiceDecimal } from "@/lib/pricing/exactInvoiceDecimal";

const fixture = vi.hoisted(() => ({
  underlay: {} as Record<string, unknown>,
  contract: {} as Record<string, unknown>,
  stored: vi.fn(),
  rounding: [] as unknown[],
}));

vi.mock("@/lib/supabase/service", () => ({
  supabaseService: {
    from: (table: string) => {
      if (!["billing_underlays", "customer_contracts", "contract_price_snapshots"].includes(table))
        throw new Error(`Unexpected unit read: ${table}`);
      const predicates: Array<[string, unknown]> = [];
      const row = () => {
        const data = table === "billing_underlays" ? fixture.underlay
          : table === "customer_contracts" ? fixture.contract : {};
        return predicates.some(([k, v]) => data[k] !== v) ? null : data;
      };
      const query = {
        select: () => query,
        eq: (k: string, v: unknown) => { predicates.push([k, v]); return query; },
        in: () => query,
        single: async () => ({ data: row(), error: null }),
        maybeSingle: async () => ({ data: row(), error: null }),
      };
      return query;
    },
    rpc: async () => { throw new Error("Unexpected unit command"); },
  },
}));
vi.mock("@/lib/billing/invoiceReadiness", () => ({ assertBillingPeriodOpen: async () => undefined }));
vi.mock("@/lib/pricing/priceSourceResolver", async () => {
  const exact = await import("@/lib/pricing/exactInvoiceDecimal");
  return {
    resolvePricingConfiguration: async (input: { rounding?: string }) => {
      fixture.rounding.push(input.rounding);
      const isExact = input.rounding === "invoice_decimal_v1";
      return {
        baseComponents: [{ sourceType: "fixed", weightPercent: 100,
          ...(isExact ? { exactWeightPercent: exact.invoiceDecimal("100") } : {}) }],
        priceComponents: [{
          componentType: "markup_ore_per_kwh", name: "Påslag", calculationType: "per_kwh",
          amount: 70, unit: "ore_per_kwh", vatApplicable: true,
          ...(isExact ? { exactAmount: exact.invoiceDecimal("70") } : {}),
        }, {
          componentType: "fixed_monthly_fee", name: "Månadsavgift", calculationType: "fixed_monthly",
          amount: 49, unit: "sek_month", vatApplicable: true,
        }],
        vatRate: 0.25,
        warnings: [],
      };
    },
    resolveBasePriceSourceValues: async () => ({ fixedSekPerKwh: 0.7 }),
  };
});
vi.mock("@/lib/pricing/spot/spotImportScheduler", () => ({
  ensureSpotPricesForBillingMonth: async () => ({ imported: false }),
}));

beforeEach(() => {
  fixture.rounding = [];
  fixture.contract = {
    id: "unit-contract", company_id: "unit-company", status: "active",
    actual_start_date: "2026-01-01", fixed_price_ore_per_kwh: 70,
  };
  fixture.underlay = {
    id: "unit-underlay", company_id: "unit-company", customer_id: "unit-customer",
    metering_point_id: "unit-point", contract_id: "unit-contract", underlay_year: 2026,
    underlay_month: 9, total_kwh: 1.15, price_area: "SE3",
    energy_direction: "consumption_correction", settlement_type: "credit_invoice",
    pricing_snapshot: { contract_type: "fixed", vat_rate: 0.25 },
  };
});

const cents = (value: number) => Math.round(value * 100);

describe("consumption correction credit uses the exact invoice calculation", () => {
  it("credits 1,15 kWh × 0,70 kr and 1,15 kWh × 70 öre as −0,81 each (not the float −0,80)", async () => {
    const result = await calculatePricingPreviewForUnderlay({
      companyId: "unit-company", billingUnderlayId: "unit-underlay", persist: false,
    });
    expect(result.errors).toEqual([]);
    expect(result.status).toBe("success");
    // The monthly fee was charged on the preliminary invoice and is not credited.
    expect(result.lines.map((line) => cents(line.amountExVat))).toEqual([-81, -81]);
    expect([cents(result.totalExVat), cents(result.vatAmount), cents(result.totalIncVat)])
      .toEqual([-162, -41, -203]);
    // The SQL money tag is unchanged for credit runs.
    expect(result).not.toHaveProperty("roundingPolicy");
  });

  it("property: a correction credit is the exact negation of the same consumption charge", () => {
    let seed = 7;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const failures: string[] = [];
    for (let i = 0; i < 1500; i += 1) {
      const kwh = Math.floor(random() * 2_000_000) / 1000;
      const ore = Math.floor(random() * 30_000) / 100;
      const sek = Math.floor(random() * 3_000_000) / 1_000_000;
      const underlay = { quantityKwh: kwh, periodStart: "2026-09-01", periodEnd: "2026-10-01" } as never;
      const charge = (rounding?: "invoice_decimal_v1") => {
        const base = calculateBasePrice({
          underlay, sourceValues: { fixedSekPerKwh: sek } as never, rounding,
          components: [{ sourceType: "fixed", weightPercent: 100 } as never],
        });
        const components = calculatePriceComponents({
          underlay, baseAmountExVat: 0, vatRate: 0.25, rounding,
          exactBaseAmounts: rounding ? { total: base.lines[0].unroundedAmountExVat ?? invoiceDecimal(0) } : undefined,
          components: [{ componentType: "markup_ore_per_kwh", name: "P", calculationType: "per_kwh",
            amount: ore, unit: "ore_per_kwh", vatApplicable: true } as never],
        });
        return [...base.lines, ...components.lines];
      };
      const invoice = finalizePricingPreview({ lines: charge("invoice_decimal_v1"), rounding: "invoice_decimal_v1" });
      const credit = finalizePricingPreview({ lines: buildConsumptionCorrectionLines(charge("invoice_decimal_v1")) });
      const sameLines = invoice.lines.every((line, k) => cents(credit.lines[k].amountExVat) === -cents(line.amountExVat));
      if (!sameLines || cents(credit.totalExVat) !== -cents(invoice.totalExVat) ||
        cents(credit.vatAmount) !== -cents(invoice.vatAmount) || cents(credit.totalIncVat) !== -cents(invoice.totalIncVat)) {
        failures.push(`${kwh} kWh, ${sek} kr, ${ore} öre`);
      }
    }
    expect(failures).toEqual([]);
  });
});
