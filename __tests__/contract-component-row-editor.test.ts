import { describe, expect, it } from "vitest";

import {
  COMPONENT_LIFECYCLES,
  COMPONENT_SELECTION_POLICIES,
  COMPONENT_UNITS,
  INVOICE_DELIVERY_METHODS,
  commercialComponentSchema,
  unitLifecycleConflict,
  type CommercialPriceComponent,
} from "@/lib/pricing/commercialModel";
import {
  DELIVERY_METHOD_LABELS,
  LIFECYCLE_LABELS,
  SELECTION_POLICY_LABELS,
  UNIT_LABELS,
  calculationTypeForUnit,
  componentRowKind,
  lifecycleForUnit,
  lifecyclesForUnit,
  priceOptionMatchesSimpleDefaults,
  rowKindPatch,
  signedAmountForKind,
  unitsForRow,
} from "@/lib/pricing/commercialComponentLabels";
import { normalizeContractPricing } from "@/lib/pricing/contractPricingVersioning";

// The admin row editor offers a fee/discount choice, Swedish labels and only
// the billing frequencies admin save accepts for the chosen unit.

function component(
  patch: Partial<CommercialPriceComponent> = {},
): CommercialPriceComponent {
  return commercialComponentSchema.parse({
    component_reference: "component_ref_1",
    component_code: "paper_invoice_fee",
    internal_name: "Pappersfaktura",
    customer_name: "Pappersfaktura",
    internal_description: null,
    customer_description: null,
    component_type: "commercial_fee",
    amount: 25,
    unit: "sek_invoice",
    calculation_type: "per_invoice",
    calculation_base: null,
    vat_treatment: "standard",
    selection_policy: "mandatory",
    default_selected: true,
    customer_can_deselect: false,
    admin_must_select: false,
    informational_only: false,
    lifecycle: "per_invoice",
    periodization_rule: "full_month",
    invoice_line_name: "Pappersfaktura",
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

describe("component row editor", () => {
  it("labels every unit, frequency, selection policy and delivery method in Swedish", () => {
    for (const unit of COMPONENT_UNITS) expect(UNIT_LABELS[unit]).toBeTruthy();
    for (const lifecycle of COMPONENT_LIFECYCLES)
      expect(LIFECYCLE_LABELS[lifecycle]).toBeTruthy();
    for (const policy of COMPONENT_SELECTION_POLICIES)
      expect(SELECTION_POLICY_LABELS[policy]).toBeTruthy();
    for (const method of INVOICE_DELIVERY_METHODS)
      expect(DELIVERY_METHOD_LABELS[method]).toBeTruthy();
  });

  it("offers only frequencies admin save accepts, including the unit's default", () => {
    for (const unit of COMPONENT_UNITS) {
      const allowed = lifecyclesForUnit(unit);
      expect(allowed.length).toBeGreaterThan(0);
      expect(allowed).toContain(lifecycleForUnit(unit));
      for (const lifecycle of allowed)
        expect(unitLifecycleConflict(unit, lifecycle)).toBeNull();
      for (const lifecycle of COMPONENT_LIFECYCLES.filter(
        (candidate) => !allowed.includes(candidate),
      ))
        expect(unitLifecycleConflict(unit, lifecycle)).not.toBeNull();
    }
    expect(lifecyclesForUnit("sek_once")).not.toContain("recurring");
  });

  it("gives every unit a calculation type the schema accepts", () => {
    for (const unit of COMPONENT_UNITS) {
      const parsed = component({
        unit,
        calculation_type: calculationTypeForUnit(unit),
        lifecycle: lifecycleForUnit(unit),
        calculation_base: unit === "percent" ? "energy_cost_ex_vat" : null,
      });
      expect(parsed.unit).toBe(unit);
    }
  });

  it("turns a fee into a discount the schema accepts and back", () => {
    const fee = component();
    expect(componentRowKind(fee)).toBe("fee");

    const discount = component(rowKindPatch(fee, "discount"));
    expect(discount.component_type).toBe("custom_discount");
    expect(discount.amount).toBe(-25);
    expect(componentRowKind(discount)).toBe("discount");

    const back = component(rowKindPatch(discount, "fee"));
    expect(back.component_type).toBe("commercial_fee");
    expect(back.amount).toBe(25);
  });

  it("keeps an existing discount type and stores what the admin types with the right sign", () => {
    const loyalty = component({ component_type: "loyalty_discount", amount: -10 });
    expect(rowKindPatch(loyalty, "discount")).toMatchObject({
      component_type: "loyalty_discount",
      amount: -10,
    });
    expect(signedAmountForKind(15, "discount")).toBe(-15);
    expect(signedAmountForKind(-15, "fee")).toBe(15);
    expect(Object.is(signedAmountForKind(0, "discount"), 0)).toBe(true);
  });

  it("rejects a negative fee, so a discount must be chosen as a discount", () => {
    expect(() => component({ amount: -5 })).toThrow();
  });
});

describe("component row editor after review", () => {
  it("restores the original fee type when a row goes to discount and back", () => {
    const paper = component({ component_type: "paper_invoice_fee" });
    const discount = component(rowKindPatch(paper, "discount"));
    expect(discount.component_type).toBe("custom_discount");
    const back = component(rowKindPatch(discount, "fee"));
    expect(back.component_type).toBe("paper_invoice_fee");
    expect(back.metadata).not.toHaveProperty("fee_component_type");
  });

  it("offers a per-event unit only to rows that already have it", () => {
    expect(unitsForRow("sek_month")).not.toContain("sek_event");
    expect(unitsForRow("sek_event")).toContain("sek_event");
  });

  it("opens advanced mode when standard mode would rewrite a stored option", () => {
    const defaults = {
      customerName: "Rörligt",
      customerType: "private" as const,
      bindingMonths: 12,
      noticeMonths: 1,
      autoRenewEnabled: false,
      renewalTermMonths: null,
    };
    const stored = {
      customer_name: "Rörligt",
      customer_type: "private" as const,
      binding_months: 12,
      notice_months: 1,
      auto_renew_enabled: false,
      renewal_term_months: null,
    };
    expect(priceOptionMatchesSimpleDefaults(stored, defaults)).toBe(true);
    expect(
      priceOptionMatchesSimpleDefaults({ ...stored, binding_months: 24 }, defaults),
    ).toBe(false);
    expect(
      priceOptionMatchesSimpleDefaults({ ...stored, customer_type: "both" }, defaults),
    ).toBe(false);
  });

  it("refuses a percent row on a price share the contract does not have", () => {
    const base = {
      name: "Fast",
      contractType: "fixed" as const,
      customerType: "private" as const,
      fixedPriceOrePerKwh: 100,
      vatRate: 25,
    };
    expect(() =>
      normalizeContractPricing({
        ...base,
        customPercentRows: [{ name: "Spotpåslag", calculationBase: "spot_cost" }],
      }),
    ).toThrow(/Spotpåslag/);
    expect(() =>
      normalizeContractPricing({
        ...base,
        customPercentRows: [{ name: "Andel", calculationBase: "energy_cost_ex_vat" }],
      }),
    ).not.toThrow();
  });
});
