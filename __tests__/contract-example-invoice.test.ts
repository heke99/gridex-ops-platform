import { describe, expect, it } from "vitest";

import {
  commercialComponentSchema,
  type CommercialPriceComponent,
} from "@/lib/pricing/commercialModel";
import { exampleInvoiceForRows } from "@/lib/pricing/exampleInvoice";

// The contract editor shows an example first month computed with the billing
// calculator, so what the admin sees is what the invoice does.

function row(patch: Partial<CommercialPriceComponent>): CommercialPriceComponent {
  return commercialComponentSchema.parse({
    component_reference: `ref_${patch.component_code ?? "row"}`,
    component_code: "row",
    internal_name: "Rad",
    customer_name: "Rad",
    internal_description: null,
    customer_description: null,
    component_type: "commercial_fee",
    amount: 0,
    unit: "sek_month",
    calculation_type: "per_month",
    calculation_base: null,
    vat_treatment: "standard",
    selection_policy: "mandatory",
    default_selected: true,
    customer_can_deselect: false,
    admin_must_select: false,
    informational_only: false,
    lifecycle: "recurring",
    periodization_rule: "full_month",
    invoice_line_name: "Rad",
    accounting_classification: "electricity_revenue",
    sort_order: 500,
    valid_from: null,
    valid_to: null,
    conditions: {},
    website_published: true,
    metadata: {},
    ...patch,
  });
}

describe("example invoice in the contract editor", () => {
  it("takes a percentage row from the unrounded energy amount, as the invoice does", () => {
    const percent = row({ amount: 7.5, unit: "percent", calculation_type: "percentage", calculation_base: "energy_cost_ex_vat" });
    // 1.15 kWh x 70 öre = 80.5 öre, rounded up; a binary product is 80.49... öre.
    const at = (quantityKwh: number, energyPriceOrePerKwh: number) => exampleInvoiceForRows({ quantityKwh, energyPriceOrePerKwh, components: [percent] });
    expect(at(1.15, 70).lines[0].amountExVat).toBe(0.81);
    // 100.0665 kr x 7.5 % = 7.5049875; from the rounded 100.07 it would be 7.50525.
    expect(at(100.0665, 100).lines[1].amountExVat).toBe(7.5);
  });

  it("shows energy and every default row under its invoice name", () => {
    const result = exampleInvoiceForRows({
      quantityKwh: 1_000,
      energyPriceOrePerKwh: 100,
      components: [
        row({ component_code: "service", invoice_line_name: "Serviceavgift", amount: 29 }),
        row({
          component_code: "start",
          invoice_line_name: "Startavgift kampanj",
          amount: 50,
          unit: "sek_once",
          calculation_type: "fixed_once",
          lifecycle: "once_per_contract",
        }),
        row({
          component_code: "app",
          invoice_line_name: "Appavgift",
          amount: 10,
          selection_policy: "customer_optional",
          default_selected: false,
          customer_can_deselect: true,
        }),
        row({
          component_code: "callout",
          invoice_line_name: "Utryckning",
          amount: 500,
          unit: "sek_event",
          calculation_type: "event_only",
          lifecycle: "event_only",
        }),
      ],
    });
    expect(result.errors).toEqual([]);
    const byName = new Map(result.lines.map((line) => [line.description, line.amountExVat]));
    expect(byName.get("Elenergi (exempelpris)")).toBe(1_000);
    expect(byName.get("Serviceavgift")).toBe(29);
    expect(byName.get("Startavgift kampanj")).toBe(50);
    expect(byName.has("Appavgift")).toBe(false);
    expect(byName.has("Utryckning")).toBe(false);
    expect(result.totalExVat).toBe(1_079);
    expect(result.totalIncVat).toBe(1_348.75);
  });

  it("stops a large discount at 0 kr, as the invoice does", () => {
    const result = exampleInvoiceForRows({
      quantityKwh: 100,
      energyPriceOrePerKwh: 100,
      components: [
        row({ component_code: "fee", invoice_line_name: "Avgift", amount: 20 }),
        row({
          component_code: "welcome",
          invoice_line_name: "Välkomstrabatt",
          component_type: "custom_discount",
          amount: -500,
        }),
      ],
    });
    expect(result.totalExVat).toBe(0);
    expect(result.totalIncVat).toBe(0);
    const discount = result.lines.find((line) => line.description === "Välkomstrabatt");
    expect(discount?.amountExVat).toBe(-120);
  });

  it("applies a percentage row to the energy cost", () => {
    const result = exampleInvoiceForRows({
      quantityKwh: 1_000,
      energyPriceOrePerKwh: 100,
      components: [
        row({
          component_code: "green",
          invoice_line_name: "Grön andel",
          amount: 10,
          unit: "percent",
          calculation_type: "percentage",
          calculation_base: "energy_cost_ex_vat",
        }),
      ],
    });
    expect(result.errors).toEqual([]);
    const green = result.lines.find((line) => line.description === "Grön andel");
    expect(green?.amountExVat).toBe(100);
  });
});

