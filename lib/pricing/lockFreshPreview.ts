import { LOCKED_INVOICE_FEE_MESSAGE, lockedLinesHaveInvoiceFee } from "@/lib/customer-contracts/invoiceFeeRule";
import { calculatePricingPreviewForUnderlay, lockPricingPreview } from "@/lib/pricing/engine";
import { PricingLockRefusedError } from "@/lib/pricing/lockRefusal";
import { checkLockedAdditions } from "@/lib/pricing/templateConditions";
import { tenantSelect } from "@/lib/supabase/tenantQuery";

export type LockFreshPreviewResult = { ok: true; pricingRunId: string; warnings?: string[] } | { ok: false; message: string };

/**
 * Räknar om underlaget innan priset låses, så att en äldre sparad beräkning inte låser en avgift som inte får tas ut.
 * Ett pris som redan är låst ändras inte. Har det en fakturaavgift, eller ett tillägg som behöver kontrolleras, säger svaret det.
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
    if (run.energy_direction === "production") return { ok: true, pricingRunId: String(run.id) };
    const underlay = await tenantSelect(input.companyId, "billing_underlays", "energy_direction,customer_contract_id,contract_id,price_plan_version_id")
      .eq("id", run.billing_underlay_id).maybeSingle<Record<string, unknown>>();
    if (underlay.error) throw underlay.error;
    const checked = await checkLockedAdditions({ companyId: input.companyId, underlay: underlay.data ?? {}, lines: (lines.data ?? []) as Record<string, unknown>[] });
    if (lockedLinesHaveInvoiceFee(checked.lines)) return { ok: false, message: LOCKED_INVOICE_FEE_MESSAGE };
    return { ok: true, pricingRunId: String(run.id), ...(checked.warnings.length > 0 ? { warnings: checked.warnings } : {}) };
  }
  const fresh = await calculatePricingPreviewForUnderlay({ companyId: input.companyId, billingUnderlayId: String(run.billing_underlay_id), persist: true });
  if (fresh.status !== "success" || !fresh.pricingRunId) {
    return { ok: false, message: ["Priset kunde inte räknas om och är inte låst.", ...fresh.errors].join(" ") };
  }
  try {
    await lockPricingPreview({ companyId: input.companyId, pricingRunId: fresh.pricingRunId, actorUserId: input.actorUserId ?? null });
  } catch (refused) {
    if (refused instanceof PricingLockRefusedError) return { ok: false, message: refused.message };
    throw refused;
  }
  return { ok: true, pricingRunId: fresh.pricingRunId };
}
