import { isSharedBillingFailure, leaveBillingReview } from "./monthlyReview";
import { paginatedRows, readReconciliationPages } from '@/lib/billing/underlayPages'
import { withBillingLease } from "./monthLease";
import {loadBillingMonthFrames} from './civilMonthAuthority'
import { trackPreliminaryBilling } from "@/lib/customer-legal/preliminaryBilling";
import { supabaseService } from "@/lib/supabase/service";
import { tenantDb } from "@/lib/supabase/tenantDb";
import { isPriceArea } from "@/lib/pricing/types";
import { normalizePriceComponent } from "@/lib/pricing/snapshotComponents";
import { normalizePricingUnitForComponent } from "@/lib/pricing/unitConversion";
import { assertBillingPeriodOpen, getBillingPeriodLock } from "@/lib/billing/invoiceReadiness";
import { assertPlatformSchemaReady } from "@/lib/platform/schemaReadiness";
import { stockholmDateForInstant, stockholmMonthBounds } from "@/lib/time/stockholm";
import { evaluateBillingGate } from "@/lib/billing/billingGate";
import { loadQualifiedBillingValues } from './sourceBasis';
import { refreshPlannedCloseEvidence } from '@/lib/billing/plannedCloseEvidence'
import { retainedV1NumberDecimal, sumUtiltsDecimals } from '@/lib/ediel/utilts/exactDecimal';
import {
  companyEstimatesMissingConsumption,
  missingWindows,
} from "@/lib/billing/consumptionEstimate";
import { holdRefusedEstimate, prepareConsumptionEstimate, type EstimateOutcome, type StoredEstimate } from "@/lib/billing/estimatedConsumption";
import { saveEstimateCorrections } from "@/lib/billing/estimateCorrections";
import { ensureHistoricalMeteringRequest } from "@/lib/billing/historyRequest";
import { checkHistoryNeedsInParts, historyNeedResult, holdRefusedHistoryNeeds } from "@/lib/billing/underlayHistoryNeed";
import { storeUnderlayGenerationReceipt, type UnderlayGenerationRow } from "@/lib/billing/underlayGenerationReceipt";
import { newestDeliveries, readValueVersions } from "@/lib/billing/newestDeliveries";
import { directionMismatchWarnings, heldUnderlayScope, inHeldScope, isUnderlayDataRefusal, underlayWriteError, type HeldUnderlayPoint } from "@/lib/billing/underlayPeriodOverlap";
import { isUuid } from "@/lib/validation/uuid";
import { canonicalFixedBaseRate, estimateStepMs, isCanonicalZeroInvoiceFeeOnly, planPriceWindows, type PriceWindow } from "./underlayPriceWindows";
import { UnderlaySnapshotError, compactE66SourceMetadata, conflictedPriceContract, isPriceTimelineConflict, refusedPriceBasisContract } from "./underlayStoreIssues";
import {
  addDays,
  clipMeteringRowToSegment,
  edielNormalTimeMonth,
  instantMicros,
  localDateBoundary,
  object,
  plannedMarketWindow,
  quantityKwh,
  segmentBounds,
  text,
  validateIntervalCoverage,
  type JsonRecord,
} from "./underlayIntervals";

import {
  contractCoversSegment,
  fixedPriceBindingEndedReview,
  lastIncludedBillingDate,
  stockholmCivilDate,
} from "./underlayContractCoverage";

export { contractCoversSegment, fixedPriceBindingEndedReview, stockholmCivilDate };

type UnderlayResult = {
  underlayId: string | null;
  status: "ready_for_pricing" | "needs_review";
  sourceTable: "normalized_metering_values";
  sourceRows: number;
  warnings: string[];
  /** Databasen nekade mätpunkten; det tidigare underlaget är oförändrat. Följer med i kvittot. */
  heldPoint?: HeldUnderlayPoint;
  /** Osparad rad i månadskörningen. Kundbyten gör att mätpunkten inte alltid räcker som nyckel. */
  stoppedCustomerId?: string;
  historyNeed?: {
    state: "awaiting_qualification";
    customerId: string;
    meteringPointId: string;
    supplyPeriodId: string | null;
    start: string;
    end: string;
  };
};

const RECONCILIATION_PAGE_SIZE = 100;
const SIGNED_PRICE_ADDENDUM_SOURCE = "staff_manually_verified_signed_addendum_v1";

function normalizedPriceArea(value: unknown): string | null {
  const candidate = text(value)?.toUpperCase() ?? null;
  return candidate && isPriceArea(candidate) ? candidate : null;
}

export function resolveBillingUnderlayPriceArea(input: {
  snapshot: JsonRecord;
  contract?: JsonRecord | null;
  rows?: JsonRecord[];
}): { priceArea: string | null; conflicts: string[] } {
  const snapshotArea = normalizedPriceArea(input.snapshot.price_area);
  const contractArea = normalizedPriceArea(input.contract?.price_area_used);
  const meteringAreas = new Set(
    (input.rows ?? [])
      .map((row) =>
        normalizedPriceArea(
          row.price_area ?? row.price_area_code ?? row.bidding_zone_code,
        ),
      )
      .filter((area): area is string => Boolean(area)),
  );
  const priceArea =
    snapshotArea ??
    contractArea ??
    (meteringAreas.size === 1 ? [...meteringAreas][0] : null);
  const conflicts: string[] = [];
  if (snapshotArea && contractArea && snapshotArea !== contractArea) {
    conflicts.push(`contract:${contractArea}`);
  }
  if (priceArea) {
    for (const area of meteringAreas) {
      if (area !== priceArea) conflicts.push(`metering_value:${area}`);
    }
  }
  if (meteringAreas.size > 1)
    conflicts.push("metering_values_multiple_price_areas");
  return { priceArea, conflicts: [...new Set(conflicts)] };
}

