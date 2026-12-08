// finding: OPS-1811C-08 (avrundningspolicy, partnerrader utan moms)
// Audit 2026-12-02: när partnern inte skickar moms/brutto på en rad räknas de med exakt
// avrundning (docs/billing/rounding-policy.md, tabellen "Skrivare av fakturarader").
import { beforeEach, describe, expect, it, vi } from "vitest";
import { upsertPartnerCustomerInvoice } from "@/lib/customer-portal/partnerInvoices";
import { invoiceDecimal, invoiceMinorUnits, multiplyInvoiceDecimals } from "@/lib/pricing/exactInvoiceDecimal";

const inserted = vi.hoisted(() => ({ lines: [] as Array<Record<string, unknown>> }));

vi.mock("@/lib/supabase/service", () => ({
  supabaseService: {
    from: (table: string) => {
      const query: Record<string, unknown> = {
        upsert: () => query,
        select: () => query,
        single: async () => ({ data: { id: "unit-invoice" }, error: null }),
        delete: () => query,
        eq: () => query,
        then: (resolve: (value: unknown) => void) => resolve({ error: null }),
        insert: async (rows: Array<Record<string, unknown>>) => {
          if (table !== "customer_invoice_lines") throw new Error(`Unexpected insert: ${table}`);
          inserted.lines.push(...rows);
          return { error: null };
        },
      };
      return query;
    },
  },
}));

beforeEach(() => { inserted.lines = []; });

async function upsert(lines: Array<{ amountExVat: number; vatRate: number }>) {
  await upsertPartnerCustomerInvoice({
    companyId: "unit-company", customerId: "unit-customer", partnerInvoiceReference: "unit-ref",
    lines: lines.map((line, index) => ({ description: `rad ${index}`, ...line })),
  });
  return inserted.lines;
}

describe("partner invoice line without VAT uses exact rounding", () => {
  it("2,75 kr at 6 % gives 0,17 kr VAT (exact 0,165), not the float 0,16", async () => {
    const [line] = await upsert([{ amountExVat: 2.75, vatRate: 0.06 }]);
    expect(line).toMatchObject({ amount_ex_vat: 2.75, vat_amount: 0.17, amount_inc_vat: 2.92 });
  });

  it("property: row VAT = round(net × rate) half away from zero and gross = net + VAT", async () => {
    let seed = 11;
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const rates = [0.25, 0.12, 0.06, 0];
    const input = Array.from({ length: 3000 }, () => {
      const minor = Math.floor(random() * 2_000_000) * (random() < 0.2 ? -1 : 1);
      return { amountExVat: minor / 100, vatRate: rates[Math.floor(random() * rates.length)] };
    });
    const rows = await upsert(input);
    const failures = rows.filter((row, index) => {
      const expected = invoiceMinorUnits(multiplyInvoiceDecimals(
        invoiceDecimal(input[index].amountExVat), invoiceDecimal(input[index].vatRate),
      ));
      const vat = BigInt(Math.round(Number(row.vat_amount) * 100));
      const gross = Math.round(Number(row.amount_inc_vat) * 100);
      return vat !== expected || gross !== Math.round(input[index].amountExVat * 100) + Number(vat);
    });
    expect(failures).toEqual([]);
  });

  it("keeps partner-supplied VAT and gross unchanged", async () => {
    const [line] = await upsert([{ amountExVat: 2.75, vatRate: 0.06, vatAmount: 0.16, amountIncVat: 2.91 } as never]);
    expect(line).toMatchObject({ vat_amount: 0.16, amount_inc_vat: 2.91 });
  });
});
