import {loadBillingCivilMonthAuthority} from './civilMonthAuthority'
import { trackPreliminaryBilling } from "@/lib/customer-legal/preliminaryBilling";
import { supabaseService } from "@/lib/supabase/service";
import { tenantDb } from "@/lib/supabase/tenantDb";
import { tenantSelect } from "@/lib/supabase/tenantQuery";
import { isPriceArea } from "@/lib/pricing/types";
import { isFullMonthFee, type MonthlyFeeBasis } from "@/lib/pricing/monthlyFee";
import { normalizePriceComponent } from "@/lib/pricing/snapshotComponents";
import { normalizePricingUnitForComponent } from "@/lib/pricing/unitConversion";
import { assertBillingPeriodOpen, getBillingPeriodLock } from "@/lib/billing/invoiceReadiness";
import { assertPlatformSchemaReady } from "@/lib/platform/schemaReadiness";
import { stockholmMonthBounds } from "@/lib/time/stockholm";
import { evaluateBillingGate } from "@/lib/billing/billingGate";
import { loadQualifiedBillingValues } from './sourceBasis';
import { mixedConsumptionSeriesReview } from './consumptionSeries';
import { retainedV1NumberDecimal, sumUtiltsDecimals } from '@/lib/ediel/utilts/exactDecimal';
import {
  companyEstimatesMissingConsumption,
  estimateMissingConsumption,
  missingWindows,
  type ConsumptionEstimate,
} from "@/lib/billing/consumptionEstimate";
import { meteringResolutionForContract } from "@/lib/metering/contractMeteringResolution";
import { approvedEstimateResult, estimateProposal, type EstimateProposal } from "@/lib/billing/estimatedUnderlay";
import { ensureHistoricalMeteringRequest } from "@/lib/billing/historyRequest";
import { storeUnderlayGenerationReceipt } from "@/lib/billing/underlayGenerationReceipt";
import { newestDeliveries, readValueVersions } from "@/lib/billing/newestDeliveries";
import { directionMismatchWarnings, heldUnderlayScope, inHeldScope, underlayWriteError, type HeldUnderlayPoint } from "@/lib/billing/underlayPeriodOverlap";
import { isUuid } from "@/lib/validation/uuid";
import {
  addDays,
  alignSegmentToNeighbourMonths,
  clipMeteringRowToSegment,
  edielNormalTimeMonth,
  instantMicros,
  localDateBoundary,
  contractSegmentEnd,
  marketEndExtensionEnd,
  monthBoundaryWindows,
  object,
  ongoingReceivedSupplyStart,
  periodOwnStart,
  quantityKwh,
  segmentBounds,
  text,
  validateIntervalCoverage,
  type JsonRecord,
  type MonthBoundaryWindows,
} from "./underlayIntervals";

import { loadSupplyEndCaps } from "./supplyEndCaps";
import { hasRenewalSuccessor, RENEWAL_PRICE_SNAPSHOT_SOURCE } from "@/lib/contract-renewals/renewalPrice";
import {
  monthlyFeePart, RENEWAL_NOTICE_REVIEW, renewalPriceTimelines, renewalPriceVersions, splittableRenewalPrice,
} from "./renewalPriceTimeline";
import { renewalPriceNoticeStated } from "@/lib/contract-renewals/renewalPriceDb";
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
  historyNeed?: {
    state: "awaiting_qualification";
    customerId: string;
    meteringPointId: string;
    supplyPeriodId: string | null;
    start: string;
    end: string;
  };
  estimateProposal?: EstimateProposal;
};

const PAGE_SIZE = 1_000;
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
    source_direction: explicitDirection,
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

