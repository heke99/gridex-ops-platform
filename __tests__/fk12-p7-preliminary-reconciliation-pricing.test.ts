// finding: FK-12 P7 (ägarbeslut 2026-12-19 punkt 8)
// När en preliminär faktura krediteras ska krediten vara exakt de sparade, redan kapade raderna
// i customer_invoice_lines. Slutfakturan räknas om helt (även fasta avgifter, eftersom krediten tar
// bort hela den preliminära fakturan) och kapar sin rabatt på nytt.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { calculatePricingPreviewForUnderlay } from "@/lib/pricing/engine";

type Row = Record<string, unknown>;
const companyA = "f7000000-0000-4000-8000-000000000001";
const companyB = "f7000000-0000-4000-8000-000000000002";
const customer = "f7000000-0000-4000-8000-000000000010";
const original = "f7000000-0000-4000-8000-000000000020";
const invoice = "f7000000-0000-4000-8000-000000000030";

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

const contract = { id: "f7-contract", company_id: companyA, customer_id: customer, status: "active",
  actual_start_date: "2026-01-01", fixed_price_ore_per_kwh: 50 };
const period = { billing_period_start_instant: "2026-09-30T22:00:00.000Z", billing_period_end_instant: "2026-10-31T23:00:00.000Z" };
const base = { company_id: companyA, customer_id: customer, metering_point_id: "f7-point", contract_id: "f7-contract",
  underlay_year: 2026, underlay_month: 12, billing_period_start: "2026-10-01", billing_period_end: "2026-11-01",
  price_area: "SE3", pricing_snapshot: { contract_type: "fixed", vat_rate: 0.25 } };

function creditLeg(payload: Row = {}): Row {
  return { ...base, id: "f7-credit", total_kwh: 120, energy_direction: "consumption_correction", settlement_type: "credit_invoice",
    source_system: "consumption_estimate_reconciliation",
    payload: { ...period, reconciliation_of: original, reconciliation_role: "credit_preliminary",
      credited_invoice_id: invoice, credited_line_count: 4, ...payload } };
}

// The issued preliminary invoice: energy 60,00, påslag 12,00, månadsavgift 49,00 and a welcome
// discount of 500 kr that was capped to −121,00 so the invoice never went below 0 kr. The VAT of
// each rate was rounded once on the rate's net sum, and one öre sits on the energy line.
const storedLines: Row[] = [
  { id: "f7-line-1", company_id: companyA, invoice_id: invoice, line_type: "base_price", description: "Preliminär – uppskattad förbrukning 2026-10 – Elpris",
    quantity: 120, unit: "kWh", unit_price: 0.5, amount_ex_vat: 60, vat_rate: 0.25, vat_amount: 15.01, amount_inc_vat: 75.01, sort_order: 1 },
  { id: "f7-line-2", company_id: companyA, invoice_id: invoice, line_type: "price_component", description: "Påslag",
    quantity: 120, unit: "kWh", unit_price: 0.1, amount_ex_vat: 12, vat_rate: 0.25, vat_amount: 3, amount_inc_vat: 15, sort_order: 2 },
  { id: "f7-line-3", company_id: companyA, invoice_id: invoice, line_type: "price_component", description: "Månadsavgift",
    quantity: 1, unit: "month", unit_price: 49, amount_ex_vat: 49, vat_rate: 0.25, vat_amount: 12.25, amount_inc_vat: 61.25, sort_order: 3 },
  { id: "f7-line-4", company_id: companyA, invoice_id: invoice, line_type: "price_component", description: "Välkomstrabatt",
    quantity: 1, unit: "month", unit_price: -121, amount_ex_vat: -120.99, vat_rate: 0.25, vat_amount: -30.26, amount_inc_vat: -151.25, sort_order: 4 },
];
const issued = { id: invoice, company_id: companyA, customer_id: customer, billing_underlay_id: original, status: "sent",
  invoice_number: "F-100042", source_system: "canonical_invoice_export", amount_ex_vat: 0.01, vat_amount: 0, amount_inc_vat: 0.01 };

beforeEach(() => {
  fixture.configCalls = 0;
  fixture.reads = [];
  fixture.tables = {
    billing_underlays: [creditLeg()],
    customer_contracts: [contract],
    contract_price_snapshots: [],
    customer_invoices: [issued, { ...issued, company_id: companyB }],
    customer_invoice_lines: [...storedLines, { ...storedLines[0], id: "f7-foreign", company_id: companyB }],
  };
});

const price = (id = "f7-credit", companyId = companyA) =>
  calculatePricingPreviewForUnderlay({ companyId, billingUnderlayId: id, persist: false });
const cents = (value: number) => Math.round(value * 100);

