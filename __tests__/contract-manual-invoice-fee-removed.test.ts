// Owner decision 2026-12-19: the electricity invoice fee is removed
// (9 kap. 27 § ellagen). The customer card's manual contract no longer has the
// field; the server records only the hidden 0 kr the database needs.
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

import {
  createCustomerContract,
  customerContractInvoiceFee,
  updatedInvoiceFee,
} from "@/lib/customer-contracts/db";

function manualContract(invoiceFeeSek: unknown) {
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
    invoiceFeeSek,
    greenFeeMode: "none",
    priceSnapshot: { price_areas: ["SE3"] },
  } as Parameters<typeof createCustomerContract>[0]);
}

beforeEach(() => {
  rpcCalls.length = 0;
});

describe("manual contract without an invoice fee", () => {
  it("records the hidden 0 kr marker when the field is not sent", async () => {
    for (const fee of [undefined, null, 0]) {
      rpcCalls.length = 0;
      await expect(manualContract(fee)).rejects.toThrow(/stop_after_binding/);
      const binding = rpcCalls.find((call) => call.name === "gridex_prepare_manual_contract_binding");
      const snapshot = binding?.args.p_pricing_snapshot as Record<string, unknown>;
      const rows = snapshot.price_components as Array<Record<string, unknown>>;
      expect(rows.filter((row) => row.component_code === "invoice_fee")).toEqual([
        expect.objectContaining({ amount: 0, unit: "sek_invoice", invoice_line_visible: false }),
      ]);
      expect(rows.find((row) => row.component_code === "monthly_fee")).toMatchObject({ amount: 39 });
      expect((binding?.args.p_payload as Record<string, unknown>).invoice_fee_sek).toBe(0);
      expect(snapshot.invoice_fee_sek).toBe(0);
    }
  });

  it("refuses a positive invoice fee before anything is written", async () => {
    await expect(manualContract(19)).rejects.toThrow(/avgift för fakturan.*9 kap\. 27 § ellagen/);
    expect(rpcCalls).toHaveLength(0);
  });

  it("stores nothing or 0 on the contract row and refuses a positive fee", () => {
    expect(customerContractInvoiceFee(undefined)).toBeNull();
    expect(customerContractInvoiceFee(null)).toBeNull();
    expect(customerContractInvoiceFee("")).toBeNull();
    expect(customerContractInvoiceFee(0)).toBe(0);
    expect(() => customerContractInvoiceFee(19)).toThrow(/avgift för fakturan/);
    expect(() => customerContractInvoiceFee(-1)).toThrow(/har tagits bort/);
  });

  it("keeps an unchanged stored fee from before the removal but refuses a new one", () => {
    expect(updatedInvoiceFee(19, 19)).toBe(19);
    expect(updatedInvoiceFee("19", 19)).toBe(19);
    expect(updatedInvoiceFee(0, 19)).toBe(0);
    expect(updatedInvoiceFee(undefined, 19)).toBe(19);
    expect(updatedInvoiceFee(undefined, null)).toBeNull();
    expect(() => updatedInvoiceFee(29, 19)).toThrow(/avgift för fakturan/);
    expect(() => updatedInvoiceFee(19, null)).toThrow(/avgift för fakturan/);
  });
});