describe("example invoice with the contract's own fees", () => {
  it("adds the monthly and invoice fee fields when filled in", () => {
    const result = exampleInvoiceForRows({
      quantityKwh: 0,
      energyPriceOrePerKwh: 0,
      components: [],
      standardFees: { monthlyFeeSek: 39, invoiceFeeSek: null },
    });
    const byName = new Map(result.lines.map((line) => [line.description, line.amountExVat]));
    expect(byName.get("Månadsavgift")).toBe(39);
    expect(byName.has("Fakturaavgift")).toBe(false);
    expect(result.totalIncVat).toBe(48.75);
  });
});

describe("example invoice follows the contract's price shares", () => {
  it("cannot price a spot-based percent row on a fixed contract, as billing cannot", () => {
    const result = exampleInvoiceForRows({
      quantityKwh: 1_000,
      energyPriceOrePerKwh: 100,
      contractType: "fixed",
      components: [
        row({
          component_code: "spot_share",
          invoice_line_name: "Spotandel",
          amount: 10,
          unit: "percent",
          calculation_type: "percentage",
          calculation_base: "spot_cost",
        }),
      ],
    });
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.lines.some((line) => line.description === "Spotandel")).toBe(false);
  });

  it("prices it on a variable contract", () => {
    const result = exampleInvoiceForRows({
      quantityKwh: 1_000,
      energyPriceOrePerKwh: 100,
      contractType: "variable_monthly",
      components: [
        row({
          component_code: "spot_share",
          invoice_line_name: "Spotandel",
          amount: 10,
          unit: "percent",
          calculation_type: "percentage",
          calculation_base: "spot_cost",
        }),
      ],
    });
    expect(result.errors).toEqual([]);
    expect(result.lines.find((line) => line.description === "Spotandel")?.amountExVat).toBe(100);
  });
});

// Plan item 17: a mix contract can have 0 % spot or 0 % portfolio. Billing then
// has no such share, and a share below 100 % only carries its part of the energy.
describe("example invoice for a mix contract follows the actual shares", () => {
  const spotRow = row({
    component_code: "spot_share",
    invoice_line_name: "Spotandel",
    amount: 10,
    unit: "percent",
    calculation_type: "percentage",
    calculation_base: "spot_cost",
  });
  const portfolioRow = row({
    component_code: "portfolio_share",
    invoice_line_name: "Portföljandel",
    amount: 10,
    unit: "percent",
    calculation_type: "percentage",
    calculation_base: "portfolio_cost",
  });

  it("cannot price a spot row when the mix has 0 % spot", () => {
    const result = exampleInvoiceForRows({
      quantityKwh: 1_000,
      energyPriceOrePerKwh: 100,
      contractType: "mixed",
      shares: { spotWeightPercent: 0, portfolioWeightPercent: 100 },
      components: [spotRow, portfolioRow],
    });
    expect(result.errors).toEqual([expect.stringMatching(/Spotandel/)]);
    expect(result.lines.some((line) => line.description === "Spotandel")).toBe(false);
    expect(result.lines.find((line) => line.description === "Portföljandel")?.amountExVat).toBe(100);
  });

  it("cannot price a portfolio row when the mix has 0 % portfolio", () => {
    const result = exampleInvoiceForRows({
      quantityKwh: 1_000,
      energyPriceOrePerKwh: 100,
      contractType: "mixed",
      shares: { spotWeightPercent: 100, portfolioWeightPercent: 0 },
      components: [portfolioRow],
    });
    expect(result.errors).toEqual([expect.stringMatching(/Portföljandel/)]);
  });

  it("prices each share on its part of the energy", () => {
    const result = exampleInvoiceForRows({
      quantityKwh: 1_000,
      energyPriceOrePerKwh: 100,
      contractType: "mixed",
      shares: { spotWeightPercent: 40, portfolioWeightPercent: 60 },
      components: [spotRow, portfolioRow],
    });
    expect(result.errors).toEqual([]);
    const byName = new Map(result.lines.map((line) => [line.description, line.amountExVat]));
    expect(byName.get("Spotandel")).toBe(40);
    expect(byName.get("Portföljandel")).toBe(60);
  });

  it("keeps the old behaviour when the shares are not known", () => {
    const result = exampleInvoiceForRows({
      quantityKwh: 1_000,
      energyPriceOrePerKwh: 100,
      contractType: "mixed",
      components: [spotRow],
    });
    expect(result.lines.find((line) => line.description === "Spotandel")?.amountExVat).toBe(100);
  });
});
