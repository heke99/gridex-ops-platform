import { describe, expect, it } from "vitest";

import {
  commercialModelSchema,
  mergeFrozenPriceComponentsWithCommercialSelection,
  resolveCommercialSelection,
  type CanonicalCommercialModel,
  type CommercialPriceComponent,
} from "@/lib/pricing/commercialModel";
import { calculatePriceComponents } from "@/lib/pricing/priceComponentCalculator";
import { resolvePricingConfiguration } from "@/lib/pricing/priceSourceResolver";
import { normalizePriceComponent } from "@/lib/pricing/snapshotComponents";
import type { BillingUnderlayInput } from "@/lib/pricing/types";

// A contract product with rows the admin named freely must carry every
// selected row from the offer, through the frozen contract snapshot, to the
// invoice lines. The snapshot is stored as JSON, so the chain round-trips it.

const noConditions = {
  contract_types: [],
  price_option_references: [],
  price_areas: [],
  customer_types: [],
  invoice_delivery_methods: [],
  sales_channels: [],
  minimum_site_count: null,
  maximum_site_count: null,
  minimum_annual_consumption_kwh: null,
  maximum_annual_consumption_kwh: null,
  valid_from: null,
  valid_to: null,
};

function row(
  input: Partial<CommercialPriceComponent> & {
    reference: string;
    code: string;
    name: string;
  },
): CommercialPriceComponent {
  return {
    component_reference: input.reference,
    component_code: input.code,
    internal_name: input.name,
    customer_name: input.name,
    internal_description: null,
    customer_description: null,
    component_type: input.component_type ?? "commercial_fee",
    amount: input.amount ?? 0,
    unit: input.unit ?? "sek_month",
    calculation_type: input.calculation_type ?? "per_month",
    calculation_base: input.calculation_base ?? null,
    vat_treatment: "standard",
    selection_policy: input.selection_policy ?? "mandatory",
    default_selected: input.default_selected ?? true,
    customer_can_deselect: input.customer_can_deselect ?? false,
    admin_must_select: false,
    informational_only: false,
    lifecycle: input.lifecycle ?? "recurring",
    periodization_rule: input.periodization_rule ?? "full_month",
    invoice_line_name: input.name,
    accounting_classification: "electricity_revenue",
    sort_order: input.sort_order ?? 100,
    valid_from: null,
    valid_to: null,
    conditions: noConditions,
    website_published: true,
    metadata: {},
  };
}

function model(): CanonicalCommercialModel {
  return commercialModelSchema.parse({
    schema_version: "gridex_contract_pricing_v6_selection",
    price_options: [
      {
        price_option_reference: "fixed_12_months",
        option_code: "fixed_12",
        customer_name: "12 månader",
        customer_type: "both",
        default: true,
        selection_required: true,
        internal_description: null,
        contract_type: "fixed",
        binding_months: 12,
        notice_months: 1,
        auto_renew_enabled: false,
        renewal_term_months: null,
        valid_from: null,
        valid_to: null,
        earliest_start_date: null,
        latest_start_date: null,
        status: "active",
        sort_order: 0,
        version_number: 1,
        area_prices: ["SE1", "SE2", "SE3", "SE4"].map((area) => ({
          price_row_reference: `fixed_12_${area.toLowerCase()}`,
          price_area: area,
          amount: 100,
          unit: "ore_per_kwh",
          vat_treatment: "standard",
          valid_from: null,
          valid_to: null,
          metadata: {},
        })),
        metadata: {},
      },
    ],
    components: [
      row({
        reference: "service_fee_ref",
        code: "service_fee",
        name: "Serviceavgift",
        amount: 29,
        sort_order: 10,
      }),
      row({
        reference: "climate_ref",
        code: "climate_compensation",
        name: "Klimatkompensation",
        amount: 2,
        unit: "ore_per_kwh",
        calculation_type: "per_kwh",
        lifecycle: "consumption_based",
        periodization_rule: "none",
        sort_order: 20,
      }),
      row({
        reference: "loyalty_ref",
        code: "loyalty_discount",
        name: "Lojalitetsrabatt",
        component_type: "loyalty_discount",
        amount: -15,
        sort_order: 30,
      }),
      row({
        reference: "app_ref",
        code: "app_fee",
        name: "Appavgift",
        amount: 10,
        selection_policy: "customer_optional",
        default_selected: false,
        customer_can_deselect: true,
        sort_order: 40,
      }),
    ],
    invoice_delivery_methods: ["email"],
  });
}

