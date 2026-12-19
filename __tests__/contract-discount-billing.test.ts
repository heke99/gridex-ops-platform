import { describe, expect, it } from "vitest";

import { unitLifecycleConflict } from "@/lib/pricing/commercialModel";
import { normalizeContractPricing } from "@/lib/pricing/contractPricingVersioning";
import { invoiceDecimal } from "@/lib/pricing/exactInvoiceDecimal";
import { calculatePriceComponents } from "@/lib/pricing/priceComponentCalculator";
import { finalizePricingPreview } from "@/lib/pricing/pricePreviewBuilder";
import {
  campaignCoversPeriod,
  resolvePricingConfiguration,
} from "@/lib/pricing/priceSourceResolver";
import type {
  BillingUnderlayInput,
  PriceComponent,
  UnfinalizedPricingLine,
} from "@/lib/pricing/types";

// Contract discounts as the admin form creates them, billed month by month
// through the same resolver and calculator as a real invoice.

type Discount = {
  value: number;
  unit: "sek_month" | "ore_per_kwh" | "percent" | "sek_once";
  months: number;
  base?: string;
  startsOn?: "contract_start" | "calendar_month";
};

function discountSnapshot(discount: Discount) {
  const pricing = normalizeContractPricing({
    name: "Rabattavtal",
    contractType: "variable_monthly",
    customerType: "private",
    spotMarkupOrePerKwh: 4,
    discountValue: discount.value,
    discountUnit: discount.unit,
    discountMonths: discount.months,
    discountCalculationBase: discount.base,
    discountStartsOnMode: discount.startsOn,
    vatRate: 25,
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
      price_components_snapshot: pricing.snapshot.price_components.filter(
        (component) => component.component_code === "campaign_discount",
      ),
    }),
  ) as Record<string, unknown>;
}

function monthStart(contractStart: string, offset: number): string {
  const [year, month] = contractStart.split("-").map(Number);
  const index = year * 12 + month - 1 + offset;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}

async function discountForMonth(
  snapshot: Record<string, unknown>,
  contractStart: string,
  offset: number,
  baseAmountExVat = 1_000,
) {
  const periodStart =
    offset === 0 ? contractStart : monthStart(contractStart, offset);
  const underlay: BillingUnderlayInput = {
    companyId: "company-1",
    billingUnderlayId: "underlay-1",
    customerId: null,
    meteringPointId: null,
    priceArea: "SE3",
    quantityKwh: 1_000,
    periodStart,
    periodEnd: monthStart(contractStart, offset + 1),
    activeFrom: contractStart,
    invoiceCreated: true,
    isFirstContractPeriod: offset === 0,
    siteCount: 1,
    pricingSnapshot: snapshot,
  };
  const config = await resolvePricingConfiguration({
    companyId: "company-1",
    contract: null,
    underlay,
  });
  const result = calculatePriceComponents({
    underlay,
    components: config.priceComponents,
    baseAmountExVat,
    vatRate: 0.25,
  });
  expect(result.errors).toEqual([]);
  return result.lines
    .filter((line) => line.lineType === "campaign_discount")
    .reduce((sum, line) => sum + line.amountExVat, 0);
}

async function discountsOverMonths(
  discount: Discount,
  contractStart: string,
  months: number,
) {
  const snapshot = discountSnapshot(discount);
  const result: number[] = [];
  for (let offset = 0; offset < months; offset += 1)
    result.push(await discountForMonth(snapshot, contractStart, offset));
  return result;
}

describe("timed contract discounts", () => {
  it("gives a 3-month monthly discount on exactly 3 invoices", async () => {
    const amounts = await discountsOverMonths(
      { value: 50, unit: "sek_month", months: 3 },
      "2026-09-01",
      5,
    );
    expect(amounts).toEqual([-50, -50, -50, 0, 0]);
  });

  it("counts whole months from a mid-month contract start", async () => {
    const amounts = await discountsOverMonths(
      { value: 50, unit: "sek_month", months: 2 },
      "2026-09-15",
      4,
    );
    expect(amounts).toEqual([-50, -50, 0, 0]);
  });

  it("starts at the next whole calendar month when chosen", async () => {
    const amounts = await discountsOverMonths(
      { value: 50, unit: "sek_month", months: 2, startsOn: "calendar_month" },
      "2026-09-15",
      4,
    );
    expect(amounts).toEqual([0, -50, -50, 0]);
  });

  it("grants a one-time discount once, not every campaign month", async () => {
    const amounts = await discountsOverMonths(
      { value: 300, unit: "sek_once", months: 6 },
      "2026-09-01",
      4,
    );
    expect(amounts).toEqual([-300, 0, 0, 0]);
  });

  it("crosses a year boundary without an extra month", () => {
    const component: Pick<PriceComponent, "metadata"> = {
      metadata: { duration_months: 2, starts_on_mode: "contract_start" },
    };
    const covered = ["2026-11-01", "2026-12-01", "2027-01-01"].map(
      (periodStart) =>
        campaignCoversPeriod(component, {
          activeFrom: "2026-11-01",
          periodStart,
        }),
    );
    expect(covered).toEqual([true, true, false]);
  });
});

