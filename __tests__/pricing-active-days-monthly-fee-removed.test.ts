// masterplan: FK-12 P4 (owner decision B2, 2026-12-19)
// The choice "månadsavgift för aktiva dagar" is removed for new saves. Offers
// stored with it must still read, and bill as they always have: a full month.
import { describe, expect, it } from "vitest";
import {
  commercialComponentAsPriceComponent,
  commercialModelFromSnapshot,
  periodizationRuleSaveProblem,
} from "@/lib/pricing/commercialModel";
import { calculatePriceComponents } from "@/lib/pricing/priceComponentCalculator";
import type { BillingUnderlayInput } from "@/lib/pricing/types";

const storedComponent = {
  component_reference: "service_fee_reference",
  component_code: "service_fee",
  internal_name: "Serviceavgift",
  customer_name: "Serviceavgift",
  internal_description: null,
  customer_description: null,
  component_type: "commercial_fee",
  amount: 30,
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
  periodization_rule: "active_days",
  invoice_line_name: "Serviceavgift",
  accounting_classification: "electricity_revenue",
  sort_order: 500,
  valid_from: null,
  valid_to: null,
  conditions: {},
  website_published: true,
  metadata: {},
};

const storedSnapshot = {
  snapshot_schema: "gridex_contract_pricing_v6_selection",
  price_options: [
    {
      price_option_reference: "option_a",
      option_code: "option_a",
      customer_name: "Alternativ A",
      contract_type: "variable_hourly",
      binding_months: 0,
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
      area_prices: [],
      metadata: {},
    },
  ],
  commercial_components: [storedComponent],
  invoice_delivery_methods: ["email"],
};

const underlay: BillingUnderlayInput = {
  id: "underlay-1",
  companyId: "company-1",
  customerId: "customer-1",
  periodStart: "2026-09-15",
  periodEnd: "2026-10-01",
  activeFrom: "2026-09-15",
  quantityKwh: 100,
  priceArea: "SE3",
} as BillingUnderlayInput;

describe("monthly fee for active days (B2)", () => {
  it("is refused for new saves and other rules are accepted", () => {
    expect(periodizationRuleSaveProblem("active_days")).toMatch(/aktiva dagar/i);
    expect(periodizationRuleSaveProblem("full_month")).toBeNull();
    expect(periodizationRuleSaveProblem("none")).toBeNull();
    expect(periodizationRuleSaveProblem("anniversary")).toBeNull();
  });

  it("still reads a stored offer and bills its monthly fee as a full month", () => {
    const model = commercialModelFromSnapshot(storedSnapshot);
    expect(model?.components[0]?.periodization_rule).toBe("active_days");
    const component = commercialComponentAsPriceComponent(model!.components[0]!, {
      selected: true,
      selectionSource: "mandatory",
      eligible: true,
      siteCount: 1,
      invoiceDeliveryMethod: "email",
    });
    const result = calculatePriceComponents({
      underlay,
      components: [component],
      baseAmountExVat: 0,
      vatRate: 0.25,
    });
    expect(result.errors).toEqual([]);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]?.quantity).toBe(1);
    expect(result.lines[0]?.amountExVat).toBe(30);
  });
});