function strictNumberOrNull(value: unknown): number | null {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Number(value.replace(",", "."))
        : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function absoluteQuantity(row: JsonRecord): string { const quantity = quantityKwh(row); return quantity.startsWith('-') ? quantity.slice(1) : quantity; }

type EnergyDirection =
  | "consumption"
  | "production"
  | "consumption_correction";

function normalizeEnergyDirection(row: JsonRecord): EnergyDirection {
  const explicit = text(row.direction)?.toLowerCase() ?? null;
  if (
    explicit &&
    ["production", "net_production", "export", "surplus"].includes(explicit)
  ) {
    return "production";
  }
  if (
    explicit &&
    [
      "consumption_correction",
      "negative_consumption",
      "correction",
    ].includes(explicit)
  ) {
    return "consumption_correction";
  }
  if (quantityKwh(row).startsWith('-')) return "consumption_correction";
  return "consumption";
}

function normalizedBillingRow(row: JsonRecord): JsonRecord {
  const energyDirection = normalizeEnergyDirection(row);
  const explicitDirection = text(row.direction)?.toLowerCase() ?? null;
  return {
    ...row,
    direction: energyDirection,
    quantity_kwh: quantityKwh(row),
    unit: "kWh",
    energy_direction_inference:
      energyDirection === "consumption_correction" &&
      ![
        "consumption_correction",
        "negative_consumption",
        "correction",
      ].includes(explicitDirection ?? "")
        ? "negative_quantity"
        : "explicit",
  };
}

function productionConfiguration(snapshot: JsonRecord): JsonRecord {
  return object(snapshot.production);
}

function readinessIssues(warnings: string[]) {
  return warnings.map((message) => ({
    code: "billing_underlay_blocker",
    message,
  }));
}

async function loadNormalizedValues(
  companyId: string,
  start: string,
  end: string,
  meteringPointId?: string | null,
  customerId?: string | null,
): Promise<JsonRecord[]> {
  // The requested scope is applied before qualification so an unqualified source
  // outside the scope cannot stop a scoped run (OPS-1711-81).
  const rows = await paginatedRows<JsonRecord>(async (from, to) => {
    let query = supabaseService
      .from("normalized_metering_values")
      .select("id,source_message_id")
      .eq("company_id", companyId)
      .eq("revision_status", "current")
      .eq("billing_status", "billable")
      .eq("billing_gate_status", "eligible")
      .not("supply_period_id", "is", null)
      .lt("period_start", end)
      .gt("period_end", start);
    if (meteringPointId) query = query.eq("metering_point_id", meteringPointId);
    if (customerId) query = query.eq("customer_id", customerId);
    const response = await query
      .order("period_start", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);
    return {
      data: (response.data ?? []) as JsonRecord[],
      error: response.error,
    };
  });
  // Keep values of one source together without changing the returned row order.
  const sourceOf = new Map(rows.map(row => [String(row.id), String(row.source_message_id ?? "")]));
  const qualified = await loadQualifiedBillingValues(companyId, rows.map(row => String(row.id)), sourceOf);
  // En nyare leverans med annan upplösning ersätter den äldre för samma register och tid.
  return newestDeliveries(rows.map(row => qualified.get(String(row.id))!), (ids) => readValueVersions(companyId, ids));
}

export async function loadSupplyPeriods(
  companyId: string,
  startDate: string,
  endDateInclusive: string,
  meteringPointId?: string | null,
): Promise<JsonRecord[]> {
  return paginatedRows<JsonRecord>(async (from, to) => {
    let query = supabaseService
      .from("customer_supply_periods")
      .select("*")
      .eq("company_id", companyId)
      .in("status", ["active", "confirmed_by_grid_owner", "ending", "ended"])
      .lte("start_date", endDateInclusive)
      .or(`end_date.is.null,end_date.gte.${startDate}`);
    if (meteringPointId) query = query.eq("metering_point_id", meteringPointId);
    const response = await query
      .order("start_date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);
    return {
      data: (response.data ?? []) as JsonRecord[],
      error: response.error,
    };
  });
}

async function loadContract(
  companyId: string,
  contractId: string | null,
): Promise<JsonRecord | null> {
  if (!contractId) return null;
  const response = await supabaseService
    .from("customer_contracts")
    .select("*")
    .eq("company_id", companyId)
    .eq("id", contractId)
    // A terminated contract still covers supply up to its end date (move-out
    // or switch away), so the final period is billed instead of reviewed.
    .in("status", ["active", "signed", "terminated"])
    .maybeSingle();
  if (response.error) throw response.error;
  return (response.data as JsonRecord | null) ?? null;
}

async function loadSnapshotTimeline(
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

type PriceTimeline = { from: string; until: string; snapshotIds: string[]; basisSha256?: string };

type EffectivePriceTimeline =
  | { kind: "legacy" }
  | { kind: "held" }
  | { kind: "ready"; basisSha256: string; windows: Array<PriceWindow & { snapshot: JsonRecord }> };

type EffectivePriceTimelineRpc = {
  rpc(name: "gridex_read_effective_contract_price_timeline_v1", args: {
    p_company_id: string; p_customer_id: string; p_contract_id: string; p_start: string; p_end: string;
  }): PromiseLike<{ data: unknown; error: unknown }>;
};

async function readEffectivePriceTimeline(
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

function isEnergyOnlySnapshot(snapshot: JsonRecord, verifiedTimeline: boolean) {
  const frozen = snapshotPayload(snapshot);
  // Monthly, invoice and event charges need period-wide rules before splitting.
  if (text(frozen.pricing_model) !== "fixed") return false;
  const bases = frozen.base_price_components_snapshot ?? frozen.base_price_components;
  const scalar = frozen.fixed_price_ore_per_kwh;
  const scalarOre = strictNumberOrNull(scalar);
  const canonicalSigner = verifiedTimeline && snapshot.source === "signature_prepare" &&
    snapshot.snapshot_quality === "canonical" &&
    snapshot.snapshot_schema_version === "gridex_contract_pricing_v7_signed_receipt";
  if (canonicalSigner) {
    // The signer can freeze the fixed rate in the base component alone.
    const rate = canonicalFixedBaseRate(snapshot.base_price_components_snapshot, frozen.price_area);
    if (rate === null || canonicalFixedBaseRate(bases, frozen.price_area) !== rate ||
        (scalar !== undefined && scalar !== null && scalarOre !== Number(`${retainedV1NumberDecimal(rate)}e2`))) return false;
  } else if (scalarOre === null) return false;
  if (bases !== undefined && bases !== null && (!Array.isArray(bases) || bases.some((item) =>
    text(object(item).source_type) !== "fixed"
  ))) return false;
  const components = frozen.price_components_snapshot ?? frozen.price_components;
  if (components === undefined || components === null) return true;
  // The verified addendum keeps the canonical no-charge component in both
  // frozen prices. Qualify its raw shape before any normalizer can coerce it.
  if (verifiedTimeline && isCanonicalZeroInvoiceFeeOnly(snapshot.price_components_snapshot) &&
      isCanonicalZeroInvoiceFeeOnly(components)) return true;
  return Array.isArray(components) && components.every((item) => {
    const component = normalizePriceComponent(object(item));
    if (!component || !["per_kwh", "ore_per_kwh", "discount_per_kwh"].includes(component.calculationType)) return false;
    const unit = normalizePricingUnitForComponent(component);
    return unit === "ore_per_kwh" || unit === "sek_per_kwh";
  });
}

function snapshotPayload(snapshot: JsonRecord | null): JsonRecord {
  if (!snapshot) return {};
  const snapshotJson = object(snapshot.snapshot_json);
  const schemaVersion =
    text(snapshot.snapshot_schema_version) ??
    text(snapshotJson.snapshot_schema) ??
    text(snapshotJson.schema_version);
  if (schemaVersion === "gridex_contract_pricing_v6_selection") {
    const contractType = text(snapshotJson.contract_type);
    if (
      (!text(snapshot.price_option_reference) &&
        !text(snapshotJson.price_option_reference)) ||
      (!text(snapshot.invoice_delivery_method) &&
        !text(snapshotJson.invoice_delivery_method)) ||
      (contractType === "fixed" &&
        !text(snapshot.area_price_reference) &&
        !text(snapshotJson.area_price_reference)) ||
      !Array.isArray(snapshot.base_price_components_snapshot) ||
      !Array.isArray(snapshot.price_components_snapshot) ||
      !normalizedPriceArea(snapshotJson.price_area)
    ) {
      throw new UnderlaySnapshotError(
        "Kundavtalets v6-prissnapshot saknar prisalternativ, områdesrad, faktureringssätt, låst prisområde eller exakta komponenter.",
      );
    }
  }
  return {
    ...snapshotJson,
    contract_price_snapshot_id: text(snapshot.id),
    pricing_model:
      text(snapshot.pricing_model) ??
      text(object(snapshot.snapshot_json).pricing_model),
    base_price_components: Array.isArray(
      snapshot.base_price_components_snapshot,
    )
      ? snapshot.base_price_components_snapshot
      : [],
    price_components: Array.isArray(snapshot.price_components_snapshot)
      ? snapshot.price_components_snapshot
      : [],
  };
}

export function estimatedItems(
  estimate: StoredEstimate,
  base: JsonRecord,
): JsonRecord[] {
  // En uppskattad timme på 0 kWh sparas i uppskattningen men blir ingen rad på underlaget.
  return estimate.intervals
    .filter((interval) => interval.quantity_kwh > 0)
    .map((interval) => ({
      ...base,
      source_normalized_metering_value_id: null,
      source_table: "consumption_estimate",
      period_start: interval.period_start,
      period_end: interval.period_end,
      quantity: interval.quantity_kwh,
      quantity_kwh: interval.quantity_kwh,
      quality_code: "estimated",
      resolution: null,
      status: "ready_for_pricing",
      warnings: [],
      metadata: {
        estimated: true,
        consumption_estimate_id: estimate.id,
        estimate_method: estimate.method,
        estimate_source: estimate.source,
        reference_start: estimate.referenceStart,
        reference_end: estimate.referenceEnd,
      },
    }));
}

export function estimatePayload(estimate: StoredEstimate, actualKwh: number | string) {
  return {
    id: estimate.id,
    method: estimate.method,
    source: estimate.source,
    annual_kwh: estimate.annualKwh,
    season_factor: estimate.seasonFactor,
    settings_revision: estimate.settingsRevision,
    reference_start: estimate.referenceStart,
    reference_end: estimate.referenceEnd,
    estimated_kwh: estimate.estimatedKwh,
    actual_kwh: actualKwh,
    estimated_interval_count: estimate.intervals.length,
    preliminary: true,
  };
}

const ESTIMATE_SOURCE_SYSTEMS = ["consumption_estimate", "normalized_metering_values+consumption_estimate"];

function isFinalPeriodLock(status: unknown): boolean {
  return ["locked", "exported", "closed"].includes(String(status ?? "").toLowerCase());
}

// Only a row-local exception in the automatic worker may become a review.
// Database constraints, authority, a lost lease and inconsistent write
// receipts remain fatal. A manual operation retains its atomic semantics.
function canReviewRow(error: unknown): boolean {
  return error instanceof Error && !object(error).code && !isSharedBillingFailure(error) &&
    error.message !== "billing_underlay_batch_result_count_mismatch";
}

/** An underlay is stored by Swedish calendar date. The database refuses a part within one day. */
const withinOneSwedishDay = (part: { start: string; end: string }) =>
  stockholmDateForInstant(part.start) === stockholmDateForInstant(part.end);

/** A locked estimate can be reviewed after final values arrive. The financial
 * correction owner must bind the original invoice before either leg is made. */
async function reviewLockedEstimateReconciliations(input: {
  companyId: string;
  year: number;
  month: number;
  customerScope: string | null;
  meteringPointScope: string | null;
  automation?: { actor: string | null };
}): Promise<UnderlayResult[]> {
  const reviews: UnderlayResult[] = [];
  const candidates = await readReconciliationPages((afterId) => {
    let query = supabaseService
      .from("billing_underlays")
      .select("id,underlay_year,underlay_month,payload,customer_id,metering_point_id,supply_period_id,contract_id")
      .eq("company_id", input.companyId)
      .eq("energy_direction", "consumption")
      .in("source_system", ESTIMATE_SOURCE_SYSTEMS)
      .or(`underlay_year.lt.${input.year},and(underlay_year.eq.${input.year},underlay_month.lt.${input.month})`)
      .order("id", { ascending: true })
      .limit(RECONCILIATION_PAGE_SIZE);
    if (input.customerScope) query = query.eq("customer_id", input.customerScope);
    if (input.meteringPointScope) query = query.eq("metering_point_id", input.meteringPointScope);
    return afterId ? query.gt("id", afterId) : query;
  });
  if (candidates.length === 0) return reviews;

  const byOriginal = new Map<string, JsonRecord[]>();
  for (let index = 0; index < candidates.length; index += RECONCILIATION_PAGE_SIZE) {
    const originalIds = candidates.slice(index, index + RECONCILIATION_PAGE_SIZE).map(({ id }) => id);
    const existing = await readReconciliationPages((afterId) => {
      const query = supabaseService
        .from("billing_underlays")
        .select("id,payload,source_system,customer_id,metering_point_id,supply_period_id,contract_id,underlay_year,underlay_month,energy_direction,settlement_type")
        .eq("company_id", input.companyId)
        .in("payload->>reconciliation_of", originalIds)
        .order("id", { ascending: true })
        .limit(RECONCILIATION_PAGE_SIZE);
      return afterId ? query.gt("id", afterId) : query;
    });
    for (const row of existing) {
      const originalId = text(object(row.payload).reconciliation_of);
      if (!originalId) continue;
      const prior = byOriginal.get(originalId);
      if (prior) prior.push(row);
      else byOriginal.set(originalId, [row]);
    }
  }

  const lockByMonth = new Map<string, boolean>();
  const reviewOriginal = async (original: JsonRecord) => {
    const originalId = String(original.id);
    const payload = object(original.payload);
    const periodStart = text(payload.billing_period_start_instant);
    const periodEnd = text(payload.billing_period_end_instant);
    const exactStart = periodStart ? instantMicros(periodStart) : null;
    const exactEnd = periodEnd ? instantMicros(periodEnd) : null;
    const prior = byOriginal.get(originalId) ?? [];
    const credit = prior.find((row) => object(row.payload).reconciliation_role === "credit_preliminary" &&
      row.energy_direction === "consumption_correction" && row.settlement_type === "credit_invoice");
    const charge = prior.find((row) => object(row.payload).reconciliation_role === "charge_final" &&
      row.energy_direction === "consumption" && row.settlement_type === "invoice");
    if (prior.length === 2 && credit && charge &&
      credit.underlay_year === charge.underlay_year && credit.underlay_month === charge.underlay_month &&
      exactStart !== null && exactEnd !== null && exactEnd > exactStart &&
      prior.every((row) => {
        const priorPayload = object(row.payload);
        return row.source_system === "consumption_estimate_reconciliation" &&
          row.customer_id === original.customer_id && row.metering_point_id === original.metering_point_id &&
          row.supply_period_id === original.supply_period_id && row.contract_id === original.contract_id &&
          instantMicros(text(priorPayload.billing_period_start_instant) ?? "") === exactStart &&
          instantMicros(text(priorPayload.billing_period_end_instant) ?? "") === exactEnd;
      })) return;
    const originalMonth = `${original.underlay_year}-${String(original.underlay_month).padStart(2, "0")}`;
    if (!lockByMonth.has(originalMonth)) {
      const lock = await getBillingPeriodLock({ companyId: input.companyId, billingMonth: originalMonth });
      lockByMonth.set(originalMonth, isFinalPeriodLock(lock?.status));
    }
    // An open month is simply regenerated with the final values instead.
    if (!lockByMonth.get(originalMonth)) return;
    if (prior.length > 0) {
      reviews.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
        sourceRows: 0,
        warnings: [`reconciliation_pair_incomplete: Den sparade avstämningen för underlag ${originalId} behöver granskas som kredit och omdebitering.`] });
      return;
    }

    const meteringPointId = text(original.metering_point_id);
    if (!periodStart || !periodEnd || !meteringPointId) return;

    const observedRows = (await loadNormalizedValues(input.companyId, periodStart, periodEnd, meteringPointId))
      .filter((row) => text(row.metering_point_id) === meteringPointId)
      .filter((row) => normalizeEnergyDirection(row) === "consumption");
    if (observedRows.length === 0) return;
    const customerId = text(original.customer_id);
    const supplyPeriodId = text(original.supply_period_id);
    const finalRows = observedRows
      .filter((row) => customerId !== null && supplyPeriodId !== null &&
        text(row.company_id) === input.companyId &&
        text(row.customer_id) === customerId && text(row.supply_period_id) === supplyPeriodId)
      .map((row) => clipMeteringRowToSegment(row, periodStart, periodEnd))
      .filter((row): row is JsonRecord => Boolean(row))
      .map(normalizedBillingRow);
    const issues: string[] = [];
    if (finalRows.length === 0) {
      issues.push("reconciliation_scope_mismatch: Slutvärdena behöver styrkas för originalets kund och leveransperiod.");
    } else if (finalRows.some((row) => object(row.metadata).partial_source_interval === true)) {
      issues.push("source_interval_requires_finer_data: Slutvärdena behöver styrka exakt samma period som det låsta originalet.");
    } else {
      issues.push(...validateIntervalCoverage(finalRows, periodStart, periodEnd).warnings);
      if (finalRows.some((row) => {
        const basis = object(row.billing_source_basis);
        return basis.qualified !== true || basis.qualityEstablished !== true || basis.quality !== null;
      })) {
        issues.push("reconciliation_quality_not_final: Slutvärdenas kvalitet behöver styrkas.");
      }
    }
    if (issues.length > 0) {
      reviews.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
        sourceRows: observedRows.length, warnings: issues });
      return;
    }

    const itemsResult = await supabaseService
      .from("billing_underlay_items")
      .select("source_normalized_metering_value_id")
      .eq("company_id", input.companyId)
      .eq("billing_underlay_id", originalId)
      .order("source_normalized_metering_value_id", { ascending: true, nullsFirst: true })
      .limit(1);
    if (itemsResult.error) throw itemsResult.error;
    const missingSource = !itemsResult.data?.[0]?.source_normalized_metering_value_id;
    // Positive metering provenance is evidence of actual consumption, not a
    // financial reversal authority. Wait for the original invoice's owner.
    reviews.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
      sourceRows: finalRows.length,
      warnings: [missingSource
        ? `reconciliation_credit_origin_unavailable: Det låsta originalets kreditkälla behöver styrkas före kreditering och omdebitering av underlag ${originalId}.`
        : `reconciliation_credit_issued_basis_required: Bind den utfärdade fakturan och dess frysta rader före kreditering och omdebitering av underlag ${originalId}.`] });
  };
  for (const original of candidates) {
    // Ett underlag med en sparad uppskattning rättas på nästa faktura i saveEstimateCorrections.
    if (text(object(object(original.payload).estimate).id)) continue;
    try {
      await reviewOriginal(original);
    } catch (error) {
      const customerId = text(original.customer_id);
      if (!input.automation || !customerId || !canReviewRow(error)) throw error;
      const description = `Kontrollera kredit och omdebitering för underlag ${String(original.id)}. Avstämningen kunde inte slutföras.`;
      await leaveBillingReview(input.companyId, { customerId, meteringPointId: text(original.metering_point_id) },
        description, input.automation.actor);
      reviews.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
        sourceRows: 0, warnings: [description] });
    }
  }
  return reviews;
}