describe("discount amounts", () => {
  it("defaults a percentage discount to the energy cost ex VAT", () => {
    const pricing = normalizeContractPricing({
      name: "Procent",
      contractType: "variable_monthly",
      customerType: "private",
      spotMarkupOrePerKwh: 4,
      discountValue: 10,
      discountUnit: "percent",
      discountMonths: 3,
      vatRate: 25,
    });
    const discount = pricing.snapshot.price_components.find(
      (component) => component.component_code === "campaign_discount",
    );
    expect(discount?.calculation_base).toBe("energy_cost_ex_vat");
  });

  it("drops a stale base from a non-percentage discount", () => {
    const pricing = normalizeContractPricing({
      name: "Kronor",
      contractType: "variable_monthly",
      customerType: "private",
      spotMarkupOrePerKwh: 4,
      discountValue: 20,
      discountUnit: "sek_month",
      discountMonths: 3,
      discountCalculationBase: "portfolio_cost",
      vatRate: 25,
    });
    const discount = pricing.snapshot.price_components.find(
      (component) => component.component_code === "campaign_discount",
    );
    expect(discount?.calculation_base).toBeNull();
  });

  it("rejects a percentage discount on a cost the contract does not have", () => {
    expect(() =>
      normalizeContractPricing({
        name: "Fel bas",
        contractType: "variable_monthly",
        customerType: "private",
        spotMarkupOrePerKwh: 4,
        discountValue: 10,
        discountUnit: "percent",
        discountMonths: 3,
        discountCalculationBase: "portfolio_cost",
        vatRate: 25,
      }),
    ).toThrow(/portföljandel/);
  });

  it("takes 10 % of the VAT-inclusive cost without adding VAT twice", async () => {
    const snapshot = discountSnapshot({
      value: 10,
      unit: "percent",
      months: 3,
      base: "energy_cost_inc_vat",
    });
    const exVat = await discountForMonth(snapshot, "2026-09-01", 0);
    // 1 000 kr ex VAT is 1 250 kr incl. VAT; 10 % of that is 125 kr incl. VAT,
    // which is 100 kr ex VAT before the row's own VAT is added.
    expect(exVat).toBe(-100);
  });
});

