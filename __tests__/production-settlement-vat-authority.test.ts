import { toSafeContractError } from "@/lib/errors/safeActionErrors";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import ContractOfferAdminForm from "@/components/admin/contracts/ContractOfferAdminForm";
import { parseAdminContractForm } from "@/lib/contracts/adminContractSchema";
import type { ContractOfferRow } from "@/lib/customer-contracts/types";
import { normalizeContractPricing } from "@/lib/pricing/contractPricingVersioning";
import { calculateUnderlayPricingWithCore } from "@/lib/pricing/underlayPricingAdapter";
import { buildProductionSettlement } from "@/lib/pricing/productionSettlement";

const port = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>() }));

vi.mock("server-only", () => ({}));
vi.mock("@/app/admin/contracts/actions", () => ({ saveContractOfferAction: vi.fn() }));
vi.mock("@/lib/billing/invoiceReadiness", () => ({ assertBillingPeriodOpen: vi.fn() }));
vi.mock("@/lib/supabase/service", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabaseService: createClient("https://pricing-db.example.invalid", "synthetic-test-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: port.fetch },
  }) };
});

const company = "03000000-0000-4000-8000-000000000001";
const underlay = "03000000-0000-4000-8000-000000000002";
const contract = "03000000-0000-4000-8000-000000000003";
const lockedSnapshot = "03000000-0000-4000-8000-000000000004";
const run = "03000000-0000-4000-8000-000000000005";
const production = { enabled: true, compensation_ore_per_kwh: 72.5, settlement_mode: "credit_invoice" };

function pricingFromAdminForm(productionEnabled: boolean, vatInput?: string) {
  const form = new FormData();
  form.set("company_id", company);
  form.set("name", "Syntetiskt produktionsavtal");
  form.set("contract_type", "variable_monthly");
  form.set("price_areas", "SE3");
  form.set("invoice_fee_sek", "0");
  form.set("price_options_json", JSON.stringify([{
    price_option_reference: "test_price_option", option_code: "test_option", customer_name: "Testalternativ",
    customer_type: "both", default: true, selection_required: false, internal_description: null,
    contract_type: "variable_monthly", binding_months: 0, notice_months: 1, auto_renew_enabled: false,
    renewal_term_months: null, valid_from: null, valid_to: null, earliest_start_date: null,
    latest_start_date: null, status: "active", sort_order: 0, version_number: 1, area_prices: [], metadata: {},
  }]));
  form.set("commercial_components_json", "[]");
  form.set("invoice_delivery_methods_json", '["email"]');
  if (productionEnabled) {
    form.set("production_enabled", "on");
    form.set("production_compensation_ore_per_kwh", "72,5");
  }
  if (vatInput !== undefined) form.set("production_vat_rate", vatInput);
  const parsed = parseAdminContractForm(form);
  return normalizeContractPricing({
    name: parsed.name, contractType: parsed.contractType, customerType: parsed.customerType, priceAreas: parsed.priceAreas,
    productionEnabled: parsed.productionEnabled, productionCompensationOrePerKwh: parsed.productionCompensationOrePerKwh,
    productionVatRate: parsed.productionVatRate, productionSettlementMode: parsed.productionSettlementMode,
  });
}

