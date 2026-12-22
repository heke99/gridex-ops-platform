// finding: ägarbeslut 2026-12-19 punkt 9 — producerad volym på fakturan
// Kundens produktion under perioden (kWh) visas på förbrukningsfakturan som en informationsrad på 0 kr.
// Raden ändrar aldrig fakturans belopp och läggs bara på en vanlig förbrukningsfaktura.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { calculatePricingPreviewForUnderlay } from "@/lib/pricing/engine";

type Row = Record<string, unknown>;
const companyA = "f9000000-0000-4000-8000-000000000001";
const customer = "f9000000-0000-4000-8000-000000000010";

const fixture = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  reads: [] as Array<{ table: string; predicates: Array<[string, unknown]> }>,
  configCalls: 0,
}));

vi.mock("@/lib/supabase/service", () => ({
  supabaseService: {
    from: (table: string) => {
      const predicates: Array<[string, unknown]> = [];
      fixture.reads.push({ table, predicates });
      const rows = () => (fixture.tables[table] ?? []).filter((row) => predicates.every(([k, v]) => row[k] === v));
      const query = {
        select: () => query,
        eq: (k: string, v: unknown) => { predicates.push([k, v]); return query; },
        in: () => query,
        order: () => query,
        limit: () => query,
        single: async () => ({ data: rows()[0] ?? null, error: rows()[0] ? null : { message: "not found" } }),
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => resolve({ data: rows(), error: null }),
      };
      return query;
    },
    rpc: async (name: string) => {
      if (name === "gridex_manual_invoice_lines_for_pricing_v1") return { data: [], error: null };
      throw new Error("Unexpected unit command");
    },
  },
}));
vi.mock("@/lib/billing/invoiceReadiness", () => ({ assertBillingPeriodOpen: async () => undefined }));
vi.mock("@/lib/pricing/spot/spotImportScheduler", () => ({
  ensureSpotPricesForBillingMonth: async () => ({ imported: false }),
}));
vi.mock("@/lib/pricing/priceSourceResolver", async () => {
  const exact = await import("@/lib/pricing/exactInvoiceDecimal");
  return {
    resolvePricingConfiguration: async () => {
      fixture.configCalls += 1;
      return {
        baseComponents: [{ sourceType: "fixed", weightPercent: 100, exactWeightPercent: exact.invoiceDecimal("100") }],
        priceComponents: [
          { componentType: "markup_ore_per_kwh", name: "Påslag", calculationType: "per_kwh", amount: 10,
            unit: "ore_per_kwh", vatApplicable: true, exactAmount: exact.invoiceDecimal("10") },
          { componentType: "fixed_monthly_fee", name: "Månadsavgift", calculationType: "fixed_monthly",
            amount: 49, unit: "sek_month", vatApplicable: true },
          { componentType: "campaign_discount", name: "Välkomstrabatt", calculationType: "discount_fixed",
            amount: 500, unit: "sek_month", vatApplicable: true, priority: 200 },
        ],
        vatRate: 0.25,
        warnings: [],
      };
    },
    resolveBasePriceSourceValues: async () => ({ fixedSekPerKwh: 0.5 }),
  };
});

const contract = { id: "f9-contract", company_id: companyA, customer_id: customer, status: "active",
  actual_start_date: "2026-01-01", fixed_price_ore_per_kwh: 50 };
const consumption = { id: "f9-consumption", company_id: companyA, customer_id: customer, metering_point_id: "f9-point",
  contract_id: "f9-contract", underlay_year: 2026, underlay_month: 11, total_kwh: 100, price_area: "SE3",
  energy_direction: "consumption", settlement_type: "invoice", pricing_snapshot: { contract_type: "fixed", vat_rate: 0.25 },
  payload: {} as Row };
const information = (produced: string, series = "production") => ({ produced_kwh: produced, series, source_row_count: 1,
  period_start: "2026-10-31T23:00:00.000Z", period_end: "2026-11-30T23:00:00.000Z" });

beforeEach(() => {
  fixture.configCalls = 0;
  fixture.reads = [];
  fixture.tables = { billing_underlays: [], customer_contracts: [contract], contract_price_snapshots: [] };
});

async function price(payload: Row, override: Row = {}) {
  fixture.tables.billing_underlays = [{ ...consumption, ...override, payload }];
  return calculatePricingPreviewForUnderlay({ companyId: companyA, billingUnderlayId: "f9-consumption", persist: false });
}
const cents = (value: number) => Math.round(value * 100);

describe("produced volume on the consumption invoice", () => {
  it("adds a 0 kr information line with the produced kWh and leaves every amount unchanged", async () => {
    const without = await price({});
    const result = await price({ production_information: information("123.25") });
    expect(result.status).toBe("success");
    const info = result.lines.filter((line) => line.lineType === "production_information");
    expect(info).toEqual([expect.objectContaining({
      description: "Din elproduktion under perioden: 123,25 kWh (information, ingår inte i fakturans belopp)",
      quantity: 123.25, unit: "kWh", unitPriceExVat: null, amountExVat: 0, vatAmount: 0, amountIncVat: 0, vatRate: 0.25,
      metadata: expect.objectContaining({ informational: true, production_series: "production", produced_kwh: "123.25" }),
    })]);
    expect(result.lines.filter((line) => line.lineType !== "production_information")).toEqual(without.lines);
    expect([cents(result.totalExVat), cents(result.vatAmount), cents(result.totalIncVat)])
      .toEqual([cents(without.totalExVat), cents(without.vatAmount), cents(without.totalIncVat)]);
  });

  it("names a net production series as net production", async () => {
    const result = await price({ production_information: information("80.5", "net_production") });
    expect(result.lines.find((line) => line.lineType === "production_information")?.description)
      .toBe("Din nettoproduktion (inmatad el) under perioden: 80,5 kWh (information, ingår inte i fakturans belopp)");
  });

  it.each([
    { name: "no production", payload: {} },
    { name: "zero production", payload: { production_information: information("0") } },
    { name: "a value that is not an exact decimal", payload: { production_information: information("1e3") } },
    { name: "a negative value", payload: { production_information: information("-5") } },
  ])("adds no information line for $name", async ({ payload }) => {
    const result = await price(payload);
    expect(result.lines.some((line) => line.lineType === "production_information")).toBe(false);
  });

  it("does not add the line to a consumption correction credit", async () => {
    const result = await price({ production_information: information("10") },
      { energy_direction: "consumption_correction", settlement_type: "credit_invoice" });
    expect(result.lines.some((line) => line.lineType === "production_information")).toBe(false);
  });
});

describe("produced volume in the portal invoice view", () => {
  it("labels the information line instead of 'Övrigt'", async () => {
    const { portalInvoiceLineTypeLabel } = await import("@/lib/customer-portal/labels");
    expect(portalInvoiceLineTypeLabel("production_information")).toBe("Din elproduktion (information)");
  });
});
