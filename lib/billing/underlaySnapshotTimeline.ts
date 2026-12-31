import { supabaseService } from "@/lib/supabase/service";
import { tenantDb } from "@/lib/supabase/tenantDb";
import { isUuid } from "@/lib/validation/uuid";
import { lastIncludedBillingDate, stockholmCivilDate } from "./underlayContractCoverage";
import { instantMicros, localDateBoundary, object, text, type JsonRecord } from "./underlayIntervals";
import type { PriceWindow } from "./underlayPriceWindows";
import { UnderlaySnapshotError } from "./underlayStoreIssues";

export async function loadSnapshotTimeline(
  companyId: string,
  contractId: string | null,
  segmentStart: string,
  segmentEnd: string,
  contract: JsonRecord | null,
  expectedCustomerId: string | null,
): Promise<{ snapshots: JsonRecord[]; controlledRevision: boolean }> {
  if (!contractId) return { snapshots: [], controlledRevision: false };
  const date = stockholmCivilDate(segmentStart);
  const lastDate = lastIncludedBillingDate(segmentEnd);
  // Only controlled unsigned proposal revisions extend the original timeline.
  // These have a private, insert-time provenance guard; after real signing,
  // the current contract and receipt bind the authoritative immutable CPS.
  // tenantDb adds the company_id filter itself (service-role ratchet).
  const revisionLookup = await (tenantDb(companyId).from("contract_price_snapshots").select("id") as ReturnType<ReturnType<typeof supabaseService.from>["select"]>)
    .eq("contract_id", contractId)
    .eq("source", "customer_contract_unsigned_edit").limit(1);
  if (revisionLookup.error) throw revisionLookup.error;
  const hasRevision = (revisionLookup.data ?? []).length > 0;
  const revisionMarker = text(object(contract?.price_snapshot).source) === "customer_contract_unsigned_edit";
  if (hasRevision || revisionMarker) {
    const snapshotId = text(contract?.contract_price_snapshot_id);
    const versionId = text(contract?.price_plan_version_id);
    const customerId = text(contract?.customer_id);
    const hash = text(contract?.snapshot_hash);
    const productId = text(contract?.contract_product_id);
    const productVersionId = text(contract?.contract_product_version_id);
    const publicationId = text(contract?.contract_publication_version_id);
    const legalId = text(contract?.legal_bundle_version_id);
    const planId = text(contract?.price_plan_id), bookId = text(contract?.price_book_id);
    if (!hasRevision || !revisionMarker || !snapshotId || !versionId || !customerId || customerId !== expectedCustomerId
        || !productId || !productVersionId || !publicationId || !legalId || !planId || !bookId
        || !hash || !/^[0-9a-f]{64}$/.test(hash)
        || text(contract?.id) !== contractId || text(contract?.company_id) !== companyId
        || !text(contract?.signed_at) || !text(contract?.locked_at)
        || text(object(contract?.signature_snapshot).pricing_snapshot_sha256) !== hash) {
      throw new UnderlaySnapshotError("billing_unsigned_revision_snapshot_binding_invalid");
    }
    const exact = await supabaseService.from("contract_price_snapshots").select("*")
      .eq("company_id", companyId).eq("customer_id", customerId).eq("contract_id", contractId)
      .eq("id", snapshotId).eq("price_plan_version_id", versionId)
      .eq("source", "customer_contract_unsigned_edit")
      .lte("valid_from", date).or(`valid_to.is.null,valid_to.gte.${date}`).maybeSingle();
    if (exact.error) throw exact.error;
    const row = exact.data as JsonRecord | null;
    const frozen = object(row?.snapshot_json);
    const validFrom = text(row?.valid_from), validTo = text(row?.valid_to);
    if (!row || text(row.snapshot_hash) !== hash || text(row.snapshot_quality) !== "canonical"
        || text(frozen.price_plan_version_id) !== versionId
        || text(row.price_plan_id) !== planId || text(row.price_book_id) !== bookId
        || text(frozen.contract_product_version_id) !== productVersionId
        || text(frozen.contract_publication_version_id) !== publicationId
        || text(frozen.legal_bundle_version_id) !== legalId
        || !validFrom || validFrom > date || (validTo !== null && validTo < lastDate)) {
      throw new UnderlaySnapshotError("billing_unsigned_revision_snapshot_binding_invalid");
    }
    return { snapshots: [row], controlledRevision: true };
  }
  // A civil billing month has at most 31 version starts plus an earlier
  // effective version. An extra row allows us to reject an ambiguous timeline.
  const response = await (tenantDb(companyId).from("contract_price_snapshots").select("*") as ReturnType<ReturnType<typeof supabaseService.from>["select"]>)
    .eq("contract_id", contractId)
    .lte("valid_from", lastDate)
    .or(`valid_to.is.null,valid_to.gte.${date}`)
    .order("valid_from", { ascending: true })
    .limit(33);
  if (response.error) throw response.error;
  return { snapshots: (response.data ?? []) as JsonRecord[], controlledRevision: false };
}

