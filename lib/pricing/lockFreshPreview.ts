import { LOCKED_INVOICE_FEE_MESSAGE, lockedLinesHaveInvoiceFee } from "@/lib/customer-contracts/invoiceFeeRule";
import { calculatePricingPreviewForUnderlay, lockPricingPreview } from "@/lib/pricing/engine";
import { tenantSelect } from "@/lib/supabase/tenantQuery";

export type LockFreshPreviewResult = { ok: true; pricingRunId: string } | { ok: false; message: string };

/**
 * Räknar om underlaget innan priset låses, så att en äldre sparad beräkning inte låser en avgift som inte får tas ut.
 * Ett pris som redan är låst ändras inte. Har det en fakturaavgift säger svaret det.
 */
export async function lockFreshPricingPreview(input: {
  companyId: string;
  pricingRunId: string;
  actorUserId?: string | null;
}): Promise<LockFreshPreviewResult> {
  const { data: run, error } = await tenantSelect(input.companyId, "pricing_runs", "id,billing_underlay_id,status,energy_direction").eq("id", input.pricingRunId)
    .maybeSingle<{ id: string; billing_underlay_id: string | null; status: string; energy_direction: string | null }>();
  if (error) throw error;
  if (!run?.billing_underlay_id) return { ok: false, message: "Prisberäkningen hittades inte." };
  if (run.status === "locked") {
    const lines = await tenantSelect(input.companyId, "pricing_preview_lines", "line_type,description,amount_ex_vat,metadata").eq("pricing_run_id", run.id);
    if (lines.error) throw lines.error;
    return run.energy_direction !== "production" && lockedLinesHaveInvoiceFee(lines.data) ? { ok: false, message: LOCKED_INVOICE_FEE_MESSAGE } : { ok: true, pricingRunId: String(run.id) };
  }
  const fresh = await calculatePricingPreviewForUnderlay({ companyId: input.companyId, billingUnderlayId: String(run.billing_underlay_id), persist: true });
  if (fresh.status !== "success" || !fresh.pricingRunId) {
    return { ok: false, message: ["Priset kunde inte räknas om och är inte låst.", ...fresh.errors].join(" ") };
  }
  await lockPricingPreview({ companyId: input.companyId, pricingRunId: fresh.pricingRunId, actorUserId: input.actorUserId ?? null });
  return { ok: true, pricingRunId: fresh.pricingRunId };
}
