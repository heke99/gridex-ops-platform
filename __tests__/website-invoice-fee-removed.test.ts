// Owner decision 2026-12-19: the electricity invoice fee is removed (9 kap.
// 27 § ellagen). Website and partner APIs accept 0 or nothing for backward
// compatibility, refuse more with a Swedish error, and never show it.
import { describe, expect, it } from "vitest";

import { mapContractPublicationToPublicDto } from "@/lib/external-contracts/publicationDto";
import {
  ELECTRICITY_INVOICE_FEE_FORBIDDEN,
  ELECTRICITY_INVOICE_FEE_INVALID,
  priceTextWithoutInvoiceFee,
} from "@/lib/pricing/electricityInvoiceFee";
import { ApplicationSchema } from "@/lib/website/customerApplicationSchemas";

const contractShape = ApplicationSchema.shape.contract;

describe("website application contract input", () => {
  it.each([undefined, 0, "0"])("accepts an invoice fee of %s", (value) => {
    const parsed = contractShape.safeParse({ invoice_fee_sek: value });
    expect(parsed.success).toBe(true);
  });

  it("refuses a positive invoice fee with the legal reason", () => {
    const parsed = contractShape.safeParse({ invoice_fee_sek: 19 });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([
      ELECTRICITY_INVOICE_FEE_FORBIDDEN,
    ]);
  });

  it("refuses a negative invoice fee", () => {
    const parsed = contractShape.safeParse({ invoice_fee_sek: -5 });
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([
      ELECTRICITY_INVOICE_FEE_INVALID,
    ]);
  });
});

const bundleId = "00000000-0000-4000-8000-000000000004";
const priceOption = {
  price_option_reference: "rorligt_standard",
  option_code: "rorligt_standard",
  customer_name: "Rörligt standardpris",
  price_type: "variable_monthly",
  contract_type: "variable_monthly",
  customer_type: "private",
  resolution: "monthly",
  currency: "SEK",
  unit: "ore_per_kwh",
  fixed_price: null,
  markup: 1,
  monthly_fee: 39,
  binding_months: 0,
  notice_months: 1,
  auto_renew_enabled: false,
  renewal_term_months: null,
  is_default: true,
  default: true,
  selection_required: false,
  valid_from: null,
  valid_to: null,
  earliest_start_date: null,
  latest_start_date: null,
  area_prices: [],
};
const legal = {
  legal_bundle_version_id: bundleId,
  immutable: true,
  module_versions: [
    {
      id: "00000000-0000-4000-8000-000000000005",
      legal_bundle_version_id: bundleId,
      module_key: "general_consumer_terms",
      version: "2",
      title: "Allmänna konsumentvillkor",
      published_at: null,
      content_sha256: "a".repeat(64),
      origin: "canonical_bundle_document",
    },
  ],
};

describe("public contract feed", () => {
  const marker = {
    component_code: "invoice_fee",
    component_type: "invoice_fee",
    name: "Fakturaavgift",
    amount: 0,
    unit: "sek_invoice",
    calculation_type: "per_invoice",
    website_published: true,
  };
  const monthly = {
    component_code: "monthly_fee",
    name: "Månadsavgift",
    amount: 39,
    unit: "sek_month",
    website_published: true,
  };

  it.each(["website", "api"] as const)("never shows an invoice fee on the %s channel", (channel) => {
    const dto = mapContractPublicationToPublicDto({
      channel,
      companyId: "company-1",
      publication: {
        offer_reference: "offer_ref",
        name: "Rörligt",
        contract_type: "variable_monthly",
        energy_direction: "consumption",
        customer_type: "private",
        price_options: [priceOption],
        legal,
        commercial_snapshot: {
          invoice_fee_sek: 19,
          monthly_fee_sek: 39,
          price_components: [marker, monthly],
          public_price_text: "Rörligt spotpris, månadsavgift 39 kr, fakturaavgift 0 kr/faktura. Moms 25%.",
        },
      },
    });
    const pricing = dto.pricing as Record<string, unknown>;
    expect(pricing.invoice_fee).toBeNull();
    expect(pricing.monthly_fee).toMatchObject({ amount: 39 });
    for (const key of ["calculation_components", "components", "display_components"]) {
      expect((pricing[key] as Record<string, unknown>[]).map((row) => row.component_code)).toEqual([
        "monthly_fee",
      ]);
    }
    expect(pricing.public_price_text).toBe("Rörligt spotpris, månadsavgift 39 kr. Moms 25%.");
  });
});

describe("stored public price text", () => {
  it.each([
    ["Rörligt spotpris, fakturaavgift 0 kr/faktura. Moms 25%.", "Rörligt spotpris. Moms 25%."],
    ["fakturaavgift 19,50 kr/faktura, påslag 4 öre/kWh. Moms 25%.", "påslag 4 öre/kWh. Moms 25%."],
    ["Fast pris, månadsavgift 39 kr. Moms 25%.", "Fast pris, månadsavgift 39 kr. Moms 25%."],
  ])("cleans %s", (input, expected) => {
    expect(priceTextWithoutInvoiceFee(input)).toBe(expected);
  });
});
