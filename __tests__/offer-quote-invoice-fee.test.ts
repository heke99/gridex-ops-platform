import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntegrationApiClient } from "@/lib/integrations/apiAuth";
import type { PublicContractOffer } from "@/lib/website/publicContracts";
import { resolvePublicContractOffer } from "@/lib/website/publicContracts";
import {
  resolveBasePriceSourceValues,
  resolvePricingConfiguration,
} from "@/lib/pricing/priceSourceResolver";
import { calculateOfferQuote } from "@/lib/pricing/offerQuote";
import { persistWebsiteQuote } from "@/lib/pricing/websiteQuotes";

vi.mock("@/lib/website/publicContracts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/website/publicContracts")>();
  return { ...actual, resolvePublicContractOffer: vi.fn() };
});

vi.mock("@/lib/pricing/priceSourceResolver", () => ({
  resolvePricingConfiguration: vi.fn(),
  resolveBasePriceSourceValues: vi.fn(),
}));

vi.mock("@/lib/pricing/basePriceCalculator", () => ({
  calculateBasePrice: vi.fn(() => ({
    status: "success",
    baseSekPerKwh: 0,
    lines: [],
    warnings: [],
    errors: [],
  })),
}));

vi.mock("@/lib/pricing/websiteQuotes", () => ({
  persistWebsiteQuote: vi.fn(),
}));

const client: IntegrationApiClient = {
  id: "api-client",
  company_id: "company-1",
  name: "Website",
  status: "active",
  key_prefix: "gx",
  secret_hash: "hash",
  scopes: ["website_contracts.read"],
  allowed_ips: [],
  rate_limit_per_minute: 120,
  expires_at: null,
};

function offer(amount: number): PublicContractOffer {
  return {
    id: "offer-row",
    company_id: client.company_id,
    price_plan_id: "plan-1",
    price_plan_version_id: "version-1",
    campaign_version_id: null,
    product_code: "electricity",
    public_name: "Rörligt elpris",
    public_description: null,
    contract_type: "variable_monthly",
    energy_direction: "consumption",
    billing_model: "spot",
    customer_type: "both",
    monthly_fee_sek: null,
    invoice_fee_sek: amount,
    markup_ore_per_kwh: null,
    spot_markup_ore_per_kwh: null,
    variable_fee_ore_per_kwh: null,
    fixed_price_ore_per_kwh: null,
    green_fee_mode: null,
    green_fee_value: null,
    terms_version: "v1",
    valid_from: null,
    valid_to: null,
    sort_order: 1,
    metadata: {},
    canonical_offer_reference: "offer_quote_v1",
    pricing_snapshot: {
      pricing_model: "spot",
      vat_rate: 0.25,
      base_components: [],
      price_components: [
        {
          component_code: "invoice_fee",
          component_type: "invoice_fee",
          name: "Fakturaavgift",
          amount,
          calculation_type: "per_invoice",
          unit: "sek_invoice",
          status: "active",
          website_card_visible: false,
          metadata: {
            visibility: { website_card: false, quote_breakdown: true },
          },
        },
      ],
    },
  };
}

beforeEach(() => {
  // From 2027-01-01 a consumer cannot get a quote with an invoice fee, so the older cases state their own day.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-08-01T10:00:00Z") });
  vi.mocked(resolvePublicContractOffer).mockReset();
  vi.mocked(resolvePricingConfiguration).mockReset();
  vi.mocked(resolveBasePriceSourceValues).mockReset();
  vi.mocked(persistWebsiteQuote).mockReset();
  vi.mocked(persistWebsiteQuote).mockResolvedValue({
    quoteReference: "quote_test_reference",
    validUntil: "2026-09-01T00:15:00.000Z",
  });
  vi.mocked(resolvePricingConfiguration).mockResolvedValue({
    vatRate: 0.25,
    baseComponents: [],
    priceComponents: [
      {
        componentType: "invoice_fee",
        name: "Fakturaavgift",
        calculationType: "per_invoice",
        amount: 19,
        unit: "sek_invoice",
        vatApplicable: true,
        metadata: {
          component_code: "invoice_fee",
          calculation_type: "per_invoice",
          input_unit: "sek_invoice",
          visibility: { website_card: false, quote_breakdown: true },
        },
      },
    ],
    warnings: [],
  });
  vi.mocked(resolveBasePriceSourceValues).mockResolvedValue({});
});

