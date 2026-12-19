import { describe, expect, it } from "vitest";

import {
  buildCanonicalContractPricingCommand,
  parseCanonicalInvoiceFee,
} from "@/lib/pricing/canonicalInvoiceFee";
import { unitsForRow } from "@/lib/pricing/commercialComponentLabels";
import {
  commercialComponentSchema,
  type CommercialPriceComponent,
} from "@/lib/pricing/commercialModel";
import { normalizeContractPricing } from "@/lib/pricing/contractPricingVersioning";
import {
  ELECTRICITY_INVOICE_FEE_FORBIDDEN,
  commercialRowInvoiceFeeProblem,
  separateInvoiceFeeProblem,
} from "@/lib/pricing/electricityInvoiceFee";
import { exampleInvoiceForRows } from "@/lib/pricing/exampleInvoice";
import { calculatePriceComponents } from "@/lib/pricing/priceComponentCalculator";
import type { BillingUnderlayInput, PriceComponent } from "@/lib/pricing/types";

// Avtalsgranskning 2026-12-17, AVT-059: an electricity supplier may not charge
// for the invoice (9 kap. 27 § ellagen (1997:857)), and a payment-method fee
// may not exceed the cost (9 kap. 29 §); the guard blocks delivery- and
// payment-method fees entirely. A fixed monthly fee stays allowed.

const underlay: BillingUnderlayInput = {
  companyId: "company-1",
  customerId: null,
  meteringPointId: null,
  priceArea: "SE3",
  quantityKwh: 1_000,
  periodStart: "2027-01-01",
  periodEnd: "2027-02-01",
  activeFrom: "2027-01-01",
  invoiceCreated: true,
  isFirstContractPeriod: true,
  isFirstSitePeriod: true,
  annualChargeDue: true,
  siteCount: 1,
};

function component(patch: Partial<PriceComponent>): PriceComponent {
  return {
    componentCode: "invoice_fee",
    componentType: "invoice_fee",
    name: "Fakturaavgift",
    calculationType: "per_invoice",
    amount: 19,
    unit: "sek_invoice",
    lifecycle: "per_invoice",
    ...patch,
  };
}

function calculate(components: PriceComponent[]) {
  return calculatePriceComponents({
    underlay,
    components,
    baseAmountExVat: 1_000,
    vatRate: 0.25,
  });
}