async function paginatedRows<T extends JsonRecord>(
  loader: (
    from: number,
    to: number,
  ) => Promise<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const response = await loader(from, from + PAGE_SIZE - 1);
    if (response.error) throw response.error;
    const page = response.data ?? [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

async function readReconciliationPages<T extends { id: string }>(
  load: (afterId: string | undefined) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  let afterId: string | undefined;
  for (;;) {
    const { data, error } = await load(afterId);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (page.length < RECONCILIATION_PAGE_SIZE) return rows;
    afterId = page[page.length - 1].id;
  }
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

async function loadSupplyPeriods(
  companyId: string,
  startDate: string,
  endDateInclusive: string,
  monthStartInstant: string,
): Promise<JsonRecord[]> {
  return paginatedRows<JsonRecord>(async (from, to) => {
    const response = await supabaseService
      .from("customer_supply_periods")
      .select("*")
      .eq("company_id", companyId)
      .in("status", ["active", "confirmed_by_grid_owner", "ending", "ended"])
      .lte("start_date", endDateInclusive)
      // A supply whose confirmed market end is after its civil end is billed
      // into the month of the market end (owner decision 2026-12-19, 10).
      .or(`end_date.is.null,end_date.gte.${startDate},market_end_at.gt.${monthStartInstant}`)
      .order("start_date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);
    return {
      data: (response.data ?? []) as JsonRecord[],
      error: response.error,
    };
  });
}

type NeighbourMonthClaims = {
  start: Set<string>;
  end: Set<string>;
  sourceIds: Set<string>;
};

// FK-09: which metering points already have a boundary window in an underlay
// of another month, and which source values those underlays hold. Reads only
// the two one-hour windows, scoped to this company and these metering points.
async function loadNeighbourMonthClaims(
  companyId: string,
  year: number,
  month: number,
  meteringPointIds: string[],
  windows: MonthBoundaryWindows,
): Promise<NeighbourMonthClaims> {
  const claims: NeighbourMonthClaims = { start: new Set(), end: new Set(), sourceIds: new Set() };
  const sides = (["start", "end"] as const).flatMap((side) => {
    const window = windows[side];
    return window ? [{ side, window }] : [];
  });
  if (sides.length === 0 || meteringPointIds.length === 0) return claims;
  type ItemRow = JsonRecord & { billing_underlay_id: string };
  const found: Array<{ side: "start" | "end"; item: ItemRow }> = [];
  for (const { side, window } of sides) {
    for (let index = 0; index < meteringPointIds.length; index += RECONCILIATION_PAGE_SIZE) {
      const meters = meteringPointIds.slice(index, index + RECONCILIATION_PAGE_SIZE);
      const items = await paginatedRows<ItemRow>(async (from, to) => {
        const response = await (tenantDb(companyId).from("billing_underlay_items")
          .select("billing_underlay_id,metering_point_id,source_normalized_metering_value_id,period_start,period_end") as
          ReturnType<ReturnType<typeof supabaseService.from>["select"]>)
          .in("metering_point_id", meters)
          .lt("period_start", window.end)
          .gt("period_end", window.start)
          .order("billing_underlay_id", { ascending: true })
          .order("period_start", { ascending: true })
          .range(from, to);
        return { data: (response.data ?? []) as ItemRow[], error: response.error };
      });
      for (const item of items) found.push({ side, item });
    }
  }
  const underlayIds = [...new Set(found.map(({ item }) => String(item.billing_underlay_id)))];
  const otherMonth = new Set<string>();
  for (let index = 0; index < underlayIds.length; index += RECONCILIATION_PAGE_SIZE) {
    const response = await (tenantDb(companyId).from("billing_underlays")
      .select("id,underlay_year,underlay_month,rebilled_month:payload->>rebilled_month") as ReturnType<ReturnType<typeof supabaseService.from>["select"]>)
      .in("id", underlayIds.slice(index, index + RECONCILIATION_PAGE_SIZE));
    if (response.error) throw response.error;
    for (const row of (response.data ?? []) as JsonRecord[]) {
      // A rebilled period is stored in a later month but still covers its own.
      const own = text(row.rebilled_month) ?? `${row.underlay_year}-${String(row.underlay_month).padStart(2, "0")}`;
      if (own !== `${year}-${String(month).padStart(2, "0")}`) otherMonth.add(String(row.id));
    }
  }
  for (const { side, item } of found) {
    if (!otherMonth.has(String(item.billing_underlay_id))) continue;
    const meter = text(item.metering_point_id);
    if (meter) claims[side].add(meter);
    const source = text(item.source_normalized_metering_value_id);
    if (source) claims.sourceIds.add(source);
  }
  return claims;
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
      throw new Error("billing_unsigned_revision_snapshot_binding_invalid");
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
      throw new Error("billing_unsigned_revision_snapshot_binding_invalid");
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
type PriceWindow = { start: string; end: string; snapshot: JsonRecord | null };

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

function isCanonicalZeroInvoiceFeeOnly(components: unknown): boolean {
  if (!Array.isArray(components) || components.length !== 1) return false;
  const fee = object(components[0]);
  return fee.component_code === "invoice_fee" &&
    fee.component_type === "invoice_fee" &&
    fee.calculation_type === "per_invoice" &&
    fee.unit === "sek_invoice" &&
    fee.status === "active" &&
    object(fee.metadata).lifecycle === "per_invoice" &&
    fee.amount === 0;
}

function canonicalFixedBaseRate(components: unknown, area: unknown): number | null {
  if (typeof area !== "string" || !isPriceArea(area) || !Array.isArray(components) || components.length !== 1) return null;
  const component = object(components[0]);
  const rate = component.fixed_price_sek_per_kwh;
  return component.source_type === "fixed" && component.weight_percent === 100 && component.price_area === area &&
    typeof rate === "number" && Number.isFinite(rate) && rate >= 0 ? rate : null;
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

type RenewalMonthlyFee = { amount: number; vatApplicable: boolean };

/**
 * The monthly fee of one price version and the version without it (and without the hidden zero
 * invoice fee), so the energy rules can judge the rest. Null: the fees cannot be read as at most
 * one ordinary monthly fee, or the frozen JSON and the stored rows disagree.
 */
function separateMonthlyFee(snapshot: JsonRecord): { fee: RenewalMonthlyFee | null; energyOnly: JsonRecord } | null {
  const read = (components: unknown) => {
    if (!Array.isArray(components)) return { fee: null, rest: components };
    const fees: RenewalMonthlyFee[] = [];
    const rest = components.filter((item) => {
      const row = object(item);
      const component = normalizePriceComponent(row);
      if (component && isFullMonthFee(component) && component.amount >= 0 && (row.status === undefined || row.status === "active")) {
        fees.push({ amount: component.amount, vatApplicable: component.vatApplicable !== false });
        return false;
      }
      return !isCanonicalZeroInvoiceFeeOnly([item]);
    });
    return fees.length > 1 ? null : { fee: fees[0] ?? null, rest };
  };
  const json = object(snapshot.snapshot_json);
  const parts = [["snapshot", snapshot], ["json", json]] as const;
  const fees: Array<RenewalMonthlyFee | null> = [];
  const copies = { snapshot: { ...snapshot } as JsonRecord, json: { ...json } as JsonRecord };
  for (const [key, source] of parts) {
    for (const field of ["price_components_snapshot", "price_components"]) {
      if (!Array.isArray(source[field])) continue;
      const separated = read(source[field]);
      if (!separated) return null;
      fees.push(separated.fee);
      copies[key][field] = separated.rest;
    }
  }
  if (fees.some((fee) => !sameMonthlyFee(fee, fees[0]))) return null;
  return { fee: fees[0] ?? null, energyOnly: { ...copies.snapshot, snapshot_json: copies.json } };
}

function sameMonthlyFee(left: RenewalMonthlyFee | null, right: RenewalMonthlyFee | null): boolean {
  const amount = left?.amount ?? 0;
  return amount === (right?.amount ?? 0) && (amount === 0 || left?.vatApplicable === right?.vatApplicable);
}

function planPriceWindows(segment: { start: string; end: string }, snapshots: JsonRecord[]): PriceWindow[] | null {
  if (!snapshots.length) return [{ start: segment.start, end: segment.end, snapshot: null }];
  const windows: PriceWindow[] = [];
  let cursor = instantMicros(segment.start);
  const segmentEnd = instantMicros(segment.end);
  if (cursor === null || segmentEnd === null || snapshots.length > 32) return null;
  const firstDate = stockholmCivilDate(segment.start);
  const lastDate = lastIncludedBillingDate(segment.end);
  for (const snapshot of snapshots) {
    const validFrom = text(snapshot.valid_from);
    const validTo = text(snapshot.valid_to);
    if (!validFrom || validFrom > lastDate || (validTo !== null && validTo < validFrom)) return null;
    const start = validFrom <= firstDate ? segment.start : localDateBoundary(validFrom);
    const end = validTo === null || validTo >= lastDate ? segment.end : localDateBoundary(addDays(validTo, 1));
    const windowEnd = instantMicros(end);
    if (instantMicros(start) !== cursor || windowEnd === null || windowEnd <= cursor || windowEnd > segmentEnd) return null;
    windows.push({ start, end, snapshot });
    cursor = windowEnd;
  }
  return cursor === segmentEnd ? windows : null;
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
      throw new Error(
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

/** Interval step for estimates: the contract's resolution (quarter-hour or hour). */
function estimateStepMs(contract: JsonRecord | null, snapshotJson: JsonRecord): number {
  const resolution = meteringResolutionForContract({
    contractType: text(contract?.contract_type),
    priceSnapshot: snapshotJson,
  });
  return resolution === "quarter_hour" ? 15 * 60_000 : 60 * 60_000;
}

export function estimatedItems(
  estimate: ConsumptionEstimate,
  base: JsonRecord,
): JsonRecord[] {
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
        estimate_method: estimate.method,
        reference_start: estimate.referenceStart,
        reference_end: estimate.referenceEnd,
      },
    }));
}

export function estimatePayload(estimate: ConsumptionEstimate, actualKwh: number | string) {
  return {
    method: estimate.method,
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

/** A locked estimate can be reviewed after final values arrive. The financial
 * correction owner must bind the original invoice before either leg is made. */
async function reviewLockedEstimateReconciliations(input: {
  companyId: string;
  year: number;
  month: number;
  customerScope: string | null;
  meteringPointScope: string | null;
  actorUserId: string | null;
}): Promise<UnderlayResult[]> {
  const reviews: UnderlayResult[] = [];
  const candidates = await readReconciliationPages((afterId) => {
    let query = supabaseService
      .from("billing_underlays")
      .select("id,underlay_year,underlay_month,payload,customer_id,metering_point_id,supply_period_id,contract_id,site_id,customer_site_id,pricing_snapshot_id,contract_price_snapshot_id,price_plan_id,price_plan_version_id,price_book_id,campaign_id,price_area,pricing_snapshot")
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
  for (const original of candidates) {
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
      })) continue;
    const originalMonth = `${original.underlay_year}-${String(original.underlay_month).padStart(2, "0")}`;
    if (!lockByMonth.has(originalMonth)) {
      const lock = await getBillingPeriodLock({ companyId: input.companyId, billingMonth: originalMonth });
      lockByMonth.set(originalMonth, isFinalPeriodLock(lock?.status));
    }
    // An open and unbilled estimate is simply regenerated with the final values instead. An issued one is settled
    // whether or not its month is locked: the month is normally still open when the values arrive.
    if (!lockByMonth.get(originalMonth) && await isUnbilledUnderlay(input.companyId, originalId)) continue;
    if (prior.length > 0) {
      reviews.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
        sourceRows: 0,
        warnings: [`reconciliation_pair_incomplete: Den sparade avstämningen för underlag ${originalId} behöver granskas som kredit och omdebitering.`] });
      continue;
    }

    const meteringPointId = text(original.metering_point_id);
    if (!periodStart || !periodEnd || !meteringPointId) continue;

    const observedRows = (await loadNormalizedValues(input.companyId, periodStart, periodEnd, meteringPointId))
      .filter((row) => text(row.metering_point_id) === meteringPointId)
      .filter((row) => normalizeEnergyDirection(row) === "consumption");
    if (observedRows.length === 0) continue;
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
      continue;
    }

    const itemsResult = await supabaseService
      .from("billing_underlay_items")
      .select("source_normalized_metering_value_id,source_table")
      .eq("company_id", input.companyId)
      .eq("billing_underlay_id", originalId)
      .order("source_normalized_metering_value_id", { ascending: true, nullsFirst: true })
      .limit(1);
    if (itemsResult.error) throw itemsResult.error;
    const firstItem = itemsResult.data?.[0];
    // N26: an approved estimate has its own evidence instead of a metering value.
    const missingSource = !firstItem?.source_normalized_metering_value_id &&
      !(firstItem?.source_table === "consumption_estimate" && text(object(payload.estimate).approval_id));
    if (missingSource) {
      reviews.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
        sourceRows: finalRows.length,
        warnings: [`reconciliation_credit_origin_unavailable: Det låsta originalets kreditkälla behöver styrkas före kreditering och omdebitering av underlag ${originalId}.`] });
      continue;
    }
    // FK-12 P7 (owner decision 2026-12-19): the issued preliminary invoice and
    // its stored lines are the credit authority. The pair is stored at once:
    // the credit takes exactly those lines, the final invoice is recalculated.
    const issued = await issuedPreliminaryInvoice(input.companyId, originalId, customerId);
    // Invoiced again after a full credit: the new invoice already has the metered values.
    if (issued.kind === "missing" && await isRebilled(input.companyId, originalId)) continue;
    if (issued.kind !== "found") {
      reviews.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
        sourceRows: finalRows.length,
        warnings: [issued.kind === "missing"
          ? `reconciliation_credit_issued_basis_required: Den preliminära fakturan för underlag ${originalId} är inte utfärdad. Avstämningen väntar på den utfärdade fakturan och dess sparade rader.`
          : issued.kind === "ambiguous"
            ? `reconciliation_credit_invoice_ambiguous: Underlag ${originalId} har flera utfärdade fakturor. Avstämningen behöver granskas.`
            : `reconciliation_credit_lines_missing: Den utfärdade preliminära fakturan för underlag ${originalId} saknar sparade fakturarader.`] });
      continue;
    }
    const finalCharge = reconciliationChargeCommand({
      original, originalId, finalRows, invoiceId: issued.invoiceId, year: input.year, month: input.month,
      periodStart, periodEnd,
    });
    const stored = await supabaseService.rpc("gridex_store_preliminary_reconciliation_v1", {
      p_company_id: input.companyId,
      p_original_underlay_id: originalId,
      p_invoice_id: issued.invoiceId,
      p_charge: finalCharge,
      p_actor_user_id: input.actorUserId,
    });
    if (stored.error) {
      const refusal = object(stored.error);
      const message = text(refusal.message) ?? "";
      if (!["22023", "23505", "23514", "55000"].includes(String(refusal.code)) ||
        !/^(preliminary_reconciliation_|billing_)/.test(message)) throw stored.error;
      reviews.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
        sourceRows: finalRows.length,
        warnings: [`reconciliation_pair_refused: Avstämningen av underlag ${originalId} nekades (${message}) och behöver granskas.`] });
      continue;
    }
    const pair = object(stored.data);
    const creditId = text(pair.creditUnderlayId), chargeId = text(pair.chargeUnderlayId);
    if (!creditId || !chargeId) throw new Error("preliminary_reconciliation_result_invalid");
    for (const underlayId of [creditId, chargeId]) {
      reviews.push({ underlayId, status: "ready_for_pricing", sourceTable: "normalized_metering_values",
        sourceRows: underlayId === chargeId ? finalRows.length : 0, warnings: [] });
    }
  }
  return reviews;
}