function productionVatField(storedRates: Record<string, unknown>, enabled = true) {
  const readiness = { ready: false, blockers: [] };
  const date = "2026-03-01T10:00:00.000Z";
  const offer: ContractOfferRow = {
    id: lockedSnapshot, contract_offer_id: lockedSnapshot, company_id: company, assignment_id: null,
    name: "Syntetiskt befintligt avtal", slug: "syntetiskt-befintligt-avtal", status: "draft", offer_status: "draft",
    lifecycle_status: "draft", assignment_status: "missing", is_active: false,
    currently_sellable: false, internally_sellable_now: false, website_available_now: false, api_available_now: false,
    internal_sales_allowed: false, website_publication_allowed: false, api_publication_allowed: false,
    internal_channel_status: "missing", website_channel_status: "missing", api_channel_status: "missing",
    internal_channel_valid_from: null, internal_channel_valid_to: null, website_channel_valid_from: null,
    website_channel_valid_to: null, api_channel_valid_from: null, api_channel_valid_to: null,
    active_publication_version_count: 0, internal_readiness: readiness, website_readiness: readiness, api_readiness: readiness,
    contract_type: "variable_monthly", energy_direction: enabled ? "production" : "consumption", campaign_name: null,
    description: null, fixed_price_ore_per_kwh: null, spot_markup_ore_per_kwh: null, variable_fee_ore_per_kwh: null,
    monthly_fee_sek: null, green_fee_mode: "none", green_fee_value: null, default_binding_months: null, default_notice_months: null,
    optional_fee_lines: null, valid_from: null, valid_to: null, created_at: date, updated_at: date, created_by: null, updated_by: null,
    commercial_snapshot: { production: { ...production, ...storedRates, enabled } },
  };
  const html = renderToStaticMarkup(createElement(ContractOfferAdminForm, { companyId: company, offer, portfolios: [] }));
  return html.match(/<input[^>]*name="production_vat_rate"[^>]*>/)?.[0];
}

async function priceLockedSource(storedRates: Record<string, unknown>) {
  port.fetch.mockReset().mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("https://pricing-db.example.invalid");
    if (url.pathname === "/rest/v1/rpc/gridex_read_billing_underlay_source_basis_v1") {
      expect(JSON.parse(String(init?.body))).toEqual({ p_company_id: company, p_underlay_ids: [underlay] });
      return Response.json([{ id: underlay, qualified: true, correctionRequired: false, sourceBasisHash: "a".repeat(64) }]);
    }
    if (url.pathname === "/rest/v1/rpc/gridex_persist_pricing_run") return Response.json(run);
    expect(url.searchParams.get("company_id")).toBe(`eq.${company}`);
    if (url.pathname === "/rest/v1/billing_underlays") {
      expect(url.searchParams.get("id")).toBe(`eq.${underlay}`);
      return Response.json({
        id: underlay, company_id: company, customer_id: "unit-customer", metering_point_id: "unit-point", contract_id: contract,
        underlay_year: 2026, underlay_month: 11, total_kwh: 100, price_area: "SE3", energy_direction: "production",
        settlement_type: "credit_invoice", contract_price_snapshot_id: lockedSnapshot,
        pricing_snapshot: { production: { ...production, ...storedRates } },
      });
    }
    if (url.pathname === "/rest/v1/customer_contracts") {
      expect(url.searchParams.get("id")).toBe(`eq.${contract}`);
      return Response.json([{ id: contract, company_id: company, status: "active", actual_start_date: "2026-01-01" }]);
    }
    if (url.pathname === "/rest/v1/contract_price_snapshots") {
      expect(url.searchParams.get("id")).toBe(`eq.${lockedSnapshot}`);
      expect(url.searchParams.get("contract_id")).toBe(`eq.${contract}`);
      return Response.json([{ id: lockedSnapshot, contract_id: contract, snapshot_json: { production: { ...production, ...storedRates } } }]);
    }
    throw new Error(`Unexpected synthetic read/write ${url.pathname}`);
  });
  const result = await calculateUnderlayPricingWithCore({ companyId: company, billingUnderlayId: underlay, persist: true });
  const pricingWrites = port.fetch.mock.calls.filter(([url]) => String(url).endsWith("/rpc/gridex_persist_pricing_run"));
  expect(pricingWrites).toHaveLength(1);
  const persisted = JSON.parse(String(pricingWrites[0][1]?.body));
  expect(persisted).toMatchObject({ p_company_id: company, p_billing_underlay_id: underlay });
  return { result, persisted: persisted.p_result };
}

