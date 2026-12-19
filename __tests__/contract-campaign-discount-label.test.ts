// masterplan: contract-plan-20261219 row 15 (owner decision 2026-12-19)
// A campaign is a real discount: campaign name, code and version label the
// offer's discount row, and a campaign without a discount cannot be saved.
import { describe, expect, it } from "vitest";

import { parseAdminContractForm } from "@/lib/contracts/adminContractSchema";
import { normalizeContractPricing } from "@/lib/pricing/contractPricingVersioning";
import { manualContractDiscountComponent } from "@/lib/pricing/manualContractDiscount";

function discountRow(input: Partial<Parameters<typeof normalizeContractPricing>[0]>) {
  const pricing = normalizeContractPricing({
    name: "Kampanjavtal",
    contractType: "variable_monthly",
    customerType: "private",
    spotMarkupOrePerKwh: 4,
    vatRate: 25,
    ...input,
  });
  return pricing.snapshot.price_components.find(
    (component) => component.component_code === "campaign_discount",
  );
}

function offerForm(overrides: Record<string, string>): FormData {
  const form = new FormData();
  const values: Record<string, string> = {
    company_id: "11111111-1111-4111-8111-111111111111",
    name: "Kampanjavtal",
    contract_type: "variable_hourly",
    customer_type: "both",
    invoice_fee_sek: "0",
    vat_rate: "25",
    price_areas: "SE1,SE2,SE3,SE4",
    price_options_json: JSON.stringify([
      {
        price_option_reference: "test_price_option",
        option_code: "test_option",
        customer_name: "Testalternativ",
        customer_type: "both",
        default: true,
        selection_required: false,
        internal_description: null,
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
    ]),
    commercial_components_json: "[]",
    invoice_delivery_methods_json: '["email"]',
    campaign_version: "v1",
    ...overrides,
  };
  for (const [key, value] of Object.entries(values)) form.set(key, value);
  return form;
}

describe("campaign fields label the offer discount", () => {
  it("names and tags the frozen discount row with the campaign", () => {
    const row = discountRow({
      discountValue: 50,
      discountUnit: "sek_month",
      discountMonths: 3,
      campaignName: "Vårkampanj 2026",
      campaignCode: "VAR26",
      campaignVersion: "v2",
    });
    expect(row?.name).toBe("Kampanjrabatt Vårkampanj 2026");
    expect(row?.metadata).toMatchObject({
      campaign_name: "Vårkampanj 2026",
      campaign_code: "VAR26",
      campaign_version: "v2",
      duration_months: 3,
    });
  });

  it("keeps the plain name when the offer has no campaign", () => {
    const row = discountRow({ discountValue: 50, discountUnit: "sek_month", discountMonths: 3 });
    expect(row?.name).toBe("Kampanjrabatt");
    expect(row?.metadata).toMatchObject({ campaign_name: null, campaign_code: null, campaign_version: null });
  });

  it("refuses a campaign name or code without a discount", () => {
    expect(() => parseAdminContractForm(offerForm({ campaign_name: "Vårkampanj 2026" }))).toThrow(
      /kampanj.*rabatt/i,
    );
    expect(() => parseAdminContractForm(offerForm({ campaign_code: "VAR26" }))).toThrow(/kampanj.*rabatt/i);
    // The form's default version label alone is not a campaign.
    expect(parseAdminContractForm(offerForm({})).campaignVersion).toBe("v1");
    const withDiscount = parseAdminContractForm(
      offerForm({ campaign_name: "Vårkampanj 2026", discount_value: "50", discount_months: "3" }),
    );
    expect(withDiscount.campaignName).toBe("Vårkampanj 2026");
  });

  it("labels a manual contract discount with its campaign", () => {
    const row = manualContractDiscountComponent({
      value: 50,
      unit: "sek_month",
      months: 2,
      campaignName: "Höst",
      campaignCode: "H26",
      campaignVersion: null,
    });
    expect(row?.name).toBe("Rabatt Höst");
    expect(row?.metadata).toMatchObject({ campaign_name: "Höst", campaign_code: "H26", campaign_version: null });
  });
});