describe("discounts stop at 0 kr on the rounded invoice", () => {
  const underlay: BillingUnderlayInput = {
    companyId: "company-1",
    customerId: null,
    meteringPointId: null,
    priceArea: "SE3",
    quantityKwh: 500,
    periodStart: "2026-09-01",
    periodEnd: "2026-10-01",
    invoiceCreated: true,
    isFirstContractPeriod: false,
  };

  function energy(amount: number, sortOrder = 10): UnfinalizedPricingLine {
    return {
      lineType: "energy",
      description: "El",
      quantity: 1,
      unit: "st",
      unitPriceExVat: amount,
      amountExVat: amount,
      vatRate: 0.25,
      vatAmount: 0,
      amountIncVat: amount,
      unroundedAmountExVat: invoiceDecimal(String(amount)),
      sortOrder,
      metadata: { vat_rate_explicit: true },
    };
  }

  function invoice(
    baseLines: UnfinalizedPricingLine[],
    components: PriceComponent[],
    baseAmountExVat: number,
  ) {
    const priced = calculatePriceComponents({
      underlay,
      components,
      baseAmountExVat,
      vatRate: 0.25,
      rounding: "invoice_decimal_v1",
    });
    expect(priced.errors).toEqual([]);
    return finalizePricingPreview({
      lines: [...baseLines, ...priced.lines],
      vatRate: 0.25,
      rounding: "invoice_decimal_v1",
    });
  }

  const fixedDiscount = (amount: number, priority = 300): PriceComponent => ({
    componentType: "campaign_discount",
    name: "Kampanjrabatt",
    calculationType: "discount_fixed",
    amount,
    unit: "sek_month",
    priority,
  });

  it("caps a discount larger than the period at exactly 0 kr", () => {
    const result = invoice([energy(120.5)], [fixedDiscount(500)], 120.5);
    const discount = result.lines.find((line) => line.description === "Kampanjrabatt");
    expect(discount?.amountExVat).toBe(-120.5);
    expect(discount?.metadata?.discount_capped_at_zero).toBe(true);
    expect(result.totalExVat).toBe(0);
    expect(result.totalIncVat).toBe(0);
  });

  it("does not go below 0 kr after rounding each line", () => {
    const base = [energy(5.004, 10), energy(5.004, 11)];
    const result = invoice(base, [fixedDiscount(300)], 10.008);
    expect(result.totalExVat).toBe(0);
    expect(result.totalIncVat).toBeGreaterThanOrEqual(0);
  });

  it("counts fees charged after the discount before capping", () => {
    const result = invoice(
      [energy(20)],
      [
        fixedDiscount(50),
        {
          componentType: "custom_addon",
          name: "Serviceavgift",
          calculationType: "fixed_monthly",
          amount: 49,
          unit: "sek_month",
          priority: 900,
        },
      ],
      20,
    );
    const discount = result.lines.find((line) => line.description === "Kampanjrabatt");
    // 20 kr energy + 49 kr fee covers the whole 50 kr discount: 19 kr remains.
    expect(discount?.amountExVat).toBe(-50);
    expect(discount?.metadata?.discount_capped_at_zero).toBeUndefined();
    expect(result.totalExVat).toBe(19);
  });

  it("keeps the total incl. VAT at 0 kr with a VAT-exempt fee", () => {
    const result = invoice(
      [energy(100)],
      [
        {
          componentType: "custom_addon",
          name: "Momsfri avgift",
          calculationType: "fixed_monthly",
          amount: 50,
          unit: "sek_month",
          vatApplicable: false,
          priority: 100,
        },
        fixedDiscount(300),
      ],
      100,
    );
    expect(result.totalExVat).toBeGreaterThanOrEqual(0);
    expect(result.totalIncVat).toBe(0);
  });

  it("never turns a later percentage fee into a credit", () => {
    const result = invoice(
      [energy(100)],
      [
        {
          componentType: "custom_addon",
          name: "Avgift",
          calculationType: "fixed_monthly",
          amount: 50,
          unit: "sek_month",
          priority: 10,
        },
        fixedDiscount(300, 50),
        {
          componentType: "custom_addon",
          name: "Procentavgift",
          calculationType: "percentage",
          calculationBase: "invoice_subtotal",
          amount: 2,
          unit: "percent",
          priority: 100,
        },
      ],
      100,
    );
    const percent = result.lines.find((line) => line.description === "Procentavgift");
    expect(percent?.amountExVat).toBe(0);
    expect(result.totalExVat).toBe(0);
  });

  it("shows a capped per-kWh discount as one amount", () => {
    const result = invoice(
      [energy(30)],
      [
        {
          componentType: "campaign_discount",
          name: "Kampanjrabatt",
          calculationType: "discount_per_kwh",
          amount: 10,
          unit: "ore_per_kwh",
        },
      ],
      30,
    );
    const discount = result.lines.find((line) => line.description === "Kampanjrabatt");
    expect(discount?.amountExVat).toBe(-30);
    expect(discount?.quantity).toBe(1);
    expect(discount?.unitPriceExVat).toBe(-30);
    expect(result.totalIncVat).toBe(0);
  });

  it("gives no discount when the period is already a credit without it", () => {
    const result = invoice([energy(-40)], [fixedDiscount(50)], -40);
    const discount = result.lines.find((line) => line.description === "Kampanjrabatt");
    expect(discount?.amountExVat).toBe(0);
    expect(result.totalExVat).toBe(-40);
  });

  it("leaves a correction run uncapped so it mirrors the original lines", () => {
    const priced = calculatePriceComponents({
      underlay: { ...underlay, energyDirection: "consumption_correction" },
      components: [fixedDiscount(500)],
      baseAmountExVat: 10,
      vatRate: 0.25,
      rounding: "invoice_decimal_v1",
    });
    const result = finalizePricingPreview({
      lines: [energy(10), ...priced.lines],
      vatRate: 0.25,
      rounding: "invoice_decimal_v1",
    });
    expect(result.totalExVat).toBe(-490);
  });

  it("never repeats an older one-time discount frozen as a campaign", () => {
    const result = calculatePriceComponents({
      underlay,
      components: [
        {
          componentType: "campaign_discount",
          name: "Kampanjrabatt",
          calculationType: "discount_fixed",
          amount: 300,
          unit: "sek_once",
          metadata: { lifecycle: "limited_campaign", duration_months: 6 },
        },
      ],
      baseAmountExVat: 1_000,
      vatRate: 0.25,
    });
    expect(result.lines).toEqual([]);
  });
});

describe("unit and charge frequency", () => {
  it("rejects a yearly amount charged every month", () => {
    expect(unitLifecycleConflict("sek_year", "recurring")).not.toBeNull();
    expect(unitLifecycleConflict("sek_once", "recurring")).not.toBeNull();
    expect(unitLifecycleConflict("sek_month", "once_per_contract")).not.toBeNull();
  });

  it("accepts units that match their charge frequency", () => {
    expect(unitLifecycleConflict("sek_year", "annual")).toBeNull();
    expect(unitLifecycleConflict("sek_once", "once_per_site")).toBeNull();
    expect(unitLifecycleConflict("sek_month", "recurring")).toBeNull();
    expect(unitLifecycleConflict("ore_per_kwh", "consumption_based")).toBeNull();
  });
});