describe("PROD-232 – production VAT must come from an explicit snapshot value", () => {
  it.each([undefined, "", "  "])("rejects absent VAT from the normal enabled production form (%j)", value => {
    expect(() => pricingFromAdminForm(true, value)).toThrow(/moms.*produktionsersättning krävs/i);
  });

  it("tells the operator which percentage is required on a rejected save", () => {
    expect.assertions(1);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      pricingFromAdminForm(true, "");
    } catch (error) {
      expect(toSafeContractError(error, { action: "save_contract_offer" })).toMatch(/moms på produktionsersättning/i);
    } finally {
      log.mockRestore();
    }
  });

  it("keeps production optional and retains a deliberately entered zero and decimal form amount", () => {
    expect(pricingFromAdminForm(false).snapshot.production.enabled).toBe(false);
    expect(pricingFromAdminForm(true, "0").snapshot.production).toMatchObject({ enabled: true, vat_rate: 0, vat_rate_percent: 0 });
    expect(pricingFromAdminForm(true, "6,5").snapshot.production).toMatchObject({ vat_rate: 0.065, vat_rate_percent: 6.5 });
  });

  it("renders missing and conflicting legacy rates as empty required fields and preserves an existing explicit zero", () => {
    expect(productionVatField({})).toContain('value=""');
    expect(productionVatField({})).toContain('required=""');
    expect(productionVatField({ vat_rate: 0, vat_rate_percent: 25 })).toContain('value=""');
    expect(productionVatField({ vat_rate: 0, vat_rate_percent: 0 })).toContain('value="0"');
    expect(productionVatField({ vat_rate: "0,25" })).toContain('value="25"');
    expect(productionVatField({}, false)).toContain('type="hidden"');
  });

  it.each(["0x0", "0x19", "1e-999", "-1e-999", "100.00000000000000001", "2.48e-322"])(
    "rejects a malformed or unrepresentable production percentage before saving %j", value => {
      expect(() => pricingFromAdminForm(true, value)).toThrow(/moms.*produktionsersättning/i);
    },
  );

  it.each([
    ["missing", {}], ["null", { vat_rate: null }], ["blank", { vat_rate: " " }], ["invalid", { vat_rate: "okänd" }],
    ["conflicting aliases", { vat_rate: 0, vat_rate_percent: 25 }], ["invalid plus an otherwise valid alias", { vat_rate: "okänd", vat_rate_percent: 0 }],
    ["out of range", { vat_rate: 125 }],
    ["negative decimal that would round to zero", { vat_rate_decimal: "-1e-999" }],
    ["positive decimal that would round to zero", { vat_rate_decimal: "1e-999" }],
    ["decimal just above one", { vat_rate_decimal: "1.0000000000000001" }],
    ["text percentage that would normalize to zero", { vat_rate_percent: "1e-322" }],
    ["numeric percentage that would normalize to zero", { vat_rate_percent: Number.MIN_VALUE }],
    ["percentage just above one hundred", { vat_rate_percent: "100.000000000000001" }],
    ["legacy percentage just above one hundred", { vat_rate: "100.000000000000001" }],
  ])("persists only a failed pricing diagnostic with no invoice lines for %s", async (_label, rates) => {
    const { result, persisted } = await priceLockedSource(rates);
    expect(result).toMatchObject({ status: "failed", pricingRunId: run, lines: [], errors: [expect.stringMatching(/momssats/i)] });
    expect(persisted).toMatchObject({ status: "failed", lines: [], errors: result.errors });
  });

  it.each([
    [{ vat_rate: 0 }, 0, 0, -72.5],
    [{ vat_rate_decimal: "0,25", vat_rate_percent: 25 }, 0.25, -18.13, -90.63],
    [{ vat_rate: 25 }, 0.25, -18.13, -90.63],
    [{ vat_rate_percent: 25 }, 0.25, -18.13, -90.63],
    [{ vat_rate_decimal: "0,0007", vat_rate_percent: 0.07 }, 0.0007, -0.05, -72.55],
    [{ vat_rate_decimal: " +,25E+0 ", vat_rate_percent: "25." }, 0.25, -18.13, -90.63],
    [{ vat_rate_decimal: "1.0000", vat_rate_percent: "100.00" }, 1, -72.5, -145],
    [{ vat_rate_decimal: "-0,0e-99999999999" }, 0, 0, -72.5],
    [{ vat_rate_decimal: "5e-324" }, Number.MIN_VALUE, 0, -72.5],
    [{ vat_rate: "1.0000000000000001" }, 0.01, -0.73, -73.23],
  ] as const)("keeps expressed legacy VAT and monetary results (%j)", async (rates, rate, vat, total) => {
    const { result, persisted } = await priceLockedSource(rates);
    expect(result).toMatchObject({ status: "success", settlementType: "credit_invoice", subtotalSekExVat: -72.5, vatSek: vat, totalSekIncVat: total });
    expect(persisted).toMatchObject({ status: "success", lines: [{ line_type: "production_compensation_credit",
      vat_rate: rate, vat_amount: vat, metadata: { vat_rate_explicit: true } }] });
  });

  it("keeps a normally configured small decimal percentage compatible with its frozen fractional copy", () => {
    const { snapshot } = pricingFromAdminForm(true, "0,07");
    expect(buildProductionSettlement({ quantityKwh: 100, pricingSnapshot: snapshot }).vatRate).toBe(snapshot.production.vat_rate);
  });
});