describe("P7: the preliminary credit is exactly the stored lines", () => {
  it("credits every stored line negated, the capped discount included, without recalculating", async () => {
    const result = await price();
    expect(result.errors).toEqual([]);
    expect(result.status).toBe("success");
    expect(fixture.configCalls).toBe(0);
    expect(result.lines.map((line) => [cents(line.amountExVat), cents(line.vatAmount), cents(line.amountIncVat), line.vatRate]))
      .toEqual([[-6000, -1501, -7501, 0.25], [-1200, -300, -1500, 0.25], [-4900, -1225, -6125, 0.25], [12099, 3026, 15125, 0.25]]);
    expect(result.lines.map((line) => [line.quantity, line.unit, line.unitPriceExVat])).toEqual([
      [120, "kWh", -0.5], [120, "kWh", -0.1], [1, "month", -49], [1, "month", 121],
    ]);
    expect(result.lines.every((line) => line.metadata?.credited_invoice_id === invoice)).toBe(true);
    expect(result.lines.map((line) => line.metadata?.credited_invoice_line_id)).toEqual(["f7-line-1", "f7-line-2", "f7-line-3", "f7-line-4"]);
    expect(result.lines[0].description).toBe(
      "Avräkning 2026-10 (preliminär faktura F-100042 krediteras) – Preliminär – uppskattad förbrukning 2026-10 – Elpris");
    expect([cents(result.totalExVat), cents(result.vatAmount), cents(result.totalIncVat)]).toEqual([-1, 0, -1]);
    expect(result).not.toHaveProperty("roundingPolicy");
    // Every read of invoice data is bound to the company.
    for (const read of fixture.reads.filter(({ table }) => table.startsWith("customer_invoice"))) {
      expect(read.predicates).toContainEqual(["company_id", companyA]);
    }
  });

  it.each([
    { name: "the invoice belongs to another underlay", invoice: { billing_underlay_id: "f7-other" } },
    { name: "the invoice belongs to another customer", invoice: { customer_id: "f7-other-customer" } },
    { name: "the invoice is still a draft", invoice: { status: "draft" } },
    { name: "the invoice was already credited", invoice: { status: "credited" } },
    { name: "the invoice is a consolidated invoice", invoice: { source_system: "invoice_group_v1" } },
    { name: "the stored total disagrees with the invoice", invoice: { amount_inc_vat: 0.02 } },
  ])("refuses the credit when $name", async ({ invoice: change }) => {
    fixture.tables.customer_invoices = [{ ...issued, ...change }];
    const result = await price();
    expect(result.status).toBe("failed");
    expect(result.lines).toEqual([]);
    expect(result.errors.join(" ")).toContain("reconciliation_credit_basis_invalid");
    expect(fixture.configCalls).toBe(0);
  });

  it("refuses when a stored line is missing from the bound count", async () => {
    fixture.tables.customer_invoice_lines = storedLines.slice(0, 3);
    const result = await price();
    expect(result.status).toBe("failed");
    expect(result.errors.join(" ")).toContain("reconciliation_credit_basis_invalid");
  });

  it("refuses a credit leg without a bound invoice instead of recalculating it", async () => {
    fixture.tables.billing_underlays = [creditLeg({ credited_invoice_id: undefined })];
    const result = await price();
    expect(result.status).toBe("failed");
    expect(result.errors.join(" ")).toContain("reconciliation_credit_basis_invalid");
    expect(fixture.configCalls).toBe(0);
  });

  it("never reads another company's invoice for the credit", async () => {
    fixture.tables.customer_invoices = [{ ...issued, company_id: companyB }];
    const result = await price();
    expect(result.status).toBe("failed");
    expect(result.errors.join(" ")).toContain("reconciliation_credit_basis_invalid");
  });
});

describe("P7: the final invoice is recalculated and caps its discount again", () => {
  beforeEach(() => {
    fixture.tables.billing_underlays = [{ ...base, id: "f7-charge", total_kwh: 100, energy_direction: "consumption",
      settlement_type: "invoice", source_system: "consumption_estimate_reconciliation",
      payload: { ...period, reconciliation_of: original, reconciliation_role: "charge_final", credited_invoice_id: invoice } }];
  });

  it("charges the fixed fee again and caps the discount so the final invoice stays at 0 kr or more", async () => {
    const result = await price("f7-charge");
    expect(result.errors).toEqual([]);
    expect(result.status).toBe("success");
    expect(fixture.configCalls).toBe(1);
    const byName = (name: string) => result.lines.find((line) => line.description.endsWith(name));
    expect(cents(byName("Månadsavgift")!.amountExVat)).toBe(4900);
    // 100 kWh × 0,50 + 100 kWh × 0,10 + 49,00 = 109,00; the 500 kr discount is capped to −109,00.
    expect(cents(byName("Välkomstrabatt")!.amountExVat)).toBe(-10900);
    expect([cents(result.totalExVat), cents(result.vatAmount), cents(result.totalIncVat)]).toEqual([0, 0, 0]);
    expect(result.roundingPolicy).toBe("invoice_decimal_v1");
    expect(result.lines.every((line) => line.description.startsWith("Avräkning 2026-10 (faktisk förbrukning) – "))).toBe(true);
  });
});