type GenerateUnderlaysInput = {
  companyId: string;
  billingMonth: string;
  createdBy?: string | null;
  customerId?: string | null;
  meteringPointId?: string | null;
  automationRun?: { id: string; lockToken: string };
  separateProductionPeriodIds?: readonly string[];
  intentKey?: string;
};

type GeneratedUnderlays = Awaited<ReturnType<typeof storeUnderlayGenerationReceipt>> & {
  priceTimelineReviewContractIds?: readonly string[];
  priceTimelineReviewOwners?: Readonly<Record<string, string | null>>;
  unsavedPriceReviewContractIds?: readonly string[];
  lockedEstimateReconciliationReviewCount?: number;
  failedCustomerIds?: readonly string[];
  /** Mätpunkter som databasen nekade i den här körningen, och varför. Övriga är sparade. */
  heldPoints?: readonly HeldUnderlayPoint[];
};

export async function generateBillingUnderlaysForMonth(input: GenerateUnderlaysInput): Promise<GeneratedUnderlays> {
  if (input.automationRun) {
    return withBillingLease({ companyId: input.companyId, periodMonth: input.billingMonth,
      runId: input.automationRun.id, lockToken: input.automationRun.lockToken }, () => generateWithRetry(input));
  }
  return generateWithRetry(input);
}

async function generateWithRetry(input: GenerateUnderlaysInput): Promise<GeneratedUnderlays> {
  try {
    return await generateBillingUnderlaysOnce(input);
  } catch (error) {
    if (!isPriceTimelineConflict(object(error))) throw error;
    return generateBillingUnderlaysOnce(input, true);
  }
}

