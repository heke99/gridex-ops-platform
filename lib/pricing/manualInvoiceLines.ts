import { finalizePricingPreview } from "@/lib/pricing/pricePreviewBuilder";
import type { PricingPreviewResult, UnfinalizedPricingLine } from "@/lib/pricing/types";
import { tenantDb } from "@/lib/supabase/tenantDb";

// Manual invoice lines (20261222965000): lines that one person added and another attested are priced together with
// the contract's own lines, so totals, VAT, PDF, file, Capway and credit note all read one stored calculation.
// The database takes a line into use when the pricing run is locked, exactly once.

type Row = Record<string, unknown>;
const KINDS = new Set(["fee", "compensation", "deduction"]);
/** After every contract line, before the information line about the customer's production (10 000). */
const FIRST_SORT_ORDER = 9_000;

export const MANUAL_LINES_CHANGED_MESSAGE =
  "En manuell fakturarad ändrades medan fakturan bereddes. Räkna om fakturaunderlaget och försök igen.";

export function isManualLinesChangedError(error: unknown): boolean {
  return (error as { message?: unknown } | null)?.message === "manual_invoice_line_changed_recalculate";
}

async function attestedLines(companyId: string, billingUnderlayId: string): Promise<UnfinalizedPricingLine[]> {
  // Company-bound by its arguments; only callable by the service role. Not in the generated types yet.
  const db = tenantDb(companyId).unscoped();
  const rpc = db.rpc.bind(db) as unknown as (fn: string, args: Row) => PromiseLike<{ data: unknown; error: unknown }>;
  const { data, error } = await rpc("gridex_manual_invoice_lines_for_pricing_v1", {
    p_company_id: companyId, p_billing_underlay_id: billingUnderlayId,
  });
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("De manuella fakturaraderna kunde inte läsas.");
  return (data as Row[]).map((row, index) => {
    const amount = Number(row.amountExVat);
    const vatRate = Number(row.vatRate);
    if (typeof row.id !== "string" || typeof row.description !== "string" || !KINDS.has(String(row.kind)) ||
        !Number.isFinite(amount) || amount === 0 || (row.kind === "fee") !== (amount > 0) ||
        !Number.isFinite(vatRate) || vatRate < 0 || vatRate > 1) {
      throw new Error("De manuella fakturaraderna kunde inte läsas.");
    }
    return {
      lineType: `manual_${row.kind}`,
      description: row.description,
      quantity: 1,
      unit: "st",
      unitPriceExVat: amount,
      amountExVat: amount,
      vatRate,
      vatAmount: 0,
      amountIncVat: 0,
      sortOrder: FIRST_SORT_ORDER + index,
      metadata: { manual_invoice_line_id: row.id, vat_rate_explicit: true },
    };
  });
}

/** Never lets a manual line reach the "discount stops at 0 kr" rule: that rule is about the contract's own discounts. */
function belowZero(result: PricingPreviewResult, extra: UnfinalizedPricingLine[]): boolean {
  const plain = [...result.lines, ...extra].map((line) => ({
    ...line, metadata: { ...(line.metadata ?? {}), discount_line: false },
  }));
  const total = finalizePricingPreview({ lines: plain, vatRate: 0 });
  return total.totalExVat < 0 || total.totalIncVat < 0;
}

/**
 * Adds the attested lines to a successful calculation. A compensation or deduction larger than the invoice is left
 * out with a warning and waits for a later invoice: an ordinary invoice never becomes negative.
 */
export async function withManualInvoiceLines(input: {
  companyId: string;
  billingUnderlayId: string;
  result: PricingPreviewResult;
  /** False on an invoice that may only carry energy (supply before a withdrawal): no fees are added there. */
  allowFees: boolean;
}): Promise<PricingPreviewResult> {
  const { result } = input;
  if (result.status !== "success") return result;
  const candidates = (await attestedLines(input.companyId, input.billingUnderlayId))
    .filter((line) => input.allowFees || line.amountExVat < 0)
    // Fees first, so that a deduction is measured against the whole invoice.
    .sort((a, b) => Number(b.amountExVat > 0) - Number(a.amountExVat > 0));
  const used: UnfinalizedPricingLine[] = [];
  const warnings = [...result.warnings];
  for (const line of candidates) {
    if (line.amountExVat < 0 && belowZero(result, [...used, line])) {
      warnings.push(`Den manuella raden "${line.description}" är större än fakturan och togs inte med. Den väntar på nästa faktura. Dela upp beloppet på flera rader om en del ska dras nu.`);
      continue;
    }
    used.push(line);
  }
  if (!used.length) return { ...result, warnings };
  return finalizePricingPreview({
    billingUnderlayId: result.billingUnderlayId,
    lines: [...result.lines, ...used],
    warnings,
    errors: result.errors,
    // Every line already has its rate; a line at 0 % stays at 0 %.
    vatRate: 0,
    rounding: result.roundingPolicy,
  });
}