describe("PROD-232 – compare frozen VAT text before floating-point conversion", () => {
  it.each([
    { vat_rate_decimal: "0.2500000000000000001", vat_rate_percent: "25" },
    { vat_rate_decimal: "0.06", vat_rate: "6.0000000000000000001" },
    { vat_rate_decimal: "0.11999999999999999999", vat_rate_percent: "12" },
    { vat_rate_decimal: 0.25, vat_rate: "25", vat_rate_percent: "25.00000000000000001" },
    { vat_rate_decimal: "5e-324", vat_rate_percent: "6e-322" },
  ])("rejects conflicting text even if both copies round to the same number (%j)", async rates => {
    const { persisted } = await priceLockedSource(rates);
    expect(persisted).toMatchObject({ status: "failed", lines: [], errors: [expect.stringMatching(/motstridig/i)] });
  });

  it.each([
    [{ vat_rate_decimal: "06e-2", vat_rate: "6.00", vat_rate_percent: "0,60e1" }, 0.06],
    [{ vat_rate_decimal: ".000700", vat_rate_percent: "7e-2" }, 0.0007],
    [{ vat_rate_decimal: "-0.00", vat_rate_percent: "0e+42" }, 0],
    [{ vat_rate_decimal: "1.0", vat_rate: "1", vat_rate_percent: "100" }, 1],
  ] as const)("preserves equivalent frozen copies (%j)", async (rates, rate) => {
    const { persisted } = await priceLockedSource(rates);
    expect(persisted).toMatchObject({ status: "success", lines: [{ vat_rate: rate }] });
  });
});

it.each([
  ["0.07", "0.0007"],
  ["1.236e-321", "1.236e-323"],
  ["2.48e-322", "2.48e-324"],
])("normalizes the exact percentage text %s before rounding it once", async (percent, decimal) => {
  for (const rates of [{ vat_rate_percent: percent }, { vat_rate_percent: percent, vat_rate_decimal: decimal }]) {
    const { persisted } = await priceLockedSource(rates);
    expect(persisted).toMatchObject({ status: "success", lines: [{ vat_rate: Number(decimal) }] });
  }
});

it("keeps a legacy numeric fraction computed from percentage text without accepting a zero or different text copy", async () => {
  const percent = "1.236e-321";
  const oldFraction = Number(percent) / 100;
  const { persisted } = await priceLockedSource({ vat_rate: oldFraction, vat_rate_percent: percent });
  expect(persisted).toMatchObject({ status: "success", lines: [{ vat_rate: oldFraction }] });
  for (const fraction of [0, Number.MIN_VALUE, String(oldFraction)]) {
    const invalid = await priceLockedSource({ vat_rate: fraction, vat_rate_percent: percent });
    expect(invalid.persisted).toMatchObject({ status: "failed", lines: [], errors: [expect.stringMatching(/motstridig/i)] });
  }
});
