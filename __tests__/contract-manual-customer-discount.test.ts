// masterplan: contract-plan-20261219 row 14 (owner decision 2026-12-19)
// A discount entered on the customer card's manual contract must reach the
// frozen price rows, so billing shows a discount row for its whole months.
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];

vi.mock("@/lib/supabase/service", () => ({
  supabaseService: {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      return { data: null, error: new Error("stop_after_binding") };
    }),
    from: vi.fn(() => {
      throw new Error("unexpected_table_read");
    }),
  },
}));
vi.mock("@/lib/supabase/tenantDb", () => ({ tenantDb: vi.fn() }));

import { createCustomerContract } from "@/lib/customer-contracts/db";
import { manualContractDiscountComponent } from "@/lib/pricing/manualContractDiscount";
import { calculatePriceComponents } from "@/lib/pricing/priceComponentCalculator";
import { resolvePricingConfiguration } from "@/lib/pricing/priceSourceResolver";
import type { BillingUnderlayInput } from "@/lib/pricing/types";

function monthStart(contractStart: string, offset: number): string {
  const [year, month] = contractStart.split("-").map(Number);
  const index = year * 12 + month - 1 + offset;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}

async function discountsOverMonths(
  priceComponents: Array<Record<string, unknown>>,
  contractStart: string,
  months: number,
): Promise<number[]> {
  const snapshot = JSON.parse(
    JSON.stringify({
      base_price_components_snapshot: [
        { label: "Fast pris", source_type: "fixed", weight_percent: 100, price_area: "SE3", fixed_price_sek_per_kwh: 1 },
      ],
      price_components_snapshot: priceComponents,
    }),
  ) as Record<string, unknown>;
  const result: number[] = [];
  for (let offset = 0; offset < months; offset += 1) {
    const underlay: BillingUnderlayInput = {
      companyId: "company-1",
      billingUnderlayId: "underlay-1",
      customerId: null,
      meteringPointId: null,
      priceArea: "SE3",
      quantityKwh: 1_000,
      periodStart: offset === 0 ? contractStart : monthStart(contractStart, offset),
      periodEnd: monthStart(contractStart, offset + 1),
      activeFrom: contractStart,
      invoiceCreated: true,
      isFirstContractPeriod: offset === 0,
      siteCount: 1,
      pricingSnapshot: snapshot,
    };
    const config = await resolvePricingConfiguration({ companyId: "company-1", contract: null, underlay });
    const calculated = calculatePriceComponents({
      underlay,
      components: config.priceComponents,
      baseAmountExVat: 1_000,
      vatRate: 0.25,
    });
    expect(calculated.errors).toEqual([]);
    result.push(
      calculated.lines
        .filter((line) => line.lineType === "campaign_discount")
        .reduce((sum, line) => sum + line.amountExVat, 0),
    );
  }
  return result;
}

function manualContract(discount: { value: number | null; unit: string | null; months?: number | null }) {
  return createCustomerContract({
    customerId: "customer-1",
    sourceType: "manual_override",
    status: "pending_signature",
    companyId: "11111111-1111-4111-8111-111111111111",
    contractName: "Manuellt avtal",
    contractType: "variable_monthly",
    energyDirection: "consumption",
    spotMarkupOrePerKwh: 4,
    monthlyFeeSek: 39,
    invoiceFeeSek: 0,
    greenFeeMode: "none",
    discountValue: discount.value,
    discountUnit: discount.unit,
    discountMonths: discount.months,
    priceSnapshot: { price_areas: ["SE3"] },
  } as Parameters<typeof createCustomerContract>[0]);
}

beforeEach(() => {
  rpcCalls.length = 0;
});

describe("discount per customer on a manual contract", () => {
  it("freezes the discount as a price row with its length", async () => {
    await expect(manualContract({ value: 50, unit: "sek_month", months: 3 })).rejects.toThrow(
      /stop_after_binding/,
    );
    const binding = rpcCalls.find((call) => call.name === "gridex_prepare_manual_contract_binding");
    const snapshot = binding?.args.p_pricing_snapshot as Record<string, unknown>;
    const rows = snapshot.price_components as Array<Record<string, unknown>>;
    const discount = rows.find((row) => row.component_type === "campaign_discount");
    expect(discount).toMatchObject({ amount: 50, unit: "sek_month" });
    expect((discount?.metadata as Record<string, unknown>).duration_months).toBe(3);
    expect(snapshot.discount_months).toBe(3);
    expect((binding?.args.p_payload as Record<string, unknown>).discount_months).toBe(3);

    expect(await discountsOverMonths(rows, "2026-09-01", 5)).toEqual([-50, -50, -50, 0, 0]);
  });

  it("requires whole months, like the catalog offer and the offer save command", async () => {
    await expect(manualContract({ value: 2, unit: "ore_per_kwh", months: null })).rejects.toThrow(
      /hela månader/,
    );
    expect(rpcCalls).toHaveLength(0);
  });

  it("bills a per-kWh discount for its months only", async () => {
    const row = manualContractDiscountComponent({ value: 2, unit: "ore_per_kwh", months: 2 });
    expect(await discountsOverMonths([row!], "2026-09-15", 4)).toEqual([-20, -20, 0, 0]);
  });

  it("adds no discount row without a discount", async () => {
    await expect(manualContract({ value: 0, unit: null })).rejects.toThrow(/stop_after_binding/);
    const snapshot = rpcCalls[0]?.args.p_pricing_snapshot as Record<string, unknown>;
    const rows = snapshot.price_components as Array<Record<string, unknown>>;
    expect(rows.some((row) => row.component_type === "campaign_discount")).toBe(false);
    // The offer save command refuses any discount value without months.
    expect((rpcCalls[0]?.args.p_payload as Record<string, unknown>).discount_value).toBeNull();
  });

  it("refuses a discount without a unit, a bad length or a percentage over 100", () => {
    expect(() => manualContractDiscountComponent({ value: 10, unit: null })).toThrow(/enhet/i);
    expect(() => manualContractDiscountComponent({ value: 10, unit: "sek_month", months: 1.5 })).toThrow(/hela månader/i);
    expect(() => manualContractDiscountComponent({ value: 10, unit: "sek_month", months: 0 })).toThrow(/hela månader/i);
    expect(() => manualContractDiscountComponent({ value: 10, unit: "sek_month" })).toThrow(/hela månader/i);
    expect(() => manualContractDiscountComponent({ value: 120, unit: "percent", months: 1 })).toThrow(/100/);
    expect(manualContractDiscountComponent({ value: null, unit: "sek_month" })).toBeNull();
    expect(manualContractDiscountComponent({ value: 0, unit: "sek_month" })).toBeNull();
  });

  it("takes a percentage of the energy cost ex VAT", async () => {
    const row = manualContractDiscountComponent({ value: 10, unit: "percent", months: 1 });
    expect(await discountsOverMonths([row!], "2026-09-01", 2)).toEqual([-100, 0]);
  });
});