function row(patch: Partial<CommercialPriceComponent>): CommercialPriceComponent {
  return commercialComponentSchema.parse({
    component_reference: "ref_row",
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

describe("AVT-059: the calculator is the final check for every channel", () => {
  it("stops a 19 kr invoice fee with an error and adds no row for it", () => {
    const result = calculate([component({})]);
    expect(result.errors).toEqual([
      expect.stringMatching(/Fakturaavgift: Elavtal får inte ha någon avgift för fakturan/),
    ]);
    expect(result.lines).toEqual([]);
  });

  it("stops a custom row charged per invoice, whatever its name", () => {
    const result = calculate([
      component({
        componentCode: "paper",
        componentType: "commercial_fee",
        name: "Pappersfaktura",
      }),
    ]);
    expect(result.errors).toHaveLength(1);
    expect(result.lines).toEqual([]);
  });

  it("keeps an agreed monthly fee and never bills the 0 kr invoice fee marker", () => {
    const result = calculate([
      component({ amount: 0 }),
      component({
        componentCode: "monthly_fee",
        componentType: "monthly_fee",
        name: "Månadsavgift",
        calculationType: "per_month",
        unit: "sek_month",
        lifecycle: "recurring",
        amount: 39,
      }),
    ]);
    expect(result.errors).toEqual([]);
    expect(result.lines.map((line) => [line.description, line.amountExVat])).toEqual([
      ["Månadsavgift", 39],
    ]);
  });

  it("keeps a portfolio management fee charged per invoice", () => {
    const result = calculate([
      component({
        componentCode: "portfolio_management_fee",
        componentType: "portfolio_management_fee",
        name: "Portföljförvaltningsavgift",
        calculationType: "fixed_once",
        lifecycle: undefined,
        amount: 25,
      }),
    ]);
    expect(result.errors).toEqual([]);
    expect(result.lines[0]?.amountExVat).toBe(25);
  });

  it("does not count a discount per invoice as a fee", () => {
    expect(
      separateInvoiceFeeProblem({
        componentType: "custom_discount",
        unit: "sek_invoice",
        lifecycle: "per_invoice",
        amount: 10,
      }),
    ).toBeNull();
  });

  it("leaves the removed invoice fee out of the editor's example invoice", () => {
    const result = exampleInvoiceForRows({
      components: [],
      quantityKwh: 1_000,
      energyPriceOrePerKwh: 100,
      // An older caller may still pass it; it is never a row.
      standardFees: { monthlyFeeSek: 39, invoiceFeeSek: 19 },
    });
    expect(result.errors).toEqual([]);
    expect(result.lines.map((line) => line.description)).toEqual([
      "Elenergi (exempelpris)",
      "Månadsavgift",
    ]);
  });
});

describe("AVT-059: saving a contract", () => {
  it("accepts 0 and a missing fee but refuses 19 kr", () => {
    expect(parseCanonicalInvoiceFee("0", { required: true })).toBe(0);
    expect(parseCanonicalInvoiceFee("", { required: false })).toBeNull();
    expect(() => parseCanonicalInvoiceFee("19", { required: true })).toThrow(
      /avgift för fakturan/,
    );
    expect(() =>
      buildCanonicalContractPricingCommand({
        pricingModel: "variable_monthly",
        pricingSnapshot: {},
        invoiceFeeSek: 19,
      }),
    ).toThrow(/avgift för fakturan/);
  });

  it("records the hidden 0 kr marker the database needs when the field is gone", () => {
    for (const invoiceFeeSek of [undefined, null, "", "0", 0]) {
      const command = buildCanonicalContractPricingCommand({
        pricingModel: "variable_monthly",
        pricingSnapshot: {
          price_components: [{ component_code: "monthly_fee", amount: 39 }],
        },
        invoiceFeeSek,
      });
      expect(command.invoice_fee_sek).toBe(0);
      const invoiceFees = (
        command.pricing_snapshot.price_components as Record<string, unknown>[]
      ).filter((row) => row.component_code === "invoice_fee");
      expect(invoiceFees).toEqual([
        expect.objectContaining({ amount: 0, website_card_visible: false }),
      ]);
    }
    expect(() =>
      buildCanonicalContractPricingCommand({
        pricingModel: "variable_monthly",
        pricingSnapshot: {
          price_components: [{ component_code: "invoice_fee", amount: 19 }],
        },
      }),
    ).toThrow(/avgift för fakturan/);
  });

  it("refuses an invoice fee and a per-invoice optional fee in the price model", () => {
    const base = {
      name: "Rörligt",
      contractType: "variable_monthly" as const,
      customerType: "private" as const,
      spotMarkupOrePerKwh: "4",
      monthlyFeeSek: "39",
      vatRate: "25",
    };
    // The price model keeps its own copy of the text; it must stay the same.
    expect(() => normalizeContractPricing({ ...base, invoiceFeeSek: "19" })).toThrow(
      ELECTRICITY_INVOICE_FEE_FORBIDDEN,
    );
    expect(() =>
      normalizeContractPricing({
        ...base,
        optionalFeeLines: "Pappersfaktura|19|sek_invoice",
      }),
    ).toThrow(/avgift för fakturan/);
    for (const invoiceFeeSek of ["0", undefined, ""]) {
      const allowed = normalizeContractPricing({ ...base, invoiceFeeSek });
      expect(allowed.snapshot.price_components).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            component_code: "invoice_fee",
            amount: 0,
            website_card_visible: false,
            invoice_line_visible: false,
          }),
          expect.objectContaining({ component_code: "monthly_fee", amount: 39 }),
        ]),
      );
      expect(JSON.stringify(allowed)).not.toMatch(/fakturaavgift \d/i);
    }
    expect(() => normalizeContractPricing({ ...base, invoiceFeeSek: "-1" })).toThrow(
      /Fakturaavgiften har tagits bort/,
    );
  });

  it("refuses custom rows that charge per invoice or by delivery method", () => {
    expect(
      commercialRowInvoiceFeeProblem(
        row({ amount: 19, unit: "sek_invoice", calculation_type: "per_invoice", lifecycle: "per_invoice" }),
      ),
    ).toMatch(/avgift för fakturan/);
    expect(
      commercialRowInvoiceFeeProblem(
        row({ amount: 29, conditions: { invoice_delivery_methods: ["paper"] } as never }),
      ),
    ).toMatch(/pappersfaktura/);
    expect(
      commercialRowInvoiceFeeProblem(
        row({
          component_type: "custom_discount",
          amount: -29,
          conditions: { invoice_delivery_methods: ["e_invoice"] } as never,
        }),
      ),
    ).toBeNull();
    expect(commercialRowInvoiceFeeProblem(row({ amount: 39 }))).toBeNull();
  });

  it("does not offer 'kr per faktura' for a new row", () => {
    expect(unitsForRow("sek_month")).not.toContain("sek_invoice");
    expect(unitsForRow("sek_invoice")).toContain("sek_invoice");
  });
});