/** Neither price-locked nor on an invoice: the month's own run can still replace it. */
async function isUnbilledUnderlay(companyId: string, underlayId: string): Promise<boolean> {
  const [runs, invoices] = await Promise.all([
    tenantSelect(companyId, "pricing_runs", "id").eq("billing_underlay_id", underlayId).eq("status", "locked").limit(1),
    tenantSelect(companyId, "customer_invoices", "id").eq("billing_underlay_id", underlayId).neq("status", "cancelled").limit(1),
  ]);
  if (runs.error) throw runs.error;
  if (invoices.error) throw invoices.error;
  return (runs.data ?? []).length === 0 && (invoices.data ?? []).length === 0;
}

async function isRebilled(companyId: string, underlayId: string): Promise<boolean> {
  const { data, error } = await tenantSelect(companyId, "billing_underlays", "id").eq("payload->>rebill_of", underlayId).limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** The planned underlays without the periods that have been invoiced again on an underlay of their own (invoiceRebill.ts). */
async function withoutRebilledPeriods<T extends { underlay: JsonRecord }>(companyId: string, billingMonth: string, stores: T[]): Promise<T[]> {
  if (stores.length === 0) return stores;
  const rebilled = await paginatedRows<JsonRecord>(async (from, to) => {
    const { data, error } = await tenantSelect(companyId, "billing_underlays", "customer_id,metering_point_id,energy_direction,payload")
      .eq("payload->>rebilled_month", billingMonth).order("id", { ascending: true }).range(from, to);
    return { data: (data ?? []) as unknown as JsonRecord[], error };
  });
  return stores.filter(({ underlay }) => !rebilled.some((row) => {
    const payload = object(row.payload);
    return payload.rebilled_month === billingMonth && row.customer_id === underlay.customer_id && row.metering_point_id === underlay.metering_point_id && row.energy_direction === underlay.energy_direction &&
      Date.parse(String(payload.billing_period_start_instant)) < Date.parse(String(underlay.billing_period_end)) &&
      Date.parse(String(payload.billing_period_end_instant)) > Date.parse(String(underlay.billing_period_start));
  }));
}

const ISSUED_INVOICE_STATUSES = ["issued", "sent", "paid", "overdue"];

/** The single issued invoice of a preliminary underlay, read within the company. */
async function issuedPreliminaryInvoice(
  companyId: string,
  underlayId: string,
  customerId: string | null,
): Promise<{ kind: "found"; invoiceId: string } | { kind: "missing" | "ambiguous" | "lines_missing" }> {
  if (!customerId) return { kind: "missing" };
  const db = tenantDb(companyId);
  const invoices = await (db.from("customer_invoices").select("id,source_system") as
      ReturnType<ReturnType<typeof supabaseService.from>["select"]>)
    .eq("billing_underlay_id", underlayId)
    .eq("customer_id", customerId)
    .in("status", ISSUED_INVOICE_STATUSES)
    .order("id", { ascending: true })
    .limit(2);
  if (invoices.error) throw invoices.error;
  const rows = ((invoices.data ?? []) as JsonRecord[])
    .filter((row) => !["invoice_group_v1", "invoice_price_series_test_v1"].includes(String(row.source_system)));
  if (rows.length === 0) return { kind: "missing" };
  if (rows.length > 1) return { kind: "ambiguous" };
  const invoiceId = String(rows[0].id);
  const lines = await (db.from("customer_invoice_lines").select("id") as
      ReturnType<ReturnType<typeof supabaseService.from>["select"]>)
    .eq("invoice_id", invoiceId)
    .limit(1);
  if (lines.error) throw lines.error;
  return (lines.data ?? []).length > 0 ? { kind: "found", invoiceId } : { kind: "lines_missing" };
}

/** The final invoice of a reconciled preliminary period: the final metered values. */
function reconciliationChargeCommand(input: {
  original: JsonRecord;
  originalId: string;
  finalRows: JsonRecord[];
  invoiceId: string;
  year: number;
  month: number;
  periodStart: string;
  periodEnd: string;
}): { underlay: JsonRecord; items: JsonRecord[] } {
  const { original } = input;
  const customerId = text(original.customer_id);
  const meteringPointId = text(original.metering_point_id);
  const contractId = text(original.contract_id);
  const siteId = text(original.site_id) ?? text(original.customer_site_id);
  const customerSiteId = text(original.customer_site_id) ?? siteId;
  const priceArea = text(original.price_area);
  const reconciledMonth = `${original.underlay_year}-${String(original.underlay_month).padStart(2, "0")}`;
  const items = input.finalRows.map((row) => ({
    source_normalized_metering_value_id: text(row.id),
    customer_id: customerId,
    customer_site_id: customerSiteId,
    site_id: siteId,
    metering_point_id: meteringPointId,
    contract_id: contractId,
    price_plan_id: text(original.price_plan_id),
    price_plan_version_id: text(original.price_plan_version_id),
    price_book_id: text(original.price_book_id),
    campaign_id: text(original.campaign_id),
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
    energy_direction: "consumption",
    settlement_type: "invoice",
    unit: "kWh",
    product_code: text(row.product_code),
    register_code: text(row.register_code),
    quality_code: text(row.quality_status),
    resolution: text(row.resolution),
    status: "ready_for_pricing",
    warnings: [],
    metadata: {
      source_row_id: text(row.id),
      source_metering_value_id: text(row.source_metering_value_id),
      source_message_id: text(row.source_message_id),
      revision_number: row.revision_number ?? null,
      billing_gate_snapshot: object(row.billing_gate_snapshot),
      source_basis: row.billing_source_basis,
      energy_direction: "consumption",
      original_quantity_kwh: quantityKwh(row),
      reconciliation_of: input.originalId,
    },
  }));
  const now = new Date().toISOString();
  return {
    underlay: {
      customer_id: customerId,
      site_id: siteId,
      customer_site_id: customerSiteId,
      metering_point_id: meteringPointId,
      supply_period_id: text(original.supply_period_id),
      contract_id: contractId,
      customer_contract_id: contractId,
      pricing_snapshot_id: text(original.pricing_snapshot_id),
      price_plan_id: text(original.price_plan_id),
      price_plan_version_id: text(original.price_plan_version_id),
      price_book_id: text(original.price_book_id),
      contract_price_snapshot_id: text(original.contract_price_snapshot_id),
      billing_block_reason: null,
      campaign_id: text(original.campaign_id),
      price_area: isPriceArea(priceArea) ? priceArea : null,
      energy_direction: "consumption",
      settlement_type: "invoice",
      underlay_month: input.month,
      underlay_year: input.year,
      billing_period_start: input.periodStart,
      billing_period_end: input.periodEnd,
      status: "validated",
      readiness_status: "ready",
      readiness_issues: [],
      total_kwh: sumUtiltsDecimals(input.finalRows.map(absoluteQuantity)),
      currency: "SEK",
      source_system: "consumption_estimate_reconciliation",
      source_meter_value_count: input.finalRows.length,
      missing_values_count: 0,
      payload: {
        reconciliation_of: input.originalId,
        reconciliation_role: "charge_final",
        reconciled_month: reconciledMonth,
        credited_invoice_id: input.invoiceId,
        source_row_ids: input.finalRows.map((row) => text(row.id)),
        supply_period_id: text(original.supply_period_id),
        generated_from: "normalized_metering_values",
        energy_direction: "consumption",
        settlement_type: "invoice",
        timezone: "Europe/Stockholm",
      },
      pricing_snapshot: object(original.pricing_snapshot),
      received_at: now,
      validated_at: now,
    },
    items,
  };
}

function compactE66SourceMetadata(item: JsonRecord): JsonRecord {
  const metadata = object(item.metadata);
  const basis = object(metadata.source_basis);
  return {
    ...item,
    metadata: {
      ...metadata,
      // The native writer retains the full authoritative basis separately.
      billing_gate_snapshot: { status: object(metadata.billing_gate_snapshot).status },
      source_basis: {
        version: basis.version,
        qualified: basis.qualified,
        reason: basis.reason,
        projectionVersion: basis.projectionVersion,
        normalizedValueId: basis.normalizedValueId,
        sourceMessageId: basis.sourceMessageId,
        sourcePayloadHash: basis.sourcePayloadHash,
        contractHash: basis.contractHash,
        observationOrdinal: basis.observationOrdinal,
        quantityKwh: basis.quantityKwh,
        quantityType: basis.quantityType,
        quality: basis.quality,
        qualityEstablished: basis.qualityEstablished,
        productCode: basis.productCode,
        registerCode: basis.registerCode,
      },
    },
  };
}

type GenerateUnderlaysInput = {
  companyId: string;
  billingMonth: string;
  createdBy?: string | null;
  customerId?: string | null;
  meteringPointId?: string | null;
  automationRun?: { id: string; lockToken: string };
  intentKey?: string;
  /** N26: also return the estimates staff can approve for periods without metering values. */
  proposeEstimates?: boolean;
  /** Only plan: the commands are put here and nothing is stored (invoiceRebill.ts). */
  plan?: UnderlayPlan;
};

export type UnderlayPlan = { stores: Array<{ underlay: JsonRecord; items: JsonRecord[]; result: Omit<UnderlayResult, "underlayId"> }>; warnings: string[] };

function isPriceTimelineConflict(issue: JsonRecord): boolean {
  return issue.code === "PT409" && issue.message === "billing_price_timeline_changed";
}

// TERM01.05: the store names the contract whose supply/contract/price basis it refused.
function isPriceBasisRefusal(issue: JsonRecord): boolean {
  return issue.code === "23514" && issue.message === "billing_underlay_supply_contract_price_basis_required";
}

const SOURCE_CORRECTION_WARNING =
  "billing_source_correction_required: Mätvärdena för ett redan låst underlag har ändrats. Rättelse krävs innan underlaget kan faktureras.";

// FK-05: a changed source behind a finalized underlay, or a source that moved
// between planning and the write. Both refuse exactly one store command.
function isSourceCorrectionRefusal(error: unknown): boolean {
  const issue = object(error);
  return (issue.code === "55000" && issue.message === "billing_source_finalized_underlay_requires_correction") ||
    (issue.code === "23514" && issue.message === "billing_underlay_qualified_source_mismatch");
}

const ALREADY_BILLED_WARNING =
  "billing_meter_value_already_billed: Minst ett mätvärde i perioden ingår redan i ett annat fakturerat underlag för samma mätpunkt. " +
  "Perioden faktureras inte igen och behöver granskas.";

// The warning for a refusal that concerns exactly one store command, which is then
// held for review while the others are stored; null for every other error.
function singleCommandRefusalWarning(error: unknown): string | null {
  if (isSourceCorrectionRefusal(error)) return SOURCE_CORRECTION_WARNING;
  const issue = object(error);
  return issue.code === "23505" && issue.message === "billing_meter_value_already_billed" ? ALREADY_BILLED_WARNING : null;
}

function refusedPriceBasisContract(error: unknown, companyId: string): string | null {
  return isPriceBasisRefusal(object(error)) ? scopedContract(error, companyId) : null;
}

function conflictedPriceContract(error: unknown, companyId: string): string | null {
  return isPriceTimelineConflict(object(error)) ? scopedContract(error, companyId) : null;
}

function scopedContract(error: unknown, companyId: string): string | null {
  const issue = object(error);
  if (typeof issue.details !== "string") return null;
  let scope: JsonRecord;
  try {
    scope = object(JSON.parse(issue.details));
  } catch {
    return null;
  }
  return scope.companyId === companyId.toLowerCase() && typeof scope.contractId === "string" &&
    isUuid(scope.contractId) ? scope.contractId : null;
}

type GeneratedUnderlays = Awaited<ReturnType<typeof storeUnderlayGenerationReceipt>> & {
  priceTimelineReviewContractIds?: readonly string[];
  lockedEstimateReconciliationReviewCount?: number;
  /** Mätpunkter som databasen nekade i den här körningen, och varför. Övriga är sparade. */
  heldPoints?: readonly HeldUnderlayPoint[];
};

export async function generateBillingUnderlaysForMonth(input: GenerateUnderlaysInput): Promise<GeneratedUnderlays> {
  try {
    return await generateBillingUnderlaysOnce(input);
  } catch (error) {
    if (!isPriceTimelineConflict(object(error))) throw error;
    return generateBillingUnderlaysOnce(input, true);
  }
}

/** The month's underlays as they would be calculated now, without storing anything. */
export async function planBillingUnderlays(input: Omit<GenerateUnderlaysInput, "plan" | "automationRun" | "intentKey">): Promise<UnderlayPlan> {
  const plan: UnderlayPlan = { stores: [], warnings: [] };
  await generateBillingUnderlaysOnce({ ...input, plan });
  return plan;
}

async function generateBillingUnderlaysOnce(
  input: GenerateUnderlaysInput,
  isolateTimelineConflicts = false,
) {
  if (input.intentKey && (!input.createdBy || input.automationRun)) {
    throw new Error("billing_underlay_intent_scope_invalid");
  }
  await assertPlatformSchemaReady();
  // A plan is stored in another, open month.
  if (!input.plan) await assertBillingPeriodOpen({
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
  const estimationEnabled = !input.plan && await companyEstimatesMissingConsumption(input.companyId);
  const allPeriods = await loadSupplyPeriods(
    input.companyId,
    bounds.start.slice(0, 10),
    addDays(bounds.endDateExclusive, -1),
    bounds.start,
  );
  const periods = allPeriods.filter(
    (row) =>
      (!customerScope || text(row.customer_id) === customerScope) &&
      (!meteringPointScope || text(row.metering_point_id) === meteringPointScope),
  );
  const receivedPeriods = periods.filter((period) => ongoingReceivedSupplyStart(period) !== null);
  const civilPeriods = normalTime.start === bounds.start && normalTime.end === bounds.end
    ? new Set<string>()
    : await loadBillingCivilMonthAuthority(input.companyId, input.billingMonth, receivedPeriods);
  const receivedPeriodIds = new Set(receivedPeriods.map((period) => String(period.id)));
  const hasReceivedPeriods = receivedPeriodIds.size > 0;
  // FK-09: every boundary window belongs to one month of a supply period.
  const boundaryWindows = monthBoundaryWindows(bounds, normalTime);
  const neighbourClaims = await loadNeighbourMonthClaims(
    input.companyId, bounds.year, bounds.month,
    [...new Set(periods.map((period) => text(period.metering_point_id)).filter((meter): meter is string => Boolean(meter)))].sort(),
    boundaryWindows,
  );
  const supplyEndCaps = await loadSupplyEndCaps(input.companyId, periods);
  const periodSegments = new Map(periods.map((period) => {
    const meter = text(period.metering_point_id) ?? "";
    const planned = segmentBounds(period, bounds.start, bounds.end, civilPeriods.has(String(period.id)) ? bounds : normalTime,
      supplyEndCaps.get(String(period.id)));
    return [period, {
      ...planned,
      ...alignSegmentToNeighbourMonths(planned, boundaryWindows, periodOwnStart(period), {
        start: neighbourClaims.start.has(meter),
        end: neighbourClaims.end.has(meter),
      }),
    }] as const;
  }));
  const segmentsByPeriodId = new Map<string, Array<{ start: string; end: string }>>();
  for (const [period, segment] of periodSegments) {
    const id = String(period.id);
    segmentsByPeriodId.set(id, [...(segmentsByPeriodId.get(id) ?? []), segment]);
  }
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
    const overlaps = (frame: { start: string; end: string }) =>
      Date.parse(String(row.period_start)) < Date.parse(frame.end) &&
      Date.parse(String(row.period_end)) > Date.parse(frame.start);
    // A value of a known period belongs to this month only inside that
    // period's aligned segment; a boundary hour held by another month is not an orphan.
    const segments = segmentsByPeriodId.get(periodId);
    if (segments) return segments.some(overlaps);
    return overlaps(receivedPeriodIds.has(periodId) && !civilPeriods.has(periodId) ? normalTime : bounds);
  });

  const periodsByMeter = new Map<string, JsonRecord[]>();
  for (const period of periods) {
    const meter = text(period.metering_point_id);
    if (!meter) continue;
    periodsByMeter.set(meter, [
      ...(periodsByMeter.get(meter) ?? []),
      period,
    ]);
  }

  const valuesByMeter = new Map<string, JsonRecord[]>();
  for (const row of values) {
    const meter = text(row.metering_point_id);
    if (!meter) throw new Error("Normaliserat mätvärde saknar mätpunkts-ID.");
    valuesByMeter.set(meter, [...(valuesByMeter.get(meter) ?? []), row]);
  }

  const results: UnderlayResult[] = [];
  const priceTimelineReviewContracts = new Set<string>();
  const heldPoints: HeldUnderlayPoint[] = [];
  const pendingStores: Array<{
    underlay: JsonRecord;
    items: JsonRecord[];
    result: Omit<UnderlayResult, "underlayId">;
    e66SourceMode?: "single" | "mixed";
  }> = [];
  const coveredValueIds = new Set<string>();

  for (const [meteringPointId, meterPeriods] of periodsByMeter) {
    const overlappingPeriods = meterPeriods
      .map((period) => ({ period, ...periodSegments.get(period)! }))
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
      /** Set on the parts of a month whose monthly fee is charged on another part. */
      monthlyFeeBasis?: MonthlyFeeBasis;
    }> = [];
    for (const entry of overlappingPeriods) {
      if (entry.missingMarketEnd) {
        results.push({
          underlayId: null,
          status: "needs_review",
          sourceTable: "normalized_metering_values",
          sourceRows: (valuesByMeter.get(meteringPointId) ?? []).length,
          warnings: ["qualified_supply_end_required: Leverans med aviserat eller verkställt avslut saknar verifierad marknadsgräns."],
        });
        continue;
      }

      const period = entry.period;
      const customerId = text(period.customer_id);
      const contractId = text(period.contract_id);
      const contract = await loadContract(input.companyId, contractId);
      const authority = contractId && customerId
        ? await readEffectivePriceTimeline(input.companyId, customerId, contractId, entry)
        : { kind: "legacy" } as const;
      let windows: PriceWindow[] | null = null;
      let priceTimeline: PriceTimeline | null = null;
      let authorityHeld = authority.kind === "held";
      // QB23 renewal pricing: a renewal successor (written only by the audited lock function,
      // insert-guarded) ends the earlier open version at the binding end for this segment.
      let renewalSuccessor = false;
      // N6: per window the one price that applies, when the renewal explains the other versions.
      let renewalTimelines: PriceTimeline[] | null = null;
      if (authority.kind === "legacy") {
        const { snapshots, controlledRevision } = await loadSnapshotTimeline(
          input.companyId, contractId, entry.start, entry.end, contract, customerId,
        );
        // A later raw row might appear between the authority read and this
        // legacy query. Only the effective native receipt may apply it.
        authorityHeld = snapshots.some(({ source }) => source === SIGNED_PRICE_ADDENDUM_SOURCE);
        renewalSuccessor = !authorityHeld && !controlledRevision && hasRenewalSuccessor(snapshots);
        if (!authorityHeld) {
          windows = planPriceWindows(entry, renewalSuccessor ? renewalPriceVersions(snapshots, entry) : snapshots);
          if (renewalSuccessor) renewalTimelines = renewalPriceTimelines(snapshots, windows);
        }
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
      let monthlyFeeBasis: MonthlyFeeBasis | null = null;
      if (windows?.length === 1) {
        pricedPeriods.push({ ...windows[0], period, contract, priceTimeline: renewalTimelines?.[0] ?? priceTimeline });
        continue;
      }
      if (contractId && !renewalTimelines) priceTimelineReviewContracts.add(contractId);
      const scopedValues = (valuesByMeter.get(meteringPointId) ?? [])
        .filter((row) => text(row.supply_period_id) === text(period.id))
        .filter((row) => clipMeteringRowToSegment(row, entry.start, entry.end) !== null);
      let blocker: string | null = null;
      let feePart = 0;
      let feeAmounts: number[] = [];
      if (authorityHeld) {
        blocker = "billing_price_timeline_authority_required: Prisperiodens signerade underlag behöver granskas.";
      } else if (windows === null) {
        blocker = "billing_price_snapshot_segment_incomplete: Prisversionerna överlappar eller täcker inte hela fakturaperioden.";
      } else if (windows.length > 1) {
        const verifiedTimeline = authority.kind === "ready" || renewalSuccessor;
        // Owner decision B2: one full monthly fee per month, also when the renewal changes the price inside it.
        const separated = renewalSuccessor ? windows.map(({ snapshot }) => snapshot && separateMonthlyFee(snapshot)) : [];
        const feeParts = separated.every((part) => part !== null) ? separated : [];
        feeAmounts = feeParts.map((part) => part.fee?.amount ?? 0);
        const fees = feeParts.map((part) => part.fee).filter((fee) => fee !== null && fee.amount > 0);
        const splittable = feeParts.length
          ? feeParts.every((part) => splittableRenewalPrice(snapshotPayload(part.energyOnly)))
          : windows.every(({ snapshot }) => snapshot && isEnergyOnlySnapshot(snapshot, verifiedTimeline));
        if (!splittable || text(contract?.energy_direction) !== "consumption" ||
            fees.some((fee) => fee?.vatApplicable !== fees[0]?.vatApplicable)) {
          blocker = "billing_price_version_period_charges_require_review: Prisbytet behöver granskas innan periodavgifter eller annan avräkning beräknas.";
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
      if (!blocker && windows && feeAmounts.some((amount) => amount > 0)) {
        feePart = await monthlyFeePart(feeAmounts, windows, async (id) => Boolean(contractId) && renewalPriceNoticeStated(input.companyId, contractId!, id));
        monthlyFeeBasis = { rule: "full_month_once", charged_in_period_from: windows[feePart].start };
      }
      if (blocker) {
        if (contractId) priceTimelineReviewContracts.add(contractId);
        for (const row of scopedValues) coveredValueIds.add(String(row.id));
        results.push({ underlayId: null, status: "needs_review", sourceTable: "normalized_metering_values",
          sourceRows: scopedValues.length, warnings: [blocker] });
        continue;
      }
      for (const [index, window] of (windows ?? []).entries()) {
        pricedPeriods.push({ ...window, period, contract, priceTimeline: renewalTimelines?.[index] ?? priceTimeline,
          ...(monthlyFeeBasis && index !== feePart ? { monthlyFeeBasis } : {}) });
      }
    }

    for (const entry of pricedPeriods) {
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
          continue;
        }
        const approvedEstimate = estimationEnabled && canonicalContractDirection === "consumption"
          ? await approvedEstimateResult({ command: input, entry, meteringPointId, priceArea: contractAreaContext.priceArea, rows: [], warnings: [] }) : null;
        if (approvedEstimate) { results.push(approvedEstimate); continue; }
        // History can describe missing consumption, but does not supply a
        // normalized source value that can be used for a billing item.
        const estimationWindows = [{ start: Date.parse(entry.start), end: Date.parse(entry.end) }];
        const estimate =
          estimationEnabled &&
          canonicalContractDirection === "consumption" &&
          contract &&
          snapshot &&
          contractAreaContext.priceArea &&
          contractCoversSegment(contract, entry.start, entry.end)
            ? await estimateMissingConsumption({
                companyId: input.companyId,
                meteringPointId,
                customerId,
                windows: estimationWindows,
                stepMs: estimateStepMs(contract, snapshotJson),
              })
            : null;
        if (estimate && estimate.estimatedKwh > 0) {
          results.push({
            underlayId: null,
            status: "needs_review",
            sourceTable: "normalized_metering_values",
            sourceRows: 0,
            warnings: [
              "estimated_source_missing: Uppskattad förbrukning saknar kvalificerade mätvärden för perioden. Fakturaunderlaget väntar på mätvärden.",
              "missing_meter_values: Mätvärden saknas i fakturasegmentet.",
            ],
            ...estimateProposal(input, entry, estimate),
          });
          continue;
        }
        const blockerMessages = [
          "missing_meter_values: Mätvärden saknas i fakturasegmentet.",
        ];
        // Nothing to estimate from (no history, no intake annual consumption):
        // ask the grid owner for the customer's history so the next run can.
        if (
          estimationEnabled &&
          !estimate &&
          canonicalContractDirection === "consumption" &&
          contract &&
          customerId
        ) {
          if (input.intentKey) {
            results.push({
              underlayId: null,
              status: "needs_review",
              sourceTable: "normalized_metering_values",
              sourceRows: 0,
              warnings: ["history_request_pending: Historikbehovet behöver verifieras före beställning."],
              historyNeed: {
                state: "awaiting_qualification",
                customerId,
                meteringPointId,
                supplyPeriodId: text(period.id),
                start: entry.start,
                end: entry.end,
              },
            });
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
            blockerMessages.push(
              historyOutcome === "work_in_progress"
                ? "history_request_pending: En annan körning förbereder historikärendet."
                : "history_request_pending: Historik saknas. Historikbehovet behöver handläggas.",
            );
          } catch (error) {
            blockerMessages.push(
              `history_request_failed: Historikbegäran kunde inte skapas (${error instanceof Error ? error.message : "okänt fel"}).`,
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
        continue;
      }
      clippedRows.forEach((row) => coveredValueIds.add(String(row.id)));

      // 12 kap. 11 §: a new price after the binding period is billed only when the customer was
      // told exactly that price in time (RENEWAL_NOTICE_RULE). What applies otherwise is not decided
      // here, so the period is held.
      const renewalSnapshotId = text(snapshot?.source) === RENEWAL_PRICE_SNAPSHOT_SOURCE ? text(snapshot?.id) : null;
      const renewalNoticeReview = renewalSnapshotId &&
        !(contractId && await renewalPriceNoticeStated(input.companyId, contractId, renewalSnapshotId))
        ? RENEWAL_NOTICE_REVIEW
        : null;

      const rowsByDirection = new Map<EnergyDirection, JsonRecord[]>();
      for (const clippedRow of clippedRows) {
        const normalizedRow = normalizedBillingRow(clippedRow);
        const energyDirection = normalizeEnergyDirection(normalizedRow);
        rowsByDirection.set(energyDirection, [
          ...(rowsByDirection.get(energyDirection) ?? []),
          normalizedRow,
        ]);
      }

      // Owner decision 2026-12-19 (9): the customer's production in the segment
      // is shown on the consumption invoice as information. A gross series is
      // preferred; a net series is shown as such and is never billed here.
      const productionRows = rowsByDirection.get("production") ?? [];
      const grossProductionRows = productionRows.filter((row) => text(row.source_direction) !== "net_production");
      const shownProductionRows = grossProductionRows.length ? grossProductionRows : productionRows;
      const productionInformation = shownProductionRows.length ? {
        produced_kwh: sumUtiltsDecimals(shownProductionRows.map(absoluteQuantity)),
        series: grossProductionRows.length ? "production" : "net_production",
        source_row_count: shownProductionRows.length,
        period_start: entry.start,
        period_end: entry.end,
      } : null;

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
        // A segment extended to the confirmed market end is capped at the
        // contract end, so the contract must cover all of it.
        if (!contractCoversSegment(contract, entry.start, contractSegmentEnd(period, entry.end))) {
          warnings.push(
            "Avtalets giltighet täcker inte hela fakturasegmentet.",
          );
        }
        // FK-13 U4: the values' economic direction must be the contract's.
        // A consumption correction is a consumption-contract credit.
        if (!canonicalContractDirection) {
          warnings.push("energy_direction_missing: Kundavtalet saknar explicit consumption/production-riktning.");
        } else if ((energyDirection === "production") !== (canonicalContractDirection === "production")) {
          warnings.push(
            `energy_direction_contract_mismatch: Mätvärdenas energiriktning (${energyDirection}) stämmer inte med avtalets (${canonicalContractDirection}).`,
          );
        }
        // The store reads only direction='production' as production and books
        // net_production by sign as consumption. A net series is not a gross
        // quantity either way, so it is held instead of billed in one direction.
        if (segmentRows.some((row) => text(row.source_direction) === "net_production")) {
          warnings.push(
            "energy_direction_net_series_unsupported: Nettoproduktion (net_production) är inte en bruttokvantitet och faktureras inte. Underlaget behöver granskas.",
          );
        }
        const mixedSeriesReview = mixedConsumptionSeriesReview(segmentRows);
        if (mixedSeriesReview) warnings.push(mixedSeriesReview);
        const bindingReview = fixedPriceBindingEndedReview(contract, snapshot, entry.end);
        if (bindingReview) warnings.push(bindingReview);
        if (renewalNoticeReview) warnings.push(renewalNoticeReview);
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
          if (compensationSek === null || compensationSek <= 0) {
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
            marketEndExtensionEnd: marketEndExtensionEnd(period, supplyEndCaps.get(String(period.id))),
          });
          if (neighbourClaims.sourceIds.has(String(row.id))) {
            warnings.push(`billing_source_in_other_month_underlay: Mätvärde ${text(row.id) ?? "utan id"} ingår redan i ett underlag för en annan månad.`);
          }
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

        const totalKwh = sumUtiltsDecimals(segmentRows.map(absoluteQuantity));
        // A complete consumption period can still incur contracted fixed fees at 0 kWh.
        if (totalKwh === '0' && energyDirection !== "consumption") {
          warnings.push("Total energimängd är ogiltig eller noll.");
        }

        const coverage = validateIntervalCoverage(
          segmentRows,
          entry.start,
          entry.end,
        );
        const approvedEstimate = coverage.missing > 0 && estimationEnabled && energyDirection === "consumption"
          ? await approvedEstimateResult({ command: input, entry, meteringPointId, priceArea: contractAreaContext.priceArea, rows: segmentRows, warnings }) : null;
        if (approvedEstimate) { results.push(approvedEstimate); continue; }
        // A history estimate does not establish a source for missing intervals.
        let gapEstimate: ConsumptionEstimate | null = null;
        const estimationWindows = coverage.missing > 0 && estimationEnabled && energyDirection === "consumption" && contract
          ? missingWindows(segmentRows, entry.start, entry.end) : [];
        if (
          coverage.missing > 0 &&
          estimationEnabled &&
          energyDirection === "consumption" &&
          contract &&
          snapshot
        ) {
          gapEstimate = await estimateMissingConsumption({
            companyId: input.companyId,
            meteringPointId,
            customerId,
            windows: estimationWindows,
            stepMs: estimateStepMs(contract, snapshotJson),
          });
        }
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
          results.push({
            underlayId: null,
            status: "needs_review",
            sourceTable: "normalized_metering_values",
            sourceRows: segmentRows.length,
            warnings: [...new Set([
              ...warnings,
              ...coverage.warnings,
              "estimated_source_missing: Uppskattad förbrukning saknar kvalificerade mätvärden för perioden. Fakturaunderlaget väntar på mätvärden.",
              ...(preliminary?.warning ? [preliminary.warning] : []),
            ])],
            ...(warnings.length === 0 ? estimateProposal(input, entry, gapEstimate) : {}),
          });
          continue;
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
            results.push({
              underlayId: null,
              status: "needs_review",
              sourceTable: "normalized_metering_values",
              sourceRows: segmentRows.length,
              warnings: ["history_request_pending: Historikbehovet behöver verifieras före beställning."],
              historyNeed: {
                state: "awaiting_qualification",
                customerId,
                meteringPointId,
                supplyPeriodId: text(period.id),
                start: entry.start,
                end: entry.end,
              },
            });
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
          } catch (error) {
            warnings.push(`history_request_failed: Historikbegäran kunde inte skapas (${error instanceof Error ? error.message : "okänt fel"}).`);
          }
        }
        warnings.push(...coverage.warnings);

        const first = segmentRows[0];
        const siteId = text(first.site_id) ?? text(first.customer_site_id);
        const customerSiteId = text(first.customer_site_id) ?? siteId;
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
        const settlementType =
          energyDirection === "production"
            ? text(production.settlement_mode) === "self_billing"
              ? "self_billing"
              : "credit_invoice"
            : energyDirection === "consumption_correction"
              ? "credit_invoice"
              : "invoice";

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

        const billedKwh = totalKwh;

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
          source_system: "normalized_metering_values",
          source_meter_value_count: segmentRows.length,
          missing_values_count: coverage.missing,
          payload: {
            ...(priceTimeline ? { contract_price_timeline: priceTimeline } : {}),
            ...(entry.monthlyFeeBasis ? { monthly_fee_basis: entry.monthlyFeeBasis } : {}),
            ...(productionInformation && energyDirection === "consumption"
              ? { production_information: productionInformation } : {}),
            billing_month: input.billingMonth,
            source_row_ids: segmentRows.map((row) => text(row.id)),
            supply_period_id: text(period.id),
            generated_from: "normalized_metering_values",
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
        const usesE66 = !sourceIds.has(null) && segmentRows.every(row =>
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
    }
  }

  if (input.plan) {
    input.plan.stores.push(...pendingStores);
    input.plan.warnings.push(...results.flatMap((row) => row.warnings));
    return { billingMonth: input.billingMonth, scope: { customerId: customerScope, meteringPointId: meteringPointScope },
      sourceTable: "normalized_metering_values" as const, sourceRows: values.length, underlays: 0, readyForPricing: 0, needsReview: 0, results: [] };
  }

  // The preference controls new estimates. Locked estimates still need review when final values arrive.
  const reviews = await reviewLockedEstimateReconciliations({
    companyId: input.companyId,
    year: bounds.year,
    month: bounds.month,
    customerScope,
    meteringPointScope,
    actorUserId: input.createdBy ?? null,
  });
  results.push(...reviews);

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

  // After one full replan, omit only contracts named by the transactional writer;
  // source corrections are isolated per command below (FK-05).
  // Each refusal rolls back the whole attempt and removes at least one planned command.
  let eligibleStores = await withoutRebilledPeriods(input.companyId, input.billingMonth, pendingStores);
  type PendingStore = (typeof pendingStores)[number];
  const settledStores = new Set<PendingStore>();

  const storeBatch = async (stores: PendingStore[]): Promise<void> => {
    const onlyStore = stores.length === 1 ? stores[0] : undefined;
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
        p_commands: stores.map(({ underlay, items }) => ({ underlay, items })),
        p_actor_user_id: input.createdBy ?? null,
      },
    );
    if (error) throw error;
    const storedIds = Array.isArray(data) ? data.map(String) : [];
    if (storedIds.length !== stores.length)
      throw new Error("billing_underlay_batch_result_count_mismatch");
    stores.forEach((entry, index) => {
      settledStores.add(entry);
      results.push({ underlayId: storedIds[index] ?? null, ...entry.result });
    });
  };

  // FK-05: the store refuses a finalized underlay whose source changed, or a value
  // already billed in another underlay, and the refusal rolls back the whole batch. Split the batch until
  // the refused command stands alone; every other half commits atomically.
  const storeIsolatingCorrections = async (stores: PendingStore[]): Promise<void> => {
    try {
      await storeBatch(stores);
    } catch (error) {
      // The database named the metering point: it is held below and the rest is sent again.
      const held = heldUnderlayScope(error, input.companyId);
      if (stores.some(({ underlay }) => inHeldScope(held, underlay))) throw error;
      const refusalWarning = singleCommandRefusalWarning(error);
      if (!refusalWarning) throw error;
      if (stores.length === 1) {
        const [{ result }] = stores;
        settledStores.add(stores[0]);
        results.push({
          ...result,
          underlayId: null,
          status: "needs_review",
          warnings: [...result.warnings, refusalWarning],
        });
        return;
      }
      const middle = Math.ceil(stores.length / 2);
      await storeIsolatingCorrections(stores.slice(0, middle));
      await storeIsolatingCorrections(stores.slice(middle));
    }
  };

  for (;;) {
    try {
      const commands = eligibleStores.map(({ underlay, items }) => ({ underlay, items }));
      const onlyStore = eligibleStores.length === 1 ? eligibleStores[0] : undefined;
      if (input.intentKey && input.createdBy) {
        const intent = {
          key: input.intentKey,
          companyId: input.companyId,
          actorUserId: input.createdBy,
          billingMonth: input.billingMonth,
          scope: { customerId: customerScope, meteringPointId: meteringPointScope },
        };
        const plan = {
          sourceRows: values.length,
          before: results,
          commands,
          commandResults: eligibleStores.map(({ result }) => result),
          after: orphanResults,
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

      if (eligibleStores.length > 0) await storeIsolatingCorrections(eligibleStores);
      break;
    } catch (error) {
      // Sub-batches that already committed (or were held for correction) are final.
      eligibleStores = eligibleStores.filter((store) => !settledStores.has(store));
      // A refused price basis is isolated on every pass: only that contract is
      // held for review and the remaining commands are re-sent as a new batch.
      const basisContractId = refusedPriceBasisContract(error, input.companyId);
      if (basisContractId && eligibleStores.some(({ underlay }) => underlay.contract_id === basisContractId)) {
        priceTimelineReviewContracts.add(basisContractId);
        const refused = eligibleStores.filter(({ underlay }) => underlay.contract_id === basisContractId);
        eligibleStores = eligibleStores.filter(({ underlay }) => underlay.contract_id !== basisContractId);
        for (const { result } of refused) {
          results.push({
            ...result,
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
      // av bolagets batch skickas om.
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
      // A run with a receipt stores everything in one transaction, so the batch is not
      // split: hold the named contract, or the only command, and store the rest.
      const refusalWarning = singleCommandRefusalWarning(error);
      if (refusalWarning) {
        const refusedContractId = scopedContract(error, input.companyId);
        const refused = eligibleStores.length === 1 ? eligibleStores
          : eligibleStores.filter(({ underlay }) => refusedContractId !== null && underlay.contract_id === refusedContractId);
        if (refused.length === 0) throw error;
        eligibleStores = eligibleStores.filter((store) => !refused.includes(store));
        for (const { result } of refused) {
          results.push({ ...result, underlayId: null, status: "needs_review", warnings: [...result.warnings, refusalWarning] });
        }
        continue;
      }
      const contractId = isolateTimelineConflicts ? conflictedPriceContract(error, input.companyId) : null;
      if (!contractId || !eligibleStores.some(({ underlay }) =>
        underlay.contract_id === contractId && object(underlay.payload).contract_price_timeline,
      )) throw underlayWriteError(error);

      priceTimelineReviewContracts.add(contractId);
      const conflicted = eligibleStores.filter(({ underlay }) => underlay.contract_id === contractId);
      eligibleStores = eligibleStores.filter(({ underlay }) => underlay.contract_id !== contractId);
      for (const { result } of conflicted) {
        results.push({
          ...result,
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
      priceTimelineReviewContractIds: [...priceTimelineReviewContracts],
      lockedEstimateReconciliationReviewCount: reviews.length,
    } : {}),
    underlays: results.length,
    readyForPricing: results.filter(
      (row) => row.status === "ready_for_pricing",
    ).length,
    needsReview: results.filter((row) => row.status === "needs_review").length,
    results,
  };
}