async function generateBillingUnderlaysOnce(
  input: GenerateUnderlaysInput,
  isolateTimelineConflicts = false,
) {
  if (input.intentKey && (!input.createdBy || input.automationRun)) {
    throw new Error("billing_underlay_intent_scope_invalid");
  }
  await assertPlatformSchemaReady();
  await assertBillingPeriodOpen({
    companyId: input.companyId,
    billingMonth: input.billingMonth,
  });
  const customerScope =
    input.customerId === undefined || input.customerId === null
      ? null
      : text(input.customerId);
  const meteringPointScope =
    input.meteringPointId === undefined || input.meteringPointId === null
      ? null
      : text(input.meteringPointId);
  if (
    input.customerId !== undefined &&
    input.customerId !== null &&
    !customerScope
  ) {
    throw new Error("Billing-underlag fick ett tomt customerId-scope.");
  }
  if (
    input.meteringPointId !== undefined &&
    input.meteringPointId !== null &&
    !meteringPointScope
  ) {
    throw new Error("Billing-underlag fick ett tomt meteringPointId-scope.");
  }

  const bounds = stockholmMonthBounds(input.billingMonth);
  const normalTime = edielNormalTimeMonth(input.billingMonth);
  const estimationEnabled = await companyEstimatesMissingConsumption(input.companyId);
  const allPeriods = await loadSupplyPeriods(
    input.companyId,
    bounds.start.slice(0, 10),
    addDays(bounds.endDateExclusive, -1),
    meteringPointScope,
  );
  // Only periods with a saved production statement (including holds)
  // leave the ordinary billing path. Never suppress a consumption value.
  const separate = new Set(input.automationRun ? input.separateProductionPeriodIds : []);
  const periods = allPeriods.filter(
    (row) =>
      !separate.has(String(row.id)) &&
      (!customerScope || text(row.customer_id) === customerScope) &&
      (!meteringPointScope || text(row.metering_point_id) === meteringPointScope),
  );
  const frames = await loadBillingMonthFrames(input.companyId, input.billingMonth, periods);
  const hasReceivedPeriods = frames.received.size > 0;
  // The hour between the two midnights belongs to a supply's last month when
  // the supply ends in it. Read it there, and don't report it as unknown later.
  const valueFrames = new Map(periods.filter((period) => frames.received.has(String(period.id))).map((period) => {
    const frame = frames.frameOf(period);
    const own = segmentBounds(period, bounds.start, bounds.end, frame);
    const billed = Date.parse(own.end) > Date.parse(own.start);
    return [String(period.id), {
      start: !billed && Date.parse(frame.start) < Date.parse(normalTime.start) ? normalTime.start : frame.start,
      end: billed && Date.parse(own.end) > Date.parse(frame.end) ? own.end : frame.end,
    }] as const;
  }));
  const allValues = await loadNormalizedValues(
    input.companyId,
    hasReceivedPeriods ? new Date(Math.min(Date.parse(bounds.start), Date.parse(normalTime.start))).toISOString() : bounds.start,
    hasReceivedPeriods ? new Date(Math.max(Date.parse(bounds.end), Date.parse(normalTime.end))).toISOString() : bounds.end,
    meteringPointScope,
    customerScope,
  );
  const values = allValues.filter((row) => {
    if (customerScope && text(row.customer_id) !== customerScope) return false;
    if (meteringPointScope && text(row.metering_point_id) !== meteringPointScope) return false;
    const periodId = String(row.supply_period_id);
    if (separate.has(periodId) && row.direction === "production") return false;
    const frame = valueFrames.get(periodId) ?? bounds;
    return Date.parse(String(row.period_start)) < Date.parse(frame.end) &&
      Date.parse(String(row.period_end)) > Date.parse(frame.start);
  });

  const periodsByMeter = new Map<string, JsonRecord[]>();
  for (const period of periods) {
    const meter = text(period.metering_point_id);
    if (!meter) continue;
    const own = periodsByMeter.get(meter);
    if (own) own.push(period);
    else periodsByMeter.set(meter, [period]);
  }

  const valuesByMeter = new Map<string, JsonRecord[]>();
  for (const row of values) {
    const meter = text(row.metering_point_id);
    if (!meter) throw new Error("Normaliserat mätvärde saknar mätpunkts-ID.");
    const own = valuesByMeter.get(meter);
    if (own) own.push(row);
    else valuesByMeter.set(meter, [row]);
  }

  const results: UnderlayResult[] = [];
  // Flera prisdelar kräver särskild hantering även när varje enskild del är giltig.
  // Vid motstridiga kunduppgifter får interna utkast aldrig gissa vem stoppet gäller.
  const priceTimelineReviewContracts = new Map<string, string | null>();
  const unsavedPriceReviews = new Set<string>();
  const reviewPrice = (id: string, customer: string | null) => {
    const previous = priceTimelineReviewContracts.get(id);
    priceTimelineReviewContracts.set(id, previous === undefined || previous === customer ? customer : null);
  };
  const heldPoints: HeldUnderlayPoint[] = [];
  const pendingStores: Array<{
    underlay: JsonRecord;
    items: JsonRecord[];
    result: Omit<UnderlayResult, "underlayId">;
    e66SourceMode?: "single" | "mixed";
  }> = [];
  const coveredValueIds = new Set<string>();

  const snapshotReviews: UnderlayGenerationRow[] = [];
  const failedCustomers = new Set<string>();
  // Ett stopp gäller också kundens andra prisdelar och äldre underlag som fortfarande är validerade.
  const stopCustomer = (customerId: string | null) => {
    if (!input.automationRun || !customerId) return {};
    failedCustomers.add(customerId);
    return { stoppedCustomerId: customerId };
  };
  const failedPeriods = new Set<string>();
  const reviewFailure = async (row: JsonRecord, error: unknown, stage: "prepare" | "store" = "prepare") => {
    const customerId = text(row.customer_id);
    const meteringPointId = text(row.metering_point_id);
    const periodId = text(row.supply_period_id) ?? text(row.id);
    if (!customerId || !meteringPointId || !periodId) throw error;
    // The manual receipt covers the whole point. Only a local price check can
    // hold one supply while the other is stored.
    const manualSnapshot = stage === "prepare" && input.intentKey && !customerScope && meteringPointId === meteringPointScope &&
      error instanceof UnderlaySnapshotError;
    if (stage === "store") {
      const ownSupply = periodsByMeter.get(meteringPointId)?.some(period =>
        period.company_id === input.companyId && period.customer_id === customerId && period.id === periodId);
      if (!input.automationRun || !ownSupply || !isUnderlayDataRefusal(error) || isSharedBillingFailure(error))
        throw underlayWriteError(error);
    } else if (!manualSnapshot && (!input.automationRun || !canReviewRow(error))) throw error;
    if (failedPeriods.has(periodId)) return;
    failedPeriods.add(periodId);
    const source = (valuesByMeter.get(meteringPointId) ?? []).filter(value =>
      value.supply_period_id === periodId && value.customer_id === customerId);
    for (const value of source) coveredValueIds.add(String(value.id));
    if (manualSnapshot) {
      const message = `Kontrollera avtalets låsta prisuppgifter för leveransperiod ${periodId}. Inget underlag har skapats för den perioden.`;
      snapshotReviews.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
        sourceRows: source.length, warnings: [message], heldPoint: { meteringPointId, message } });
      return;
    }
    const description = `Fakturaunderlaget för ${input.billingMonth} kunde inte bekräftas. Kontrollera leveransperiod ${periodId} innan nytt försök.`;
    await leaveBillingReview(input.companyId, { customerId, meteringPointId }, description, input.createdBy);
    results.push({ ...stopCustomer(customerId), underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
      sourceRows: source.length, warnings: [description] });
  };

  for (const [meteringPointId, meterPeriods] of periodsByMeter) {
    const overlappingPeriods = meterPeriods
      .map((period) => ({
        period,
        ...segmentBounds(period, bounds.start, bounds.end, frames.frameOf(period)),
      }))
      .filter((entry) => {
        const start = instantMicros(entry.start);
        const end = instantMicros(entry.end);
        return start !== null && end !== null && end > start;
      })
      .sort(
        (a, b) =>
          Date.parse(a.start) - Date.parse(b.start) ||
          String(a.period.id).localeCompare(String(b.period.id)),
      );

    const hasSupplyConflict = overlappingPeriods.some((entry, index) => {
      if (index === 0) return false;
      const start = instantMicros(entry.start);
      const previousEnd = instantMicros(overlappingPeriods[index - 1].end);
      return start !== null && previousEnd !== null && start < previousEnd;
    });
    if (hasSupplyConflict) {
      results.push({
        underlayId: null,
        status: "needs_review",
        sourceTable: "normalized_metering_values",
        sourceRows: (valuesByMeter.get(meteringPointId) ?? []).length,
        warnings: [
          `Överlappande leveransperioder finns för mätpunkt ${meteringPointId}.`,
        ],
      });
      continue;
    }

    const pricedPeriods: Array<PriceWindow & {
      period: JsonRecord;
      contract: JsonRecord | null;
      priceTimeline: PriceTimeline | null;
    }> = [];
    const plan = async (entry: (typeof overlappingPeriods)[number]) => {
      if (plannedMarketWindow(entry.period) && instantMicros(entry.end)! > BigInt(Date.now()) * BigInt(1000)) {
        const pending = (valuesByMeter.get(meteringPointId) ?? []).filter(row =>
          text(row.supply_period_id) === text(entry.period.id) && clipMeteringRowToSegment(row, entry.start, entry.end));
        for (const row of pending) coveredValueIds.add(String(row.id));
        results.push({
          underlayId: null, status: 'needs_review', sourceTable: 'normalized_metering_values',
          sourceRows: pending.length,
          warnings: ['Vänta tills leveransens sista marknadsdygn är slut.'],
        });
        return;
      }
      if (entry.missingMarketEnd) {
        results.push({
          underlayId: null,
          status: "needs_review",
          sourceTable: "normalized_metering_values",
          sourceRows: (valuesByMeter.get(meteringPointId) ?? []).length,
          warnings: ["qualified_supply_end_required: Leverans med aviserat eller verkställt avslut saknar verifierad marknadsgräns."],
        });
        return;
      }

      const period = entry.period;
      const customerId = text(period.customer_id);
      if (withinOneSwedishDay(entry)) {
        const rest = (valuesByMeter.get(meteringPointId) ?? []).filter(row =>
          text(row.supply_period_id) === text(period.id) && clipMeteringRowToSegment(row, entry.start, entry.end));
        for (const row of rest) coveredValueIds.add(String(row.id));
        const message = `Leveransens sista timme hör till ${input.billingMonth} men är kortare än ett dygn och kan inte faktureras automatiskt. Granska leveransperiod ${period.id}.`;
        if (customerId) await leaveBillingReview(input.companyId, { customerId, meteringPointId }, message, input.createdBy);
        results.push({ ...stopCustomer(customerId), underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
          sourceRows: rest.length, warnings: [message] });
        return;
      }
      const contractId = text(period.contract_id);
      const contract = await loadContract(input.companyId, contractId);
      const authority = contractId && customerId
        ? await readEffectivePriceTimeline(input.companyId, customerId, contractId, entry)
        : { kind: "legacy" } as const;
      let windows: PriceWindow[] | null = null;
      let priceTimeline: PriceTimeline | null = null;
      let authorityHeld = authority.kind === "held";
      if (authority.kind === "legacy") {
        const { snapshots, controlledRevision } = await loadSnapshotTimeline(
          input.companyId, contractId, entry.start, entry.end, contract, customerId,
        );
        // A later raw row might appear between the authority read and this
        // legacy query. Only the effective native receipt may apply it.
        authorityHeld = snapshots.some(({ source }) => source === SIGNED_PRICE_ADDENDUM_SOURCE);
        if (!authorityHeld) windows = planPriceWindows(entry, snapshots);
        if (!authorityHeld && !controlledRevision && snapshots.length) {
          priceTimeline = { from: entry.start, until: entry.end, snapshotIds: snapshots.map((snapshot) => String(snapshot.id)) };
        }
      } else if (authority.kind === "ready") {
        windows = authority.windows;
        priceTimeline = {
          from: entry.start, until: entry.end, snapshotIds: authority.windows.map(({ snapshot }) => String(snapshot.id)),
          basisSha256: authority.basisSha256,
        };
      }
      if (windows?.length === 1) {
        pricedPeriods.push({ ...windows[0], period, contract, priceTimeline });
        return;
      }
      if (contractId) reviewPrice(contractId, customerId);
      const scopedValues = (valuesByMeter.get(meteringPointId) ?? [])
        .filter((row) => text(row.supply_period_id) === text(period.id))
        .filter((row) => clipMeteringRowToSegment(row, entry.start, entry.end) !== null);
      let blocker: string | null = null;
      if (authorityHeld) {
        blocker = "billing_price_timeline_authority_required: Prisperiodens signerade underlag behöver granskas.";
      } else if (windows === null) {
        blocker = "billing_price_snapshot_segment_incomplete: Prisversionerna överlappar eller täcker inte hela fakturaperioden.";
      } else if (windows.length > 1) {
        const verifiedTimeline = authority.kind === "ready";
        if (windows.some(({ snapshot }) => !snapshot || !isEnergyOnlySnapshot(snapshot, verifiedTimeline)) ||
            text(contract?.energy_direction) !== "consumption") {
          blocker = "billing_price_version_period_charges_require_review: Prisbytet behöver granskas innan periodavgifter eller annan avräkning beräknas.";
        } else if (windows.some(withinOneSwedishDay)) {
          blocker = "billing_price_version_period_within_day: Prisbytet ligger så nära månadens gräns att en del är kortare än ett dygn. Det behöver granskas.";
        } else if (scopedValues.length === 0 ||
            scopedValues.some((row) => normalizeEnergyDirection(row) !== "consumption") ||
            windows.some((window) => {
              const clipped = scopedValues.map((row) => clipMeteringRowToSegment(row, window.start, window.end))
                .filter((row): row is JsonRecord => row !== null);
              return clipped.some((row) => object(row.metadata).partial_source_interval === true) ||
                validateIntervalCoverage(clipped, window.start, window.end).warnings.length > 0;
            })) {
          blocker = "billing_price_version_source_period_incomplete: Prisbytet behöver hela, verifierbara mätintervall på båda sidor om giltighetsdagen.";
        }
      }
      if (blocker) {
        if (contractId) unsavedPriceReviews.add(contractId);
        for (const row of scopedValues) coveredValueIds.add(String(row.id));
        results.push({ ...stopCustomer(customerId), underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
          sourceRows: scopedValues.length, warnings: [blocker] });
        return;
      }
      for (const window of windows ?? []) pricedPeriods.push({ ...window, period, contract, priceTimeline });
    };
    for (const entry of overlappingPeriods) {
      try { await plan(entry); }
      catch (error) { await reviewFailure(entry.period, error); }
    }

    const estimateSegment = async (segment: {
      customerId: string; contractId: string; contract: JsonRecord; snapshotJson: JsonRecord; period: JsonRecord;
      entry: PriceWindow; windows: Array<{ start: number; end: number }>;
    }) => {
      const outcome = await prepareConsumptionEstimate({
      companyId: input.companyId, actorUserId: input.createdBy ?? null, billingMonth: input.billingMonth,
      customerId: segment.customerId, meteringPointId, supplyPeriodId: String(segment.period.id), contractId: segment.contractId,
      periodStart: segment.entry.start, periodEnd: segment.entry.end, windows: segment.windows,
      stepMs: estimateStepMs(segment.contract, segment.snapshotJson),
      });
      if (outcome.kind === "wait" && outcome.review && input.createdBy) {
        await leaveBillingReview(input.companyId, { customerId: segment.customerId, meteringPointId }, outcome.message, input.createdBy);
      }
      return outcome;
    };
    const prepare = async (entry: (typeof pricedPeriods)[number]) => {
      const { period, contract, snapshot, priceTimeline } = entry;
      const customerId = text(period.customer_id);
      const contractId = text(period.contract_id);
      const snapshotJson = snapshotPayload(snapshot);
      const contractAreaContext = resolveBillingUnderlayPriceArea({
        snapshot: snapshotJson,
        contract,
      });
      const production = productionConfiguration(snapshotJson);
      const contractDirection =
        text(contract?.energy_direction) ??
        text(snapshotJson.energy_direction) ??
        text(period.energy_direction) ??
        (production.enabled === true ? "production" : null);
      const canonicalContractDirection: "consumption" | "production" | null =
        contractDirection === "consumption" || contractDirection === "production"
          ? contractDirection
          : null;

      const clippedRows = (valuesByMeter.get(meteringPointId) ?? [])
        .map((row) => clipMeteringRowToSegment(row, entry.start, entry.end))
        .filter((row): row is JsonRecord => Boolean(row));
      if (canonicalContractDirection === "production" && clippedRows.length === 0) {
        results.push({
          underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values", sourceRows: clippedRows.length,
          warnings: ["production_settled_separately: Kör månadens beräkning av produktionsersättning separat."],
        });
        return;
      }
      let prepared: EstimateOutcome | null = null;
      if (clippedRows.length === 0) {
        if (!canonicalContractDirection) {
          results.push({
            underlayId: null,
            status: "needs_review",
            sourceTable: "normalized_metering_values",
            sourceRows: 0,
            warnings: [
              "energy_direction_missing: Kundavtalet saknar explicit consumption/production-riktning.",
              "missing_meter_values: Mätvärden saknas i fakturasegmentet.",
            ],
          });
          return;
        }
        const estimationWindows = [{ start: Date.parse(entry.start), end: Date.parse(entry.end) }];
        const estimable =
          estimationEnabled &&
          canonicalContractDirection === "consumption" &&
          contract &&
          snapshot &&
          customerId &&
          contractId &&
          contractAreaContext.priceArea &&
          contractCoversSegment(contract, entry.start, entry.end);
        prepared = estimable
          ? await estimateSegment({ customerId, contractId, contract, snapshotJson, period, entry, windows: estimationWindows })
          : null;
        if (prepared?.kind === "wait" && !prepared.unknown) {
          results.push({
            ...stopCustomer(customerId),
            heldPoint: { meteringPointId, energyDirection: "consumption", reason: "not_ready", underlayId: null, message: prepared.message },
            underlayId: null,
            status: "needs_review",
            sourceTable: "normalized_metering_values",
            sourceRows: 0,
            warnings: [prepared.message, "missing_meter_values: Mätvärden saknas i fakturasegmentet."],
          });
          return;
        }
        if (prepared?.kind !== "ready") {
        const blockerMessages = [
          "missing_meter_values: Mätvärden saknas i fakturasegmentet.",
          ...(prepared ? [prepared.message] : []),
        ];
        // Nothing to estimate from (no history, no intake annual consumption):
        // ask the grid owner for the customer's history so the next run can.
        if (
          estimationEnabled &&
          canonicalContractDirection === "consumption" &&
          contract &&
          customerId
        ) {
          if (input.intentKey) {
            results.push(historyNeedResult({ customerId, meteringPointId, supplyPeriodId: text(period.id), start: entry.start, end: entry.end }, 0));
            return;
          }
          try {
            const historyOutcome = await ensureHistoricalMeteringRequest({
              companyId: input.companyId,
              customerId,
              siteId: text(period.customer_site_id) ?? text(period.site_id),
              meteringPointId,
              actorUserId: input.createdBy ?? null,
              estimationWindows,
            });
            blockerMessages.push(
              historyOutcome === "work_in_progress"
                ? "history_request_pending: En annan körning förbereder historikärendet."
                : "history_request_pending: Historik saknas. Historikbehovet behöver handläggas.",
            );
          } catch {
            blockerMessages.push(
              "history_request_failed: Historikbegäran kunde inte skapas. Kontrollera ärendet innan du försöker igen.",
            );
          }
        }
        const issues = readinessIssues(blockerMessages);
        pendingStores.push({
          underlay: {
            customer_id: customerId,
            site_id: text(period.customer_site_id) ?? text(period.site_id),
            customer_site_id:
              text(period.customer_site_id) ?? text(period.site_id),
            metering_point_id: meteringPointId,
            supply_period_id: text(period.id),
            contract_id: contractId,
            customer_contract_id: contractId,
            pricing_snapshot_id: text(snapshot?.id),
            contract_price_snapshot_id: text(snapshot?.id),
            price_plan_id:
              text(contract?.price_plan_id) ?? text(snapshot?.price_plan_id),
            price_plan_version_id: text(snapshot?.price_plan_version_id),
            price_book_id: text(snapshot?.price_book_id),
            price_area: contractAreaContext.priceArea,
            energy_direction: canonicalContractDirection,
            settlement_type:
              canonicalContractDirection === "production"
                ? text(production.settlement_mode) === "self_billing"
                  ? "self_billing"
                  : "credit_invoice"
                : "invoice",
            underlay_month: bounds.month,
            underlay_year: bounds.year,
            billing_period_start: entry.start,
            billing_period_end: entry.end,
            status: "pending",
            readiness_status: "blocked",
            readiness_issues: issues,
            billing_block_reason: "missing_meter_values",
            total_kwh: 0,
            currency: "SEK",
            source_system: "normalized_metering_values",
            source_meter_value_count: 0,
            missing_values_count: 1,
            payload: {
              billing_month: input.billingMonth,
              source_row_ids: [],
              supply_period_id: text(period.id),
              generated_from: "normalized_metering_values",
              blocker_code: "missing_meter_values",
              energy_direction: canonicalContractDirection,
              settlement_type:
                canonicalContractDirection === "production"
                  ? text(production.settlement_mode) === "self_billing"
                    ? "self_billing"
                    : "credit_invoice"
                  : "invoice",
              timezone: "Europe/Stockholm",
            },
            pricing_snapshot: snapshotJson,
            received_at: new Date().toISOString(),
            validated_at: null,
          },
          items: [],
          result: {
            status: "needs_review",
            sourceTable: "normalized_metering_values",
            sourceRows: 0,
            warnings: blockerMessages,
          },
        });
        return;
        }
      }
      clippedRows.forEach((row) => coveredValueIds.add(String(row.id)));

      // Review the signed daily total before separating the economic directions.
      // Metering acceptance, acknowledgements and other points are independent.
      let amountReview: JsonRecord | null = null;
      if (canonicalContractDirection === 'consumption' && production.enabled !== true &&
          clippedRows.some(row => row.direction === 'consumption' &&
            object(row.billing_source_message).message_code === 'E66' &&
            [900000, 3600000].includes(Date.parse(String(row.period_end)) - Date.parse(String(row.period_start))))) {
        const { data, error } = await supabaseService.rpc('gridex_review_consumption_days_v1', {
          p_company: input.companyId, p_period: period.id, p_from: entry.start, p_until: entry.end,
        });
        if (error || !data || object(data).held === true) {
          results.push({
            underlayId: null, status: 'needs_review', sourceTable: 'normalized_metering_values', sourceRows: clippedRows.length,
            warnings: [error || !data ? 'Förbrukningen kunde inte kontrolleras. Försök igen.' :
              'Kontrollera förbrukningen för mätpunkten under Fakturaunderlag.'],
          });
          return;
        }
        amountReview = object(data);
      }

      const rowsByDirection = new Map<EnergyDirection, JsonRecord[]>();
      for (const clippedRow of clippedRows) {
        const normalizedRow = normalizedBillingRow(clippedRow);
        const energyDirection = normalizeEnergyDirection(normalizedRow);
        rowsByDirection.set(energyDirection, [
          ...(rowsByDirection.get(energyDirection) ?? []),
          normalizedRow,
        ]);
      }
      if (prepared?.kind === "ready") rowsByDirection.set("consumption", []);

      for (const [energyDirection, segmentRows] of rowsByDirection) {
        const warnings: string[] = [];
        if (!customerId) warnings.push("Leveransperioden saknar kund.");
        if (!contract) {
          warnings.push(
            "Leveransperioden saknar ett aktivt eller signerat avtal.",
          );
        }
        if (contract && text(contract.customer_id) !== customerId) {
          warnings.push("Avtalet tillhör inte leveransperiodens kund.");
        }
        if (!contractCoversSegment(contract, entry.start, entry.end, Boolean(plannedMarketWindow(period)))) {
          warnings.push(
            "Avtalets giltighet täcker inte hela fakturasegmentet.",
          );
        }
        const bindingReview = fixedPriceBindingEndedReview(contract, snapshot, entry.end);
        if (bindingReview) warnings.push(bindingReview);
        if (contract && !snapshot) {
          warnings.push(
            "Prissnapshot saknas för avtalet och fakturasegmentet.",
          );
        }

        if (energyDirection === "production") {
          const compensationOre = strictNumberOrNull(
            production.compensation_ore_per_kwh,
          );
          const compensationSek =
            strictNumberOrNull(production.compensation_sek_per_kwh) ??
            (compensationOre === null ? null : compensationOre / 100);
          if (production.enabled !== true) {
            warnings.push(
              "Avtalets låsta prissnapshot saknar aktiverad produktionsavräkning.",
            );
          }
          if (compensationSek === null || compensationSek < 0) {
            warnings.push(
              "Avtalets låsta prissnapshot saknar giltig ersättning för producerad el.",
            );
          }
          if (
            !["credit_invoice", "self_billing"].includes(
              text(production.settlement_mode) ?? "credit_invoice",
            )
          ) {
            warnings.push(
              "Produktionsavräkningen har ett ogiltigt avräkningssätt.",
            );
          }
        }

        if (input.createdBy && plannedMarketWindow(period) && contract?.termination_reason === 'move_out'
          && energyDirection === 'consumption') {
          await refreshPlannedCloseEvidence(input.companyId, input.createdBy, period, segmentRows);
        }
        for (const row of segmentRows) {
          if (text(row.supply_period_id) !== text(period.id)) {
            warnings.push(
              `Mätvärde ${text(row.id) ?? "utan id"} har annan eller saknad leveransperiod än fakturasegmentet.`,
            );
          }
          const gate = evaluateBillingGate({
            normalizedValue: row,
            supplyPeriod: period,
            supplyPeriodCandidateCount: 1,
            contract,
            contractCandidateCount: contract ? 1 : 0,
            sourceMessage: row.billing_source_message as JsonRecord | null,
            allowEstimatedValues: false,
          });
          if (object(row.metadata).partial_source_interval) warnings.push('source_interval_requires_finer_data: Källkvantiteten får inte fördelas proportionellt över ett delintervall.');
          if (!gate.eligible) {
            for (const gateReason of gate.reasons) {
              warnings.push(`${gateReason.code}: ${gateReason.message}`);
            }
          }
          if (text(object(row.billing_gate_snapshot).status) !== "eligible") {
            warnings.push(
              `Mätvärde ${text(row.id) ?? "utan id"} saknar en sparad eligible billing-gate-snapshot.`,
            );
          }
        }

        const registerSet = new Set(
          segmentRows.map(
            (row) =>
              `${text(row.register_code) ?? ""}|${text(row.product_code) ?? ""}`,
          ),
        );
        if (registerSet.size > 1) {
          warnings.push(
            "Flera register eller produktkoder förekommer i samma ekonomiska energiriktning.",
          );
        }

        warnings.push(...directionMismatchWarnings(canonicalContractDirection, energyDirection));

        if (energyDirection === "production") {
          results.push({
            underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values", sourceRows: segmentRows.length,
            warnings: [...warnings, "production_settled_separately: Kör månadens beräkning av produktionsersättning separat."],
          });
          continue;
        }
        const actualKwh = segmentRows.length === 0 ? "0" : sumUtiltsDecimals(segmentRows.map(absoluteQuantity));
        // A complete consumption period can still incur contracted fixed fees at 0 kWh.
        if (actualKwh === '0' && energyDirection !== "consumption") {
          warnings.push("Total energimängd är ogiltig eller noll.");
        }

        const coverage = validateIntervalCoverage(
          segmentRows,
          entry.start,
          entry.end,
        );
        // Bara det som saknas uppskattas. Riktiga mätvärden behålls rad för rad.
        const estimationWindows = coverage.missing > 0 && estimationEnabled && energyDirection === "consumption" && contract
          ? missingWindows(segmentRows, entry.start, entry.end) : [];
        const missingOnly = segmentRows.length === 0 || (coverage.missing > 0 && coverage.warnings.length === coverage.missing);
        if (
          !prepared &&
          missingOnly &&
          warnings.length === 0 &&
          estimationWindows.length > 0 &&
          contract &&
          snapshot &&
          customerId &&
          contractId
        ) {
          prepared = await estimateSegment({ customerId, contractId, contract, snapshotJson, period, entry, windows: estimationWindows });
        }
        if (energyDirection === "consumption" && prepared?.kind === "wait" && !prepared.unknown) {
          results.push({
            ...stopCustomer(customerId),
            heldPoint: { meteringPointId, energyDirection: "consumption", reason: "not_ready", underlayId: null, message: prepared.message },
            underlayId: null,
            status: "needs_review",
            sourceTable: "normalized_metering_values",
            sourceRows: segmentRows.length,
            warnings: [...coverage.warnings, prepared.message],
          });
          continue;
        }
        if (energyDirection === "consumption" && (prepared?.kind === "wait" || prepared?.kind === "annual_missing")) warnings.push(prepared.message);
        const gapEstimate = energyDirection === "consumption" && prepared?.kind === "ready" ? prepared.estimate : null;
        if (gapEstimate) {
          // G2-PRELFAKT-8M: uppskattningen är preliminär förbrukning; bevaka 8-månadersgränsen.
          const supplyPeriodId = text(period.id);
          const marketStart = text(period.market_start_at);
          const marketStartAt = marketStart && instantMicros(marketStart);
          const segmentStart = instantMicros(entry.start);
          const verifiedStart = !marketStart || (typeof marketStartAt === "bigint" && segmentStart !== null && segmentStart >= marketStartAt);
          const marketEnd = text(period.market_end_at);
          const marketEndAt = marketEnd && instantMicros(marketEnd);
          const segmentEnd = instantMicros(entry.end);
          const verifiedEnd = !marketEnd || (typeof marketEndAt === "bigint" && segmentEnd !== null && segmentEnd <= marketEndAt);
          const preliminary = customerId && contractId && supplyPeriodId && contract &&
            text(contract.id) === contractId && text(contract.customer_id) === customerId &&
            contractCoversSegment(contract, entry.start, entry.end) && verifiedStart && verifiedEnd &&
            segmentRows.every(row => text(row.customer_id) === customerId && text(row.supply_period_id) === supplyPeriodId)
            ? await trackPreliminaryBilling({
                companyId: input.companyId, customerId, meteringPointId, contractId, supplyPeriodId,
                periodStart: entry.start, periodEnd: entry.end,
              })
            : null;
          if (!preliminary) {
            warnings.push("preliminary_billing_watch_scope_missing: Kund, avtal och leveransperiod behöver styrkas för bevakningen.");
          }
          if (preliminary?.warning) warnings.push(preliminary.warning);
        }
        if (
          coverage.missing > 0 &&
          !gapEstimate &&
          estimationEnabled &&
          energyDirection === "consumption" &&
          contract &&
          customerId
        ) {
          if (input.intentKey) {
            results.push(historyNeedResult({ customerId, meteringPointId, supplyPeriodId: text(period.id), start: entry.start, end: entry.end }, segmentRows.length));
            continue;
          }
          try {
            const historyOutcome = await ensureHistoricalMeteringRequest({
              companyId: input.companyId,
              customerId,
              siteId: text(period.customer_site_id) ?? text(period.site_id),
              meteringPointId,
              actorUserId: input.createdBy ?? null,
              estimationWindows,
            });
            warnings.push(
              historyOutcome === "work_in_progress"
                ? "history_request_pending: En annan körning förbereder historikärendet."
                : "history_request_pending: Historik saknas för att uppskatta luckorna. Historikbehovet behöver handläggas.",
            );
          } catch {
            warnings.push("history_request_failed: Historikbegäran kunde inte skapas. Kontrollera ärendet innan du försöker igen.");
          }
        }
        if (!gapEstimate) warnings.push(...coverage.warnings);

        const first: JsonRecord | undefined = segmentRows[0];
        const siteId = text(first?.site_id) ?? text(first?.customer_site_id) ?? text(period.customer_site_id) ?? text(period.site_id);
        const customerSiteId = text(first?.customer_site_id) ?? siteId;
        const areaContext = resolveBillingUnderlayPriceArea({
          snapshot: snapshotJson,
          contract,
          rows: segmentRows,
        });
        const priceArea = areaContext.priceArea;
        if (!priceArea) {
          warnings.push("Låst prisområde saknas i avtalets prissnapshot.");
        }
        if (areaContext.conflicts.length > 0) {
          warnings.push(
            `Prisområdet i mätdata eller avtal motsäger den låsta prissnapshoten: ${areaContext.conflicts.join(", ")}.`,
          );
        }
        if (
          segmentRows.some(
            (row) =>
              text(row.customer_id) !== customerId ||
              text(row.metering_point_id) !== meteringPointId,
          )
        ) {
          warnings.push(
            "Mätvärdena har inkonsekvent kund- eller mätpunktskoppling.",
          );
        }

        const uniqueWarnings = [...new Set(warnings)];
        const ready = uniqueWarnings.length === 0;
        const now = new Date().toISOString();
        const pricePlanId =
          text(contract?.price_plan_id) ?? text(snapshot?.price_plan_id);
        const pricePlanVersionId = text(snapshot?.price_plan_version_id);
        const settlementType = energyDirection === "consumption_correction" ? "credit_invoice" : "invoice";

        const items: JsonRecord[] = segmentRows.map((row) => ({
          source_normalized_metering_value_id: text(row.id),
          customer_id: customerId,
          customer_site_id: customerSiteId,
          site_id: siteId,
          metering_point_id: meteringPointId,
          contract_id: contractId,
          price_plan_id: pricePlanId,
          price_plan_version_id: pricePlanVersionId,
          price_book_id: text(snapshot?.price_book_id),
          campaign_id: text(snapshot?.campaign_version_id),
          facility_id: text(row.facility_id),
          price_area: priceArea,
          grid_area: text(row.grid_area),
          source_table: "normalized_metering_values",
          source_transaction_reference: text(row.source_transaction_reference),
          source_line_reference: text(row.source_line_reference),
          period_start: row.period_start,
          period_end: row.period_end,
          quantity: absoluteQuantity(row),
          quantity_kwh: absoluteQuantity(row),
          energy_direction: energyDirection,
          settlement_type: settlementType,
          unit: "kWh",
          product_code: text(row.product_code),
          register_code: text(row.register_code),
          quality_code: text(row.quality_status),
          resolution: text(row.resolution),
          status: ready ? "ready_for_pricing" : "needs_review",
          warnings: readinessIssues(uniqueWarnings),
          metadata: {
            source_row_id: text(row.id),
            source_metering_value_id: text(row.source_metering_value_id),
            source_message_id: text(row.source_message_id),
            revision_number: row.revision_number ?? null,
            previous_value_id: text(row.previous_value_id),
            billing_gate_snapshot: object(row.billing_gate_snapshot),
            source_basis: row.billing_source_basis,
            energy_direction: energyDirection,
            original_quantity_kwh: quantityKwh(row),
            source_price_area: normalizedPriceArea(
              row.price_area ?? row.price_area_code ?? row.bidding_zone_code,
            ),
          },
        }));

        if (gapEstimate) {
          items.push(...estimatedItems(gapEstimate, {
            customer_id: customerId, customer_site_id: customerSiteId, site_id: siteId, metering_point_id: meteringPointId,
            contract_id: contractId, price_plan_id: pricePlanId, price_plan_version_id: pricePlanVersionId,
            price_book_id: text(snapshot?.price_book_id), campaign_id: text(snapshot?.campaign_version_id), price_area: priceArea,
            energy_direction: energyDirection, settlement_type: settlementType, unit: "kWh",
          }).map((item) => ready ? item : { ...item, status: "needs_review" }));
        }
        const sourceSystem = !gapEstimate ? "normalized_metering_values"
          : segmentRows.length ? "normalized_metering_values+consumption_estimate" : "consumption_estimate";
        const billedKwh = gapEstimate ? sumUtiltsDecimals([actualKwh, retainedV1NumberDecimal(gapEstimate.estimatedKwh)]) : actualKwh;

        const underlay = {
          customer_id: customerId,
          site_id: siteId,
          customer_site_id: customerSiteId,
          metering_point_id: meteringPointId,
          supply_period_id: text(period.id),
          contract_id: contractId,
          customer_contract_id: contractId,
          pricing_snapshot_id: text(snapshot?.id),
          price_plan_id: pricePlanId,
          price_plan_version_id: pricePlanVersionId,
          price_book_id: text(snapshot?.price_book_id),
          contract_price_snapshot_id: text(snapshot?.id),
          billing_block_reason: ready
            ? (priceTimeline && priceTimeline.snapshotIds.length > 1 ? "price_timeline_invoice_review_required" : null)
            : uniqueWarnings.join("; "),
          campaign_id: text(snapshot?.campaign_version_id),
          price_area: isPriceArea(priceArea) ? priceArea : null,
          energy_direction: energyDirection,
          settlement_type: settlementType,
          underlay_month: bounds.month,
          underlay_year: bounds.year,
          billing_period_start: entry.start,
          billing_period_end: entry.end,
          status: ready ? "validated" : "pending",
          readiness_status: ready ? "ready" : "blocked",
          readiness_issues: readinessIssues(uniqueWarnings),
          total_kwh: billedKwh,
          currency: "SEK",
          source_system: sourceSystem,
          source_meter_value_count: segmentRows.length,
          missing_values_count: gapEstimate ? 0 : coverage.missing,
          payload: {
            ...(priceTimeline ? { contract_price_timeline: priceTimeline } : {}),
            billing_month: input.billingMonth,
            ...(amountReview?.maxHourKwh != null ? { consumption_review: amountReview } : {}),
            source_row_ids: segmentRows.map((row) => text(row.id)),
            supply_period_id: text(period.id),
            generated_from: sourceSystem,
            ...(gapEstimate ? { estimate: estimatePayload(gapEstimate, actualKwh) } : {}),
            energy_direction: energyDirection,
            settlement_type: settlementType,
            lineage: segmentRows.map((row) => ({
              normalized_metering_value_id: text(row.id),
              source_metering_value_id: text(row.source_metering_value_id),
              source_message_id: text(row.source_message_id),
              supply_period_id: text(row.supply_period_id),
              revision_number: row.revision_number ?? null,
              energy_direction: energyDirection,
            })),
            timezone: "Europe/Stockholm",
          },
          // gridex_store_billing_underlay binds a ready underlay to the contract price snapshot's own JSON
          // (FINDINGS F8-B1); the enriched pricing payload is derived and would be refused.
          pricing_snapshot: object(snapshot?.snapshot_json),
          received_at: now,
          validated_at: ready ? now : null,
        };
        const sourceIds = new Set(segmentRows.map(row => text(row.source_message_id)));
        const usesE66 = !gapEstimate && !sourceIds.has(null) && segmentRows.every(row =>
          object(row.billing_source_message).message_code === "E66");
        pendingStores.push({
          underlay,
          items,
          e66SourceMode: usesE66 ? (sourceIds.size === 1 ? "single" : "mixed") : undefined,
          result: {
            status: ready ? "ready_for_pricing" : "needs_review",
            sourceTable: "normalized_metering_values",
            sourceRows: segmentRows.length,
            warnings: uniqueWarnings,
          },
        });
      }
    };
    for (const entry of pricedPeriods) {
      if (failedPeriods.has(String(entry.period.id))) continue;
      try { await prepare(entry); }
      catch (error) { await reviewFailure(entry.period, error); }
    }
  }

  // The preference controls new estimates. Locked estimates still need review when final values arrive.
  const reviews = await reviewLockedEstimateReconciliations({
    companyId: input.companyId,
    year: bounds.year,
    month: bounds.month,
    customerScope,
    meteringPointScope,
    automation: input.automationRun ? { actor: input.createdBy ?? null } : undefined,
  });
  results.push(...reviews);
  // Fakturerade uppskattningar vars riktiga mätvärden nu är kompletta får en rättelse på nästa faktura.
  const correctionIssues = await saveEstimateCorrections({
    companyId: input.companyId,
    actorUserId: input.createdBy ?? null,
    beforeMonth: input.billingMonth,
    customerId: customerScope,
    meteringPointId: meteringPointScope,
    loadActual: async (original) => {
      const observed = await loadNormalizedValues(
        input.companyId, original.periodStart, original.periodEnd, original.meteringPointId, original.customerId,
      );
      const rows = observed
        .filter((row) => text(row.supply_period_id) === original.supplyPeriodId && normalizeEnergyDirection(row) === "consumption")
        .map((row) => clipMeteringRowToSegment(row, original.periodStart, original.periodEnd))
        .filter((row): row is JsonRecord => Boolean(row))
        .map(normalizedBillingRow);
      const complete = rows.length > 0 && validateIntervalCoverage(rows, original.periodStart, original.periodEnd).warnings.length === 0 &&
        rows.every((row) => {
          const basis = object(row.billing_source_basis);
          return object(row.metadata).partial_source_interval !== true && basis.qualified === true &&
            basis.qualityEstablished === true && basis.quality === null;
        });
      return complete ? rows : null;
    },
  });
  for (const issue of correctionIssues) {
    if (input.createdBy) {
      await leaveBillingReview(input.companyId, { customerId: issue.customerId, meteringPointId: issue.meteringPointId }, issue.message, input.createdBy);
    }
    results.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values", sourceRows: 0, warnings: [issue.message] });
  }

  const orphaned = values.filter(
    (row) => !coveredValueIds.has(String(row.id)),
  );
  const orphanResults: UnderlayResult[] = orphaned.length ? [{
      underlayId: null,
      status: "needs_review",
      sourceTable: "normalized_metering_values",
      sourceRows: orphaned.length,
      warnings: [
        `${orphaned.length} faktureringsgodkända mätvärden saknar en entydig leveransperiod för ${input.billingMonth}.`,
      ],
  }] : [];

  // Keep the manual receipt atomic. In automation, a transfer must not couple
  // two customers. All price segments of one supply period still commit together.
  // A retry revalidates the sources and reuses the database's existing IDs.
  const batches = input.automationRun
    ? Map.groupBy(pendingStores, ({ underlay }) =>
        JSON.stringify([underlay.metering_point_id, underlay.customer_id, underlay.supply_period_id])).values()
    : [pendingStores];
  const intent = input.intentKey && input.createdBy ? {
    key: input.intentKey, companyId: input.companyId, actorUserId: input.createdBy, billingMonth: input.billingMonth,
    scope: { customerId: customerScope, meteringPointId: meteringPointScope },
  } : null;
  if (intent) results.splice(0, results.length, ...await checkHistoryNeedsInParts(intent, results, frames.civil));
  const confirmedIds = new Set<string>();
  for (const batch of batches) {
    // A previous price segment of the same supply period may already be planned.
    let eligibleStores = batch.filter(({ underlay }) => !failedPeriods.has(String(underlay.supply_period_id)));
    for (;;) {
      try {
        const commands = eligibleStores.map(({ underlay, items }) => ({ underlay, items }));
        const onlyStore = eligibleStores.length === 1 ? eligibleStores[0] : undefined;
        if (intent) {
          const plan = {
            sourceRows: values.length,
            before: results,
            commands,
            commandResults: eligibleStores.map(({ result }) => result),
            after: [...orphanResults, ...snapshotReviews],
          };
          if (
            onlyStore?.e66SourceMode && onlyStore.result.status === "ready_for_pricing" &&
            onlyStore.items.length <= 3000
          ) {
            try {
              return await storeUnderlayGenerationReceipt(intent, {
                ...plan,
                commands: [{ underlay: onlyStore.underlay, items: onlyStore.items.map(compactE66SourceMetadata) }],
              }, onlyStore.e66SourceMode);
            } catch (error) {
              const issue = object(error);
              const unsupported = onlyStore.e66SourceMode === "mixed"
                ? "manual_mixed_e66_underlay_scope_unsupported"
                : "manual_e66_underlay_scope_unsupported";
              if (issue.code !== "22023" || issue.message !== unsupported) throw error;
            }
          }
          return await storeUnderlayGenerationReceipt(intent, plan);
        }

        if (eligibleStores.length > 0) {
          let scopedResult;
          if (
            input.automationRun &&
            onlyStore?.result.status === "ready_for_pricing" &&
            onlyStore.items.length > 2000 &&
            onlyStore.items.length <= 3000
          ) {
            scopedResult = await supabaseService.rpc(
              "gridex_store_e66_monthly_underlay_for_run_v1",
              {
                p_company_id: input.companyId,
                p_automation_run_id: input.automationRun.id,
                p_lock_token: input.automationRun.lockToken,
                p_commands: [{ underlay: onlyStore.underlay, items: onlyStore.items.map(compactE66SourceMetadata) }],
              },
            );
            // Only a pre-write scope rejection may use the ordinary statement budget.
            if (
              scopedResult.error?.code === "22023" &&
              scopedResult.error.message === "monthly_e66_single_qualified_scope_required"
            ) {
              scopedResult = undefined;
            }
          }
          const { data, error } = scopedResult ?? await supabaseService.rpc(
            "gridex_store_billing_underlay_batch",
            {
              p_company_id: input.companyId,
              p_commands: commands,
              p_actor_user_id: input.createdBy ?? null,
            },
          );
          if (error) throw error;
          const storedIds = Array.isArray(data) ? data : [];
          if (storedIds.length !== eligibleStores.length)
            throw new Error("billing_underlay_batch_result_count_mismatch");
          for (const id of storedIds) {
            if (typeof id !== "string" || !id.trim() || confirmedIds.has(id))
              throw new Error("billing_underlay_batch_result_count_mismatch");
            confirmedIds.add(id);
          }
          eligibleStores.forEach((entry, index) => {
            results.push({
              underlayId: storedIds[index] ?? null,
              ...entry.result,
            });
          });
        }
        break;
      } catch (error) {
        const refusedEstimate = await holdRefusedEstimate(error, input.companyId, input.createdBy ?? null, eligibleStores);
        if (refusedEstimate) {
          const { entry, warning } = refusedEstimate;
          const meteringPointId = text(entry.underlay.metering_point_id);
          const customerId = text(entry.underlay.customer_id);
          if (!meteringPointId || !customerId) throw error;
          results.push({ ...entry.result, ...stopCustomer(customerId),
            heldPoint: { meteringPointId, energyDirection: "consumption", reason: "not_ready", underlayId: null, message: warning },
            underlayId: null, status: "needs_review", warnings: [...entry.result.warnings, warning] });
          eligibleStores = eligibleStores.filter(candidate => candidate !== entry);
          continue;
        }
        // Ett nekat historikbehov håller bara den kunden. Databasen prövar de övriga på nytt.
        const reviewed = holdRefusedHistoryNeeds(error, input.companyId, results);
        if (reviewed) {
          results.splice(0, results.length, ...reviewed);
          continue;
        }
        // A refused price basis is isolated on every pass: only that contract is
        // held for review and the remaining commands are re-sent as a new batch.
        const basisContractId = refusedPriceBasisContract(error, input.companyId);
        if (basisContractId && eligibleStores.some(({ underlay }) => underlay.contract_id === basisContractId)) {
          unsavedPriceReviews.add(basisContractId);
          const refused = eligibleStores.filter(({ underlay }) => underlay.contract_id === basisContractId);
          eligibleStores = eligibleStores.filter(({ underlay }) => underlay.contract_id !== basisContractId);
          for (const { result, underlay } of refused) {
            reviewPrice(basisContractId, text(underlay.customer_id));
            const period = periods.find(row => row.id === underlay.supply_period_id);
            if (period && (period.status === "ending" || period.status === "ended")) {
              const description = `Kontrollera avtal och pris vid avslut för leveransperiod ${period.id} i ${input.billingMonth}. Fakturaunderlaget kunde inte sparas.`;
              await leaveBillingReview(input.companyId, { table: "customer_supply_periods", id: String(period.id) },
                description, input.createdBy);
            }
            results.push({
              ...result,
              ...stopCustomer(text(underlay.customer_id)),
              underlayId: null,
              status: "needs_review",
              warnings: [
                ...result.warnings,
                "billing_underlay_supply_contract_price_basis_required: Avtalets leverans-, avtals- eller prisunderlag täcker inte perioden. Underlaget behöver granskas.",
              ],
            });
          }
          continue;
        }
        // Databasen nekade en mätpunkt: ett levande underlag täcker redan dagarna, ett låst underlag
        // kräver rättelse eller riktningen är okänd. Bara den mätpunkten hålls för granskning; resten
        // av samma transaktion skickas om.
        const held = heldUnderlayScope(error, input.companyId);
        const overlaps = ({ underlay }: (typeof eligibleStores)[number]) => inHeldScope(held, underlay);
        if (held && eligibleStores.some(overlaps)) {
          heldPoints.push(held);
          for (const { result } of eligibleStores.filter(overlaps)) {
            results.push({
              ...result,
              underlayId: null,
              status: "needs_review",
              warnings: [...result.warnings, held.message],
              heldPoint: held,
            });
          }
          eligibleStores = eligibleStores.filter((store) => !overlaps(store));
          continue;
        }
        const contractId = isolateTimelineConflicts ? conflictedPriceContract(error, input.companyId) : null;
        if (!contractId || !eligibleStores.some(({ underlay }) =>
          underlay.contract_id === contractId && object(underlay.payload).contract_price_timeline,
        )) {
          // An unscoped data refusal can only be attributed to the single supply
          // behind this automated write. A manual receipt or unknown error must fail.
          const refused = eligibleStores[0]?.underlay;
          if (!refused || !input.automationRun) throw underlayWriteError(error);
          await reviewFailure(refused, error, "store");
          break;
        }

        unsavedPriceReviews.add(contractId);
        const conflicted = eligibleStores.filter(({ underlay }) => underlay.contract_id === contractId);
        eligibleStores = eligibleStores.filter(({ underlay }) => underlay.contract_id !== contractId);
        for (const { result, underlay } of conflicted) {
          reviewPrice(contractId, text(underlay.customer_id));
          results.push({
            ...result,
            ...stopCustomer(text(underlay.customer_id)),
            underlayId: null,
            status: "needs_review",
            warnings: [
              ...result.warnings,
              "billing_price_timeline_changed: Prisversionerna ändrades under körningen. Avtalets underlag behöver beräknas på nytt.",
            ],
          });
        }
      }
    }
  }

  results.push(...orphanResults);

  return {
    billingMonth: input.billingMonth,
    scope: {
      customerId: customerScope,
      meteringPointId: meteringPointScope,
    },
    sourceTable: "normalized_metering_values" as const,
    sourceRows: values.length,
    ...(heldPoints.length ? { heldPoints } : {}),
    ...(input.automationRun ? {
      priceTimelineReviewContractIds: [...priceTimelineReviewContracts.keys()],
      priceTimelineReviewOwners: Object.fromEntries(priceTimelineReviewContracts),
      unsavedPriceReviewContractIds: [...unsavedPriceReviews],
      lockedEstimateReconciliationReviewCount: reviews.length,
      ...(failedCustomers.size ? { failedCustomerIds: [...failedCustomers] } : {}),
    } : {}),
    underlays: results.length,
    readyForPricing: results.filter(
      (row) => row.status === "ready_for_pricing",
    ).length,
    needsReview: results.filter((row) => row.status === "needs_review").length,
    results,
  };
}