export type PriceTimeline = { from: string; until: string; snapshotIds: string[]; basisSha256?: string };

type EffectivePriceTimeline =
  | { kind: "legacy" }
  | { kind: "held" }
  | { kind: "ready"; basisSha256: string; windows: Array<PriceWindow & { snapshot: JsonRecord }> };

type EffectivePriceTimelineRpc = {
  rpc(name: "gridex_read_effective_contract_price_timeline_v1", args: {
    p_company_id: string; p_customer_id: string; p_contract_id: string; p_start: string; p_end: string;
  }): PromiseLike<{ data: unknown; error: unknown }>;
};

export async function readEffectivePriceTimeline(
  companyId: string, customerId: string, contractId: string, segment: { start: string; end: string },
): Promise<EffectivePriceTimeline> {
  const service = supabaseService as unknown as EffectivePriceTimelineRpc;
  const { data, error } = await service.rpc("gridex_read_effective_contract_price_timeline_v1", {
    p_company_id: companyId, p_customer_id: customerId, p_contract_id: contractId,
    p_start: segment.start, p_end: segment.end,
  });
  if (error) throw error;
  const receipt = object(data);
  if (receipt.kind === "legacy" && Object.keys(receipt).length === 1) return { kind: "legacy" };

  const basisSha256 = text(receipt.basisSha256);
  const segments = receipt.segments;
  if (receipt.kind !== "ready" || !basisSha256 || !/^[a-f0-9]{64}$/.test(basisSha256) ||
      !Array.isArray(segments) || segments.length < 1 || segments.length > 32) return { kind: "held" };

  let cursor = instantMicros(segment.start);
  const segmentEnd = instantMicros(segment.end);
  if (cursor === null || segmentEnd === null || segmentEnd <= cursor) return { kind: "held" };
  const windows: Array<PriceWindow & { snapshot: JsonRecord }> = [];
  const priceIds = new Set<string>();
  for (const candidate of segments) {
    const member = object(candidate);
    const snapshot = object(member.snapshot);
    const priceId = text(snapshot.id);
    const from = text(member.effectiveFrom);
    const until = text(member.effectiveUntil);
    if (!priceId || !isUuid(priceId) || priceIds.has(priceId) ||
        snapshot.company_id !== companyId || snapshot.customer_id !== customerId || snapshot.contract_id !== contractId ||
        !from || !until || instantMicros(from) !== cursor) return { kind: "held" };
    const end = instantMicros(until);
    if (end === null || end <= cursor || end > segmentEnd) return { kind: "held" };

    // The native receipt clips the first and last windows to the requested
    // supply instants. Every interior effective day starts at Swedish midnight.
    const boundary = end === segmentEnd ? segment.end : localDateBoundary(stockholmCivilDate(until));
    if (instantMicros(boundary) !== end) return { kind: "held" };
    windows.push({ start: windows.at(-1)?.end ?? segment.start, end: boundary, snapshot });
    priceIds.add(priceId);
    cursor = end;
  }
  return cursor === segmentEnd ? { kind: "ready", basisSha256, windows } : { kind: "held" };
}