afterEach(() => {
  vi.useRealTimers();
});

describe("website quote invoice fee", () => {
  it.each([
    // Elmarknadslagen 12 kap. 28 § gäller alla elanvändare och har ingen startdag.
    ["2026-12-31T22:59:59Z", "private", 19, "invoice_fee_not_allowed"],
    ["2027-02-01T10:00:00Z", "business", 19, "invoice_fee_not_allowed"],
    ["2027-02-01T10:00:00Z", "business", 0, null],
    ["2027-02-01T10:00:00Z", "private", 0, null],
  ] as const)("at %s a %s customer with fee %s gets %s", async (now, customerType, fee, code) => {
    vi.setSystemTime(new Date(now));
    vi.mocked(resolvePublicContractOffer).mockResolvedValue(offer(fee));
    const quote = calculateOfferQuote({ client, offerReference: "offer_quote_v1", priceArea: "SE3", annualConsumptionKwh: 5000, startDate: "2027-03-01", customerType });
    if (code) {
      await expect(quote).rejects.toMatchObject({ code, status: 422 });
      expect(persistWebsiteQuote).not.toHaveBeenCalled();
    } else await expect(quote).resolves.toMatchObject({ lines: expect.any(Array) });
  });

  it("refuses a separate paper invoice fee but not a reminder fee", async () => {
    const withFee = (name: string) => {
      const published = offer(0);
      published.pricing_snapshot = { ...published.pricing_snapshot, price_components: [
        ...(published.pricing_snapshot?.price_components as unknown[]),
        { component_code: "extra_1", component_type: "fee", name, amount: 39, unit: "sek_invoice", calculation_type: "per_invoice", status: "active" },
      ] };
      return published;
    };
    const quote = () => calculateOfferQuote({ client, offerReference: "offer_quote_v1", priceArea: "SE3", annualConsumptionKwh: 5000, startDate: "2026-09-01", customerType: "business" });
    vi.mocked(resolvePublicContractOffer).mockResolvedValue(withFee("Pappersfaktura"));
    await expect(quote()).rejects.toMatchObject({ code: "invoice_fee_not_allowed" });
    vi.mocked(resolvePublicContractOffer).mockResolvedValue(withFee("Påminnelseavgift"));
    await expect(quote()).resolves.toMatchObject({ lines: expect.any(Array) });
  });

  it("tests the offer against the template's own additions, whatever the invoice row is called", async () => {
    const published = (methods: string[]) => {
      const row = offer(0);
      row.pricing_snapshot = { ...row.pricing_snapshot, commercial_components: [
        { component_reference: "extra_ref_1", component_code: "extra_1", component_type: "addon", customer_name: "Utskick", amount: 39, unit: "sek_invoice", conditions: { invoice_delivery_methods: methods } },
      ] };
      return row;
    };
    const quote = () => calculateOfferQuote({ client, offerReference: "offer_quote_v1", priceArea: "SE3", annualConsumptionKwh: 5000, startDate: "2026-09-01", customerType: "private" });
    vi.mocked(resolvePublicContractOffer).mockResolvedValue(published(["paper"]));
    await expect(quote()).rejects.toMatchObject({ code: "invoice_fee_not_allowed" });
    vi.mocked(resolvePublicContractOffer).mockResolvedValue(published(["email", "paper"]));
    await expect(quote()).resolves.toMatchObject({ lines: expect.any(Array) });
  });

  it("includes a fee that is hidden on the card in quote lines", async () => {
    vi.mocked(resolvePublicContractOffer).mockResolvedValue(offer(0));
    vi.mocked(resolvePricingConfiguration).mockResolvedValue({ vatRate: 0.25, baseComponents: [], warnings: [], priceComponents: [{
      componentType: "admin_fee", name: "Administrationsavgift", calculationType: "per_invoice", amount: 19, unit: "sek_invoice", vatApplicable: true,
      metadata: { component_code: "admin_fee", calculation_type: "per_invoice", input_unit: "sek_invoice", visibility: { website_card: false, quote_breakdown: true } },
    }] });

    const result = await calculateOfferQuote({
      client,
      offerReference: "offer_quote_v1",
      priceArea: "SE3",
      annualConsumptionKwh: 5000,
      startDate: "2026-09-01",
      customerType: "private",
    });

    expect(result.lines).toContainEqual(
      expect.objectContaining({
        component_code: "admin_fee",
        unit: "sek_invoice",
        calculation_type: "per_invoice",
        amount_ex_vat: 19,
        vat_amount: 4.75,
        amount_inc_vat: 23.75,
      }),
    );
  });

  it("preserves a published zero invoice fee", async () => {
    vi.mocked(resolvePublicContractOffer).mockResolvedValue(offer(0));
    vi.mocked(resolvePricingConfiguration).mockResolvedValue({
      vatRate: 0.25,
      baseComponents: [],
      priceComponents: [
        {
          componentType: "invoice_fee",
          name: "Fakturaavgift",
          calculationType: "per_invoice",
          amount: 0,
          unit: "sek_invoice",
          vatApplicable: true,
          metadata: {
            component_code: "invoice_fee",
            calculation_type: "per_invoice",
            input_unit: "sek_invoice",
          },
        },
      ],
      warnings: [],
    });

    const result = await calculateOfferQuote({
      client,
      offerReference: "offer_quote_v1",
      priceArea: "SE3",
      annualConsumptionKwh: 5000,
      startDate: "2026-09-01",
    });

    expect(result.lines).toContainEqual(
      expect.objectContaining({
        component_code: "invoice_fee",
        amount_ex_vat: 0,
        amount_inc_vat: 0,
      }),
    );
  });

  it("rejects missing, conflicting and ambiguous invoice fees", async () => {
    vi.mocked(resolvePublicContractOffer).mockResolvedValue({
      ...offer(19),
      invoice_fee_sek: null,
      pricing_snapshot: {},
    });
    await expect(
      calculateOfferQuote({
        client,
        offerReference: "offer_quote_v1",
        priceArea: "SE3",
        annualConsumptionKwh: 5000,
        startDate: "2026-09-01",
      }),
    ).rejects.toMatchObject({ code: "invoice_fee_missing" });

    vi.mocked(resolvePublicContractOffer).mockResolvedValue({
      ...offer(19),
      invoice_fee_sek: 29,
    });
    await expect(
      calculateOfferQuote({
        client,
        offerReference: "offer_quote_v1",
        priceArea: "SE3",
        annualConsumptionKwh: 5000,
        startDate: "2026-09-01",
      }),
    ).rejects.toMatchObject({ code: "invoice_fee_conflict" });

    const ambiguous = offer(19);
    ambiguous.pricing_snapshot = {
      ...ambiguous.pricing_snapshot,
      price_components: [
        ...(ambiguous.pricing_snapshot?.price_components as unknown[]),
        {
          component_code: "invoice_fee",
          component_type: "invoice_fee",
          amount: 29,
          calculation_type: "per_invoice",
          unit: "sek_invoice",
          status: "active",
        },
      ],
    };
    vi.mocked(resolvePublicContractOffer).mockResolvedValue(ambiguous);
    await expect(
      calculateOfferQuote({
        client,
        offerReference: "offer_quote_v1",
        priceArea: "SE3",
        annualConsumptionKwh: 5000,
        startDate: "2026-09-01",
      }),
    ).rejects.toMatchObject({ code: "invoice_fee_ambiguous" });
  });

  it("requires a valid start date and customer type", async () => {
    await expect(
      calculateOfferQuote({
        client,
        offerReference: "offer_quote_v1",
        priceArea: "SE3",
        annualConsumptionKwh: 5000,
        startDate: null,
      }),
    ).rejects.toMatchObject({ code: "invalid_start_date" });

    await expect(
      calculateOfferQuote({
        client,
        offerReference: "offer_quote_v1",
        priceArea: "SE3",
        annualConsumptionKwh: 5000,
        startDate: "2026-09-01",
        customerType: "both",
      }),
    ).rejects.toMatchObject({ code: "invalid_customer_type" });
  });
});