// Signing: the selection is merged with the offer's standard rows and frozen
// as JSON on the contract, exactly as the internal and website paths do.
function frozenContractSnapshot(selectedReferences: string[]) {
  const commercial = model();
  const selection = resolveCommercialSelection({
    model: commercial,
    contractType: "fixed",
    priceOptionReference: "fixed_12_months",
    priceArea: "SE3",
    customerType: "private",
    invoiceDeliveryMethod: "email",
    selectedComponentReferences: selectedReferences,
    annualConsumptionKwh: 12_000,
    siteCount: 1,
    startDate: "2026-09-01",
    salesChannel: "website",
  });
  const priceComponents = mergeFrozenPriceComponentsWithCommercialSelection({
    frozenComponents: [
      {
        component_code: "monthly_fee",
        component_type: "fixed_monthly_fee",
        name: "Månadsavgift",
        calculation_type: "fixed_monthly",
        amount: 39,
        unit: "sek_month",
        metadata: { lifecycle: "recurring" },
      },
    ],
    model: commercial,
    selectedComponents: selection.components,
  });
  return JSON.parse(
    JSON.stringify({
      base_price_components_snapshot: [
        {
          label: "Fast pris",
          source_type: "fixed",
          weight_percent: 100,
          price_area: "SE3",
          fixed_price_sek_per_kwh: 1,
        },
      ],
      price_components_snapshot: priceComponents,
    }),
  ) as Record<string, unknown>;
}

function underlay(snapshot: Record<string, unknown>): BillingUnderlayInput {
  return {
    companyId: "company-1",
    billingUnderlayId: "underlay-1",
    customerId: null,
    meteringPointId: null,
    priceArea: "SE3",
    quantityKwh: 1_000,
    periodStart: "2026-09-01",
    periodEnd: "2026-10-01",
    invoiceCreated: true,
    siteCount: 1,
    pricingSnapshot: snapshot,
  };
}

async function invoiceLines(selectedReferences: string[]) {
  const snapshot = frozenContractSnapshot(selectedReferences);
  const input = underlay(snapshot);
  const config = await resolvePricingConfiguration({
    companyId: "company-1",
    contract: null,
    underlay: input,
  });
  return calculatePriceComponents({
    underlay: input,
    components: config.priceComponents,
    baseAmountExVat: 1_000,
    vatRate: 0.25,
  });
}

describe("custom contract rows from offer to invoice", () => {
  it("reads a frozen commercial row in either key style", () => {
    const camel = normalizePriceComponent({
      componentReference: "service_fee_ref",
      componentCode: "service_fee",
      componentType: "commercial_fee",
      calculationType: "fixed_monthly",
      name: "Serviceavgift",
      amount: 29,
      unit: "sek_month",
      vatApplicable: false,
      selected: true,
      lifecycle: "recurring",
      periodizationRule: "full_month",
    });
    expect(camel).toMatchObject({
      componentReference: "service_fee_ref",
      componentCode: "service_fee",
      componentType: "commercial_fee",
      calculationType: "fixed_monthly",
      vatApplicable: false,
      lifecycle: "recurring",
      periodizationRule: "full_month",
    });
  });

  it("puts every selected custom row on the invoice under its own name", async () => {
    const result = await invoiceLines([]);
    expect(result.errors).toEqual([]);
    const byName = new Map(
      result.lines.map((line) => [line.description, line.amountExVat]),
    );
    expect(byName.get("Månadsavgift")).toBe(39);
    expect(byName.get("Serviceavgift")).toBe(29);
    expect(byName.get("Klimatkompensation")).toBe(20);
    expect(byName.get("Lojalitetsrabatt")).toBe(-15);
    expect(byName.has("Appavgift")).toBe(false);
  });

  it("adds an optional row only when the customer chose it", async () => {
    const result = await invoiceLines(["app_ref"]);
    const app = result.lines.find((line) => line.description === "Appavgift");
    expect(app?.amountExVat).toBe(10);
    expect(app?.metadata?.component_reference).toBe("app_ref");
  });

  it("traces each invoice line back to the contract row", async () => {
    const result = await invoiceLines([]);
    const service = result.lines.find(
      (line) => line.description === "Serviceavgift",
    );
    expect(service?.metadata).toMatchObject({
      component_reference: "service_fee_ref",
      component_code: "service_fee",
      selection_source: "mandatory",
    });
  });

  it("stops billing instead of dropping a row it cannot read", async () => {
    const snapshot = frozenContractSnapshot([]);
    (snapshot.price_components_snapshot as unknown[]).push({
      name: "Okänd rad",
      amount: 12,
    });
    await expect(
      resolvePricingConfiguration({
        companyId: "company-1",
        contract: null,
        underlay: underlay(snapshot),
      }),
    ).rejects.toThrow(/Okänd rad.*kan inte läsas/);
  });
});
